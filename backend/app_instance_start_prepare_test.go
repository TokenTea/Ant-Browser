package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/proxy"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestRunningProfileFingerprintExpectedArgsIgnoreExtraLaunchArgs(t *testing.T) {
	app := NewApp(t.TempDir())
	app.browserMgr = browser.NewManager(nil, app.appRoot)
	profile := &browser.Profile{
		ProfileId: "profile-running",
		Running:   true,
		LastLaunchArgs: []string{
			"--fingerprint=123",
			"--lang=zh-CN",
		},
	}

	expectedArgs := app.fingerprintCheckExpectedArgsForRunningProfile(profile, []string{"--timezone=Asia/Tokyo"})
	actual := buildBrowserFingerprintExpected(expectedArgs)
	if actual.Language != "zh-CN" {
		t.Fatalf("language = %q, want zh-CN", actual.Language)
	}
	if actual.Timezone != "" {
		t.Fatalf("timezone = %q, want no extra launch arg in running profile expected args", actual.Timezone)
	}
}

func TestJoinBrowserStartExtensionWarnings(t *testing.T) {
	if joined := joinBrowserStartExtensionWarnings(nil); joined != "" {
		t.Fatalf("nil warnings = %q, want empty", joined)
	}
	warnings := []error{
		errors.New("插件 A 安装失败"),
		nil,
		errors.New("插件 B 安装失败"),
	}
	joined := joinBrowserStartExtensionWarnings(warnings)
	if !strings.Contains(joined, "插件 A 安装失败") || !strings.Contains(joined, "插件 B 安装失败") {
		t.Fatalf("joined warnings = %q, want both entries", joined)
	}

	longWarning := errors.New(strings.Repeat("x", 600))
	joined = joinBrowserStartExtensionWarnings([]error{longWarning})
	if len(joined) != 503 || !strings.HasSuffix(joined, "…") {
		t.Fatalf("long warning not truncated: len=%d suffix=%q", len(joined), joined[len(joined)-3:])
	}
}

func TestBridgeSchemeForEngine(t *testing.T) {
	if got := bridgeSchemeForEngine(browser.CoreEngineAliasmodeChromium); got != proxy.BridgeSchemeSOCKS5 {
		t.Fatalf("aliasmode scheme = %q, want %q", got, proxy.BridgeSchemeSOCKS5)
	}
	if got := bridgeSchemeForEngine(browser.CoreEngineFingerprintChromium); got != proxy.BridgeSchemeHTTP {
		t.Fatalf("fingerprint scheme = %q, want %q", got, proxy.BridgeSchemeHTTP)
	}
	if got := bridgeSchemeForEngine(browser.CoreEngineVanillaChromium); got != proxy.BridgeSchemeHTTP {
		t.Fatalf("vanilla scheme = %q, want %q", got, proxy.BridgeSchemeHTTP)
	}
	if got := bridgeSchemeForEngine(""); got != proxy.BridgeSchemeHTTP {
		t.Fatalf("empty scheme = %q, want %q", got, proxy.BridgeSchemeHTTP)
	}
}

func TestPrepareBrowserLaunchContextSanitizesFingerprintAndLaunchArgs(t *testing.T) {
	rootDir := t.TempDir()
	chromeDir := filepath.Join(rootDir, "chrome")
	if err := os.MkdirAll(chromeDir, 0o755); err != nil {
		t.Fatalf("mkdir chrome dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(chromeDir, "chrome.exe"), []byte("stub"), 0o755); err != nil {
		t.Fatalf("write fake chrome: %v", err)
	}

	app := NewApp(rootDir)
	app.config = config.DefaultConfig()
	app.config.Browser.UserDataRoot = filepath.Join(rootDir, "data")
	app.config.Browser.Cores = []config.BrowserCore{
		{CoreId: "c-fp", CoreName: "FP", CorePath: chromeDir, IsDefault: true},
	}
	app.browserMgr = browser.NewManager(app.config, rootDir)

	profile := &browser.Profile{
		ProfileId:   "p-sanitize-launch",
		ProfileName: "Sanitize Launch",
		UserDataDir: "p-sanitize-launch",
		CoreId:      "c-fp",
		ProxyId:     "__direct__",
		ProxyConfig: "direct://",
		FingerprintArgs: []string{
			"--fingerprint=999",
			"--lang=en-US",
			"--no-proxy-server",
			"--proxy-pac-url",
			"http://evil.local/fp.pac",
			"--proxy-auto-detect",
			"--remote-debugging-port=9222",
			"--remote-allow-origins=*",
		},
		LaunchArgs: []string{
			"--proxy-pac-url=http://evil.local/launch.pac",
			"--remote-debugging-pipe",
			"--disable-sync",
		},
	}

	origFind := findBrowserUserDataProcesses
	defer func() { findBrowserUserDataProcesses = origFind }()
	findBrowserUserDataProcesses = func(string) ([]browserUserDataProcess, error) { return nil, nil }

	input := newBrowserStartInput(profile.ProfileId, []string{"--proxy-auto-detect", "--mute-audio"}, nil, false, false, true, "", "")
	ctxRes, err := app.prepareBrowserLaunchContext(input, profile, nil, nil)
	if err != nil {
		t.Fatalf("prepareBrowserLaunchContext() error = %v", err)
	}

	allArgs := append([]string{}, ctxRes.fingerprintLaunchArgs...)
	allArgs = append(allArgs, ctxRes.sanitizedProfileLaunchArgs...)
	allArgs = append(allArgs, ctxRes.sanitizedExtraLaunchArgs...)
	for _, forbidden := range []string{
		"--no-proxy-server",
		"--proxy-pac-url",
		"http://evil.local/fp.pac",
		"--proxy-pac-url=http://evil.local/launch.pac",
		"--proxy-auto-detect",
		"--remote-debugging-port=9222",
		"--remote-allow-origins=*",
		"--remote-debugging-pipe",
	} {
		for _, got := range allArgs {
			if got == forbidden {
				t.Fatalf("launch context unexpectedly retained managed arg %q in %#v", forbidden, allArgs)
			}
		}
	}
	assertArgsContain(t, ctxRes.fingerprintLaunchArgs, "--fingerprint=999")
	assertArgsContain(t, ctxRes.fingerprintLaunchArgs, "--lang=en-US")
	assertArgsContain(t, ctxRes.sanitizedProfileLaunchArgs, "--disable-sync")
	assertArgsContain(t, ctxRes.sanitizedExtraLaunchArgs, "--mute-audio")
}

func TestPrepareBrowserLaunchContextOrdersOrphanTerminationBeforeBookmarksAndPrefs(t *testing.T) {
	rootDir := t.TempDir()
	chromeDir := filepath.Join(rootDir, "chrome")
	if err := os.MkdirAll(chromeDir, 0o755); err != nil {
		t.Fatalf("mkdir chrome dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(chromeDir, "chrome.exe"), []byte("stub"), 0o755); err != nil {
		t.Fatalf("write fake chrome: %v", err)
	}

	app := NewApp(rootDir)
	app.config = config.DefaultConfig()
	app.config.Browser.UserDataRoot = filepath.Join(rootDir, "data")
	app.config.Browser.Cores = []config.BrowserCore{
		{CoreId: "c-fp", CoreName: "FP", CorePath: chromeDir, IsDefault: true},
	}
	app.browserMgr = browser.NewManager(app.config, rootDir)

	profile := &browser.Profile{
		ProfileId:       "p-order",
		ProfileName:     "Order Test",
		UserDataDir:     "p-order",
		CoreId:          "c-fp",
		ProxyId:         "__direct__",
		ProxyConfig:     "direct://",
		FingerprintArgs: []string{"--fingerprint=123", "--lang=en-US"},
	}

	origFind := findBrowserUserDataProcesses
	origTerm := terminateBrowserUserDataProcess
	defer func() {
		findBrowserUserDataProcesses = origFind
		terminateBrowserUserDataProcess = origTerm
	}()

	userDataDir := app.browserMgr.ResolveUserDataDir(profile)
	defaultDir := filepath.Join(userDataDir, "Default")
	bookmarksPath := filepath.Join(defaultDir, "Bookmarks")
	prefsPath := filepath.Join(defaultDir, "Preferences")

	terminatedCalled := false
	findBrowserUserDataProcesses = func(string) ([]browserUserDataProcess, error) {
		return []browserUserDataProcess{{PID: 4242, CommandLine: "chrome.exe --user-data-dir=" + userDataDir}}, nil
	}
	terminateBrowserUserDataProcess = func(pid int, _ time.Duration) error {
		terminatedCalled = true
		if _, err := os.Stat(bookmarksPath); !os.IsNotExist(err) {
			t.Fatalf("Bookmarks written BEFORE orphan termination")
		}
		if _, err := os.Stat(prefsPath); !os.IsNotExist(err) {
			t.Fatalf("Preferences written BEFORE orphan termination")
		}
		// Simulate orphan flushing stale files right before dying.
		if err := os.MkdirAll(defaultDir, 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(bookmarksPath, []byte(`{"stale":true}`), 0o644); err != nil {
			return err
		}
		return os.WriteFile(prefsPath, []byte(`{"intl":{"accept_languages":"zh-CN"}}`), 0o644)
	}

	bookmarks := []BrowserBookmark{{Name: "Example", URL: "https://example.com"}}
	input := newBrowserStartInput(profile.ProfileId, nil, nil, false, false, true, "", "")
	if _, err := app.prepareBrowserLaunchContext(input, profile, bookmarks, nil); err != nil {
		t.Fatalf("prepareBrowserLaunchContext() error = %v", err)
	}
	if !terminatedCalled {
		t.Fatal("expected terminateBrowserUserDataProcess to be called")
	}

	bookmarksBytes, err := os.ReadFile(bookmarksPath)
	if err != nil {
		t.Fatalf("read Bookmarks: %v", err)
	}
	if !strings.Contains(string(bookmarksBytes), "https://example.com") {
		t.Fatalf("Bookmarks overwritten by orphan or missing expected bookmark: %s", bookmarksBytes)
	}

	prefsBytes, err := os.ReadFile(prefsPath)
	if err != nil {
		t.Fatalf("read Preferences: %v", err)
	}
	var prefs map[string]interface{}
	if err := json.Unmarshal(prefsBytes, &prefs); err != nil {
		t.Fatalf("unmarshal Preferences: %v", err)
	}
	intl, _ := prefs["intl"].(map[string]interface{})
	if intl["accept_languages"] != "en-US,en" {
		t.Fatalf("Preferences accept_languages = %#v, want en-US,en", intl["accept_languages"])
	}
}

func TestPrepareBrowserStartPlanSelectsBridgeSchemeByEngine(t *testing.T) {
	mihomoPath, err := filepath.Abs(filepath.Join("..", "bin", "mihomo.exe"))
	if err != nil {
		t.Fatalf("resolve mihomo binary: %v", err)
	}
	if _, statErr := os.Stat(mihomoPath); statErr != nil {
		t.Skipf("bin/mihomo.exe not present (%s): %v", mihomoPath, statErr)
	}

	rootDir := t.TempDir()
	for _, dir := range []string{"fp", "aliasmode", "vanilla"} {
		coreDir := filepath.Join(rootDir, "cores", dir)
		if err := os.MkdirAll(coreDir, 0o755); err != nil {
			t.Fatalf("mkdir core dir: %v", err)
		}
		if err := os.WriteFile(filepath.Join(coreDir, "chrome.exe"), []byte("stub"), 0o755); err != nil {
			t.Fatalf("write fake chrome: %v", err)
		}
	}

	app := NewApp(rootDir)
	app.config = config.DefaultConfig()
	app.config.Browser.UserDataRoot = filepath.Join(rootDir, "data")
	app.config.Browser.MihomoBinaryPath = mihomoPath
	app.config.Browser.Cores = []config.BrowserCore{
		{CoreId: "c-fp", CoreName: "FP", CorePath: filepath.Join(rootDir, "cores", "fp"), EngineType: browser.CoreEngineFingerprintChromium, IsDefault: true},
		{CoreId: "c-am", CoreName: "Aliasmode", CorePath: filepath.Join(rootDir, "cores", "aliasmode"), EngineType: browser.CoreEngineAliasmodeChromium},
		{CoreId: "c-vn", CoreName: "Vanilla", CorePath: filepath.Join(rootDir, "cores", "vanilla"), EngineType: browser.CoreEngineVanillaChromium},
	}
	proxies := []BrowserProxy{
		{ProxyId: "px-1", ProxyName: "Node 1", ProxyConfig: "http://127.0.0.1:8080"},
	}
	app.config.Browser.Proxies = proxies
	app.browserMgr = browser.NewManager(app.config, rootDir)
	app.mihomoMgr = proxy.NewMihomoManager(app.config, rootDir)
	t.Cleanup(app.mihomoMgr.StopAll)

	origFind := findBrowserUserDataProcesses
	defer func() { findBrowserUserDataProcesses = origFind }()
	findBrowserUserDataProcesses = func(string) ([]browserUserDataProcess, error) { return nil, nil }

	cases := []struct {
		coreID       string
		wantPrefix   string
		wantLoopback bool
	}{
		{coreID: "c-am", wantPrefix: "socks5://127.0.0.1:", wantLoopback: true},
		{coreID: "c-fp", wantPrefix: "http://127.0.0.1:", wantLoopback: false},
		{coreID: "c-vn", wantPrefix: "http://127.0.0.1:", wantLoopback: false},
	}

	for _, tc := range cases {
		t.Run(tc.coreID, func(t *testing.T) {
			profile := &browser.Profile{
				ProfileId:       "prof-" + tc.coreID,
				ProfileName:     "Prof " + tc.coreID,
				UserDataDir:     "prof-" + tc.coreID,
				CoreId:          tc.coreID,
				ProxyMode:       browser.ProxyModeFixed,
				ProxyId:         "px-1",
				ProxyConfig:     "http://127.0.0.1:8080",
				FingerprintArgs: []string{"--fingerprint=123", "--lang=en-US"},
			}
			plan, err := app.prepareBrowserStartPlan(newBrowserStartInput(profile.ProfileId, nil, nil, false, false, false, "", ""), profile)
			if err != nil {
				t.Fatalf("prepareBrowserStartPlan(%s) error = %v", tc.coreID, err)
			}
			defer plan.releaseBridgeIfNeeded(app)

			if !strings.HasPrefix(plan.effectiveProxy, tc.wantPrefix) {
				t.Fatalf("effectiveProxy = %q, want prefix %q", plan.effectiveProxy, tc.wantPrefix)
			}
			assertArgsContain(t, plan.args, "--proxy-server="+plan.effectiveProxy)
			hasLoopback := hasLaunchArgFlag(plan.args, "--aliasmode-closed-loopback-ports")
			if hasLoopback != tc.wantLoopback {
				t.Fatalf("has --aliasmode-closed-loopback-ports = %v, want %v (args=%#v)", hasLoopback, tc.wantLoopback, plan.args)
			}
		})
	}
}

func TestPrepareBrowserStartPlanSanitizesStartURLsAndDefaultStartURLs(t *testing.T) {
	rootDir := t.TempDir()
	chromeDir := filepath.Join(rootDir, "chrome")
	if err := os.MkdirAll(chromeDir, 0o755); err != nil {
		t.Fatalf("mkdir chrome dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(chromeDir, "chrome.exe"), []byte("stub"), 0o755); err != nil {
		t.Fatalf("write fake chrome: %v", err)
	}

	app := NewApp(rootDir)
	app.config = config.DefaultConfig()
	app.config.Browser.UserDataRoot = filepath.Join(rootDir, "data")
	app.config.Browser.DefaultStartURLs = []string{
		"--no-proxy-server",
		"--proxy-pac-url",
		"http://evil.local/default.pac",
		"--remote-debugging-port=9222",
		"-bad-flag",
		"https://default.example.com",
	}
	app.config.Browser.Cores = []config.BrowserCore{
		{CoreId: "c-fp", CoreName: "FP", CorePath: chromeDir, IsDefault: true},
	}
	app.browserMgr = browser.NewManager(app.config, rootDir)

	origFind := findBrowserUserDataProcesses
	defer func() { findBrowserUserDataProcesses = origFind }()
	findBrowserUserDataProcesses = func(string) ([]browserUserDataProcess, error) { return nil, nil }

	profile := &browser.Profile{
		ProfileId:       "p-urls-1",
		ProfileName:     "URLs Sanitize",
		UserDataDir:     "p-urls-1",
		CoreId:          "c-fp",
		ProxyId:         "__direct__",
		ProxyConfig:     "direct://",
		FingerprintArgs: []string{"--fingerprint=123"},
	}

	// Explicit startURLs with injected flags
	planExplicit, err := app.prepareBrowserStartPlan(newBrowserStartInput(
		profile.ProfileId,
		nil,
		[]string{
			"--no-proxy-server",
			"--proxy-pac-url=http://evil.local/start.pac",
			"--proxy-pac-url",
			"http://evil.local/space.pac",
			"--remote-debugging-port=9222",
			"--proxy-auto-detect",
			"-single-dash",
			"https://explicit.example.com",
		},
		false, false, true, "", "",
	), profile)
	if err != nil {
		t.Fatalf("prepareBrowserStartPlan(explicit) error = %v", err)
	}
	assertArgsContain(t, planExplicit.args, "https://explicit.example.com")
	for _, forbidden := range []string{
		"--proxy-pac-url=http://evil.local/start.pac",
		"--proxy-pac-url",
		"http://evil.local/space.pac",
		"--remote-debugging-port=9222",
		"--proxy-auto-detect",
		"-single-dash",
	} {
		for _, got := range planExplicit.args {
			if got == forbidden {
				t.Fatalf("explicit plan.args unexpectedly retained %q in %#v", forbidden, planExplicit.args)
			}
		}
	}

	// DefaultStartURLs fallback with injected flags (only direct:// adds legitimate --no-proxy-server once)
	planDefault, err := app.prepareBrowserStartPlan(newBrowserStartInput(
		profile.ProfileId,
		nil,
		nil,
		false, false, true, "", "",
	), profile)
	if err != nil {
		t.Fatalf("prepareBrowserStartPlan(default) error = %v", err)
	}
	assertArgsContain(t, planDefault.args, "https://default.example.com")
	for _, forbidden := range []string{
		"--proxy-pac-url",
		"http://evil.local/default.pac",
		"--remote-debugging-port=9222",
		"-bad-flag",
	} {
		for _, got := range planDefault.args {
			if got == forbidden {
				t.Fatalf("default plan.args unexpectedly retained %q in %#v", forbidden, planDefault.args)
			}
		}
	}
	noProxyCount := 0
	for _, got := range planDefault.args {
		if got == "--no-proxy-server" {
			noProxyCount++
		}
	}
	if noProxyCount != 1 {
		t.Fatalf("expected exactly 1 --no-proxy-server from direct://, got %d in %#v", noProxyCount, planDefault.args)
	}
}

func TestSnapshotBrowserLaunchDefaultsConcurrentConfigWriteNoRace(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.config.Browser.DefaultStartURLs = []string{"https://initial.example.com"}
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		for i := 0; i < 40; i++ {
			unlock := config.LockConfigWrite()
			app.config.Browser.DefaultStartURLs = []string{"https://example.com"}
			app.config.Browser.RestoreLastSession = i%2 == 0
			unlock()
		}
	}()
	go func() {
		defer wg.Done()
		for i := 0; i < 40; i++ {
			urls, _ := app.snapshotBrowserLaunchDefaults()
			if len(urls) == 0 {
				t.Errorf("expected non-empty default urls")
				return
			}
		}
	}()
	wg.Wait()
}

func TestResolveStartPlanProxyTargetPriority(t *testing.T) {
	proxies := []BrowserProxy{
		{ProxyId: "px-profile", ProxyConfig: "socks5://127.0.0.1:1111"},
		{ProxyId: "px-temp", ProxyConfig: "chain://px-entry,px-exit"},
		{ProxyId: "px-dynamic", ProxyConfig: "socks5://127.0.0.1:2222"},
	}
	profile := &BrowserProfile{
		ProfileId:   "prof-1",
		ProxyId:     "px-profile",
		ProxyConfig: "socks5://127.0.0.1:9999",
	}

	// 1) ForceDirectProxy overrides everything.
	id, cfg := resolveStartPlanProxyTarget(
		browserStartInput{ForceDirectProxy: true, TemporaryProxyID: "px-temp", TemporaryProxyConfig: "socks5://127.0.0.1:3333"},
		profile,
		profileProxyBridgeRef{ProxyID: "px-dynamic"},
		proxies,
	)
	if id != temporaryDirectProxyID || cfg != "direct://" {
		t.Fatalf("tier 1 ForceDirectProxy = (%q, %q), want (%q, direct://)", id, cfg, temporaryDirectProxyID)
	}

	// 2) TemporaryProxyID __direct__ overrides stale profile.ProxyId.
	id, cfg = resolveStartPlanProxyTarget(
		browserStartInput{TemporaryProxyID: "__direct__", TemporaryProxyConfig: "socks5://127.0.0.1:3333"},
		profile,
		profileProxyBridgeRef{ProxyID: "px-dynamic"},
		proxies,
	)
	if id != temporaryDirectProxyID || cfg != "direct://" {
		t.Fatalf("tier 2 __direct__ = (%q, %q), want (%q, direct://)", id, cfg, temporaryDirectProxyID)
	}

	// 2b) TemporaryProxyID resolves from pool.
	id, cfg = resolveStartPlanProxyTarget(
		browserStartInput{TemporaryProxyID: "px-temp", TemporaryProxyConfig: "socks5://127.0.0.1:3333"},
		profile,
		profileProxyBridgeRef{ProxyID: "px-dynamic"},
		proxies,
	)
	if id != "px-temp" || cfg != "chain://px-entry,px-exit" {
		t.Fatalf("tier 2 pool = (%q, %q), want (px-temp, chain://px-entry,px-exit)", id, cfg)
	}

	// 3) TemporaryProxyConfig clears stale profile.ProxyId.
	id, cfg = resolveStartPlanProxyTarget(
		browserStartInput{TemporaryProxyConfig: "socks5://127.0.0.1:3333"},
		profile,
		profileProxyBridgeRef{ProxyID: "px-dynamic"},
		proxies,
	)
	if id != "" || cfg != "socks5://127.0.0.1:3333" {
		t.Fatalf("tier 3 TemporaryProxyConfig = (%q, %q), want ('', socks5://127.0.0.1:3333)", id, cfg)
	}

	// 4) acquiredProxyBridge.ProxyID (dynamic mode) overrides profile.
	id, cfg = resolveStartPlanProxyTarget(
		browserStartInput{},
		profile,
		profileProxyBridgeRef{ProxyID: "px-dynamic"},
		proxies,
	)
	if id != "px-dynamic" || cfg != "socks5://127.0.0.1:2222" {
		t.Fatalf("tier 4 dynamic = (%q, %q), want (px-dynamic, socks5://127.0.0.1:2222)", id, cfg)
	}

	// 5) profile.ProxyId looks up latest pool config.
	id, cfg = resolveStartPlanProxyTarget(browserStartInput{}, profile, profileProxyBridgeRef{}, proxies)
	if id != "px-profile" || cfg != "socks5://127.0.0.1:1111" {
		t.Fatalf("tier 5 profile.ProxyId = (%q, %q), want (px-profile, socks5://127.0.0.1:1111)", id, cfg)
	}

	// 6) profile.ProxyConfig fallback when ProxyId is empty.
	id, cfg = resolveStartPlanProxyTarget(browserStartInput{}, &BrowserProfile{ProxyConfig: "socks5://127.0.0.1:4444"}, profileProxyBridgeRef{}, proxies)
	if id != "" || cfg != "socks5://127.0.0.1:4444" {
		t.Fatalf("tier 6 profile.ProxyConfig = (%q, %q), want ('', socks5://127.0.0.1:4444)", id, cfg)
	}
}

func TestPrepareBrowserStartPlanAutoSyncDisplayScaleDisabled(t *testing.T) {
	rootDir := t.TempDir()
	coreDir := filepath.Join(rootDir, "cores", "aliasmode")
	if err := os.MkdirAll(coreDir, 0o755); err != nil {
		t.Fatalf("mkdir aliasmode core dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(coreDir, "chrome.exe"), []byte("stub"), 0o755); err != nil {
		t.Fatalf("write fake chrome: %v", err)
	}

	disabled := false
	app := NewApp(rootDir)
	app.config = config.DefaultConfig()
	app.config.Browser.UserDataRoot = filepath.Join(rootDir, "data")
	app.config.Browser.AutoSyncDisplayScale = &disabled
	app.config.Browser.Cores = []config.BrowserCore{
		{CoreId: "c-am", CoreName: "Aliasmode", CorePath: coreDir, EngineType: browser.CoreEngineAliasmodeChromium, IsDefault: true},
	}
	app.browserMgr = browser.NewManager(app.config, rootDir)

	origFind := findBrowserUserDataProcesses
	defer func() { findBrowserUserDataProcesses = origFind }()
	findBrowserUserDataProcesses = func(string) ([]browserUserDataProcess, error) { return nil, nil }

	profileAutoOmitted := &browser.Profile{
		ProfileId:       "prof-am-noscale",
		ProfileName:     "Aliasmode No Auto Scale",
		UserDataDir:     "prof-am-noscale",
		CoreId:          "c-am",
		ProxyId:         "__direct__",
		ProxyConfig:     "direct://",
		FingerprintArgs: []string{"--fingerprint=123", "--lang=en-US"},
	}
	planOmitted, err := app.prepareBrowserStartPlan(newBrowserStartInput(profileAutoOmitted.ProfileId, nil, nil, false, false, false, "", ""), profileAutoOmitted)
	if err != nil {
		t.Fatalf("prepareBrowserStartPlan(omitted) error = %v", err)
	}
	defer planOmitted.releaseBridgeIfNeeded(app)
	if hasLaunchArgFlag(planOmitted.args, "--force-device-scale-factor") {
		t.Fatalf("unexpected --force-device-scale-factor when AutoSyncDisplayScale is false: %#v", planOmitted.args)
	}

	profileExplicit := &browser.Profile{
		ProfileId:       "prof-am-explicit-scale",
		ProfileName:     "Aliasmode Explicit Scale",
		UserDataDir:     "prof-am-explicit-scale",
		CoreId:          "c-am",
		ProxyId:         "__direct__",
		ProxyConfig:     "direct://",
		FingerprintArgs: []string{"--fingerprint=123", "--lang=en-US", "--force-device-scale-factor=1.25"},
	}
	planExplicit, err := app.prepareBrowserStartPlan(newBrowserStartInput(profileExplicit.ProfileId, nil, nil, false, false, false, "", ""), profileExplicit)
	if err != nil {
		t.Fatalf("prepareBrowserStartPlan(explicit) error = %v", err)
	}
	defer planExplicit.releaseBridgeIfNeeded(app)
	assertArgsContain(t, planExplicit.args, "--force-device-scale-factor=1.25")
}
