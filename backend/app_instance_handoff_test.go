package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func setupHandoffTestApp(t *testing.T, profile *browser.Profile) (*App, string) {
	t.Helper()
	rootDir := t.TempDir()
	chromeDir := filepath.Join(rootDir, "chrome")
	if err := os.MkdirAll(chromeDir, 0o755); err != nil {
		t.Fatalf("mkdir chrome dir: %v", err)
	}
	fakeChrome := filepath.Join(chromeDir, "chrome.exe")
	if err := os.WriteFile(fakeChrome, []byte("stub"), 0o755); err != nil {
		t.Fatalf("write fake chrome: %v", err)
	}

	app := NewApp(rootDir)
	app.config = &config.Config{}
	app.config.Browser.UserDataRoot = "data"
	app.config.Browser.Cores = []config.BrowserCore{
		{CoreId: "core-1", CoreName: "Test", CorePath: "chrome", IsDefault: true},
	}
	app.browserMgr = browser.NewManager(app.config, rootDir)
	app.browserMgr.Profiles[profile.ProfileId] = profile
	return app, fakeChrome
}

func TestOpenBrowserWindowForRunningProfilePreservesProtectionArgs(t *testing.T) {
	profile := &browser.Profile{
		ProfileId:   "p-protected",
		ProfileName: "Protected Running",
		UserDataDir: "p-protected",
		CoreId:      "core-1",
		ProxyId:     "proxy-us",
		ProxyConfig: "socks5://127.0.0.1:1080",
		Running:     true,
		Pid:         os.Getpid(),
		LastLaunchArgs: []string{
			"--user-data-dir=old",
			"--restore-last-session",
			"--proxy-server=http://127.0.0.1:18080",
			"--proxy-bypass-list=localhost;127.0.0.1",
			"--fingerprint=424242",
			"--fingerprint-platform=windows",
			"--lang=en-US",
			"--timezone=America/New_York",
			"--disable-non-proxied-udp",
			"https://previous.example.com",
		},
	}
	app, _ := setupHandoffTestApp(t, profile)

	origStart := startBrowserWindowProcess
	defer func() { startBrowserWindowProcess = origStart }()

	var launchedArgs []string
	startBrowserWindowProcess = func(_ string, args []string) (*exec.Cmd, error) {
		launchedArgs = append([]string{}, args...)
		return nil, nil
	}

	targetURL := "https://github.com/login/device"
	if err := app.openBrowserWindowForRunningProfile(profile, nil, []string{targetURL}); err != nil {
		t.Fatalf("openBrowserWindowForRunningProfile() error = %v", err)
	}

	wantUserData := "--user-data-dir=" + app.browserMgr.ResolveUserDataDir(profile)
	for _, want := range []string{
		wantUserData,
		"--proxy-server=http://127.0.0.1:18080",
		"--proxy-bypass-list=localhost;127.0.0.1",
		"--fingerprint=424242",
		"--fingerprint-platform=windows",
		"--lang=en-US",
		"--timezone=America/New_York",
		"--disable-non-proxied-udp",
		targetURL,
	} {
		if !containsArg(launchedArgs, want) {
			t.Fatalf("launched args %v missing %q", launchedArgs, want)
		}
	}
	for _, forbidden := range []string{"--restore-last-session", "https://previous.example.com"} {
		if containsArg(launchedArgs, forbidden) {
			t.Fatalf("launched args unexpectedly contained %q: %v", forbidden, launchedArgs)
		}
	}
	for _, arg := range launchedArgs {
		if strings.HasPrefix(strings.ToLower(arg), "--remote-debugging-port") {
			t.Fatalf("launched args unexpectedly contained CDP flag: %v", launchedArgs)
		}
	}
}

func TestOpenBrowserWindowForRunningProfileFailsClosedOnStaleOrUnprotectedProxy(t *testing.T) {
	staleProfile := &browser.Profile{
		ProfileId:   "p-stale",
		UserDataDir: "p-stale",
		CoreId:      "core-1",
		Running:     true,
		Pid:         99999999,
	}
	app, _ := setupHandoffTestApp(t, staleProfile)

	origStart := startBrowserWindowProcess
	defer func() { startBrowserWindowProcess = origStart }()
	called := false
	startBrowserWindowProcess = func(_ string, _ []string) (*exec.Cmd, error) {
		called = true
		return nil, nil
	}

	err := app.openBrowserWindowForRunningProfile(staleProfile, nil, []string{"https://example.com"})
	if !errors.Is(err, errProfileNotRunningForHandoff) {
		t.Fatalf("expected errProfileNotRunningForHandoff, got %v", err)
	}
	if called {
		t.Fatal("stale running profile should never invoke browser process")
	}
	if app.browserMgr.Profiles["p-stale"].Running {
		t.Fatal("stale profile should be marked stopped")
	}

	missingProxyCtxProfile := &browser.Profile{
		ProfileId:       "p-missing-proxy-ctx",
		UserDataDir:     "p-missing-proxy-ctx",
		CoreId:          "core-1",
		ProxyId:         "proxy-us",
		ProxyConfig:     "socks5://10.0.0.2:1080",
		FingerprintArgs: []string{"--fingerprint=123"},
		Running:         true,
		Pid:             os.Getpid(),
		LastLaunchArgs:  nil,
	}
	app2, _ := setupHandoffTestApp(t, missingProxyCtxProfile)
	if err := app2.openBrowserWindowForRunningProfile(missingProxyCtxProfile, nil, []string{"https://example.com"}); err == nil {
		t.Fatal("expected error when non-direct running profile lacks proxy launch context")
	}
}

func TestExtractHandoffProtectionArgsProtectsAliasmodeFlags(t *testing.T) {
	args := extractHandoffProtectionArgs([]string{
		"--proxy-server=socks5://127.0.0.1:17890",
		"--aliasmode-closed-loopback-ports=17890",
		"--aliasmode-custom-flag=enabled",
		"--fingerprint-locale=en-US",
		"--unknown-user-arg",
	}, "C:\\userdata\\p1")

	assertArgsContain(t, args, "--aliasmode-closed-loopback-ports=17890")
	assertArgsContain(t, args, "--aliasmode-custom-flag=enabled")
	assertArgsContain(t, args, "--fingerprint-locale=en-US")
	for _, arg := range args {
		if arg == "--unknown-user-arg" {
			t.Fatalf("non-protected flag leaked into handoff args: %#v", args)
		}
	}
}

func TestOpenBrowserWindowForRunningProfileSanitizesStartURLsAndFallbackFingerprintArgs(t *testing.T) {
	profile := &browser.Profile{
		ProfileId:   "p-handoff-sanitize",
		ProfileName: "Handoff Sanitize",
		UserDataDir: "p-handoff-sanitize",
		CoreId:      "core-1",
		ProxyId:     "__direct__",
		ProxyConfig: "direct://",
		FingerprintArgs: []string{
			"--fingerprint=424242",
			"--no-proxy-server",
			"--proxy-pac-url=http://evil.local/fp.pac",
			"--remote-debugging-port=9222",
			"--lang=en-US",
		},
		Running:        true,
		Pid:            os.Getpid(),
		LastLaunchArgs: nil,
	}
	app, _ := setupHandoffTestApp(t, profile)

	origStart := startBrowserWindowProcess
	defer func() { startBrowserWindowProcess = origStart }()

	var launchedArgs []string
	startBrowserWindowProcess = func(_ string, args []string) (*exec.Cmd, error) {
		launchedArgs = append([]string{}, args...)
		return nil, nil
	}

	err := app.openBrowserWindowForRunningProfile(profile, nil, []string{
		"--no-proxy-server",
		"--proxy-pac-url",
		"http://evil.local/url.pac",
		"--remote-debugging-port=9222",
		"-bad-flag",
		"https://good.example.com",
	})
	if err != nil {
		t.Fatalf("openBrowserWindowForRunningProfile() error = %v", err)
	}

	assertArgsContain(t, launchedArgs, "--fingerprint=424242")
	assertArgsContain(t, launchedArgs, "--lang=en-US")
	assertArgsContain(t, launchedArgs, "https://good.example.com")
	for _, forbidden := range []string{
		"--no-proxy-server",
		"--proxy-pac-url=http://evil.local/fp.pac",
		"--proxy-pac-url",
		"http://evil.local/url.pac",
		"--remote-debugging-port=9222",
		"-bad-flag",
	} {
		if containsArg(launchedArgs, forbidden) {
			t.Fatalf("handoff launched args unexpectedly contained %q: %#v", forbidden, launchedArgs)
		}
	}
}

func setupMultiCoreHandoffTestApp(t *testing.T, profile *browser.Profile) (*App, string, string) {
	t.Helper()
	rootDir := t.TempDir()
	coreADir := filepath.Join(rootDir, "core-a")
	coreBDir := filepath.Join(rootDir, "core-b")
	for _, dir := range []string{coreADir, coreBDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir core dir %s: %v", dir, err)
		}
	}
	coreABin := filepath.Join(coreADir, "chrome.exe")
	coreBBin := filepath.Join(coreBDir, "chrome.exe")
	if err := os.WriteFile(coreABin, []byte("core-a"), 0o755); err != nil {
		t.Fatalf("write core-a stub: %v", err)
	}
	if err := os.WriteFile(coreBBin, []byte("core-b"), 0o755); err != nil {
		t.Fatalf("write core-b stub: %v", err)
	}

	app := NewApp(rootDir)
	app.config = &config.Config{}
	app.config.Browser.UserDataRoot = "data"
	app.config.Browser.Cores = []config.BrowserCore{
		{CoreId: "core-a", CoreName: "Core A", CorePath: "core-a", IsDefault: true},
		{CoreId: "core-b", CoreName: "Core B", CorePath: "core-b"},
	}
	app.browserMgr = browser.NewManager(app.config, rootDir)
	app.browserMgr.Profiles[profile.ProfileId] = profile
	return app, coreABin, coreBBin
}

func TestOpenBrowserWindowForRunningProfilePrefersTrackedBinaryOverEditedCore(t *testing.T) {
	profile := &browser.Profile{
		ProfileId:      "p-core-a",
		ProfileName:    "Core A Running",
		UserDataDir:    "p-core-a",
		CoreId:         "core-a",
		LastLaunchArgs: []string{"--fingerprint=1001"},
	}
	app, coreABin, coreBBin := setupMultiCoreHandoffTestApp(t, profile)

	app.browserMgr.Mutex.Lock()
	app.markProfileRunningLocked(profile.ProfileId, profile, &exec.Cmd{Path: coreABin}, os.Getpid(), "")
	// 模拟实例运行期间用户在界面编辑并保存了新的内核 core-b。
	profile.CoreId = "core-b"
	app.browserMgr.Mutex.Unlock()

	origStart := startBrowserWindowProcess
	defer func() { startBrowserWindowProcess = origStart }()

	var launchedBinary string
	startBrowserWindowProcess = func(binaryPath string, _ []string) (*exec.Cmd, error) {
		launchedBinary = binaryPath
		return nil, nil
	}

	if err := app.openBrowserWindowForRunningProfile(profile, nil, []string{"https://example.com"}); err != nil {
		t.Fatalf("openBrowserWindowForRunningProfile() error = %v", err)
	}
	if filepath.Clean(launchedBinary) != filepath.Clean(coreABin) {
		t.Fatalf("handoff launched binary = %q, want running binary %q instead of edited %q", launchedBinary, coreABin, coreBBin)
	}

	app.browserMgr.Mutex.Lock()
	app.markProfileStoppedLocked(profile.ProfileId, profile)
	if tracked := app.runningBrowserBinaries[profile.ProfileId]; tracked != "" {
		app.browserMgr.Mutex.Unlock()
		t.Fatalf("runningBrowserBinaries[%q] = %q after stop, want empty", profile.ProfileId, tracked)
	}
	app.browserMgr.Mutex.Unlock()
}

func TestOpenBrowserWindowForRunningProfileUsesRecoveredRunningBinary(t *testing.T) {
	profile := &browser.Profile{
		ProfileId:      "p-recovered-core",
		ProfileName:    "Recovered Core",
		UserDataDir:    "p-recovered-core",
		CoreId:         "core-b",
		LastLaunchArgs: []string{"--fingerprint=1002"},
	}
	app, coreABin, _ := setupMultiCoreHandoffTestApp(t, profile)

	app.browserMgr.Mutex.Lock()
	app.markProfileRunningLocked(profile.ProfileId, profile, nil, os.Getpid(), "")
	app.setRunningBrowserBinaryLocked(profile.ProfileId, coreABin)
	app.browserMgr.Mutex.Unlock()

	origStart := startBrowserWindowProcess
	defer func() { startBrowserWindowProcess = origStart }()

	var launchedBinary string
	startBrowserWindowProcess = func(binaryPath string, _ []string) (*exec.Cmd, error) {
		launchedBinary = binaryPath
		return nil, nil
	}

	if err := app.openBrowserWindowForRunningProfile(profile, nil, []string{"https://example.com"}); err != nil {
		t.Fatalf("openBrowserWindowForRunningProfile() error = %v", err)
	}
	if filepath.Clean(launchedBinary) != filepath.Clean(coreABin) {
		t.Fatalf("handoff launched binary = %q, want recovered binary %q", launchedBinary, coreABin)
	}
}

func TestCurrentProfileWindowMarkerTargetPrefersRunningBinary(t *testing.T) {
	profile := &browser.Profile{
		ProfileId:   "p-marker-core",
		ProfileName: "Marker Core Running",
		UserDataDir: "p-marker-core",
		CoreId:      "core-a",
	}
	app, coreABin, _ := setupMultiCoreHandoffTestApp(t, profile)

	app.browserMgr.Mutex.Lock()
	app.markProfileRunningLocked(profile.ProfileId, profile, &exec.Cmd{Path: coreABin}, os.Getpid(), "")
	// 运行中把配置内核改成 core-b，窗口装饰目标与反查核心 ID 仍应锁在运行中的 core-a。
	profile.CoreId = "core-b"
	app.browserMgr.Mutex.Unlock()

	target, ok := app.currentProfileWindowMarkerTarget(profile.ProfileId)
	if !ok {
		t.Fatal("expected currentProfileWindowMarkerTarget ok=true")
	}
	if filepath.Clean(target.chromeBinaryPath) != filepath.Clean(coreABin) {
		t.Fatalf("window marker chromeBinaryPath = %q, want %q", target.chromeBinaryPath, coreABin)
	}
	if gotCoreID := app.findCoreIDByBinaryPath(coreABin); gotCoreID != "core-a" {
		t.Fatalf("findCoreIDByBinaryPath(%q) = %q, want core-a", coreABin, gotCoreID)
	}
}
