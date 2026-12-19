package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/proxy"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func v114CreateFakeCoreDir(t *testing.T, dir string, exeName string, manifestVersion string) string {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("mkdir core dir %s: %v", dir, err)
	}
	if err := os.WriteFile(filepath.Join(dir, exeName), []byte("stub"), 0o755); err != nil {
		t.Fatalf("write fake core exe %s: %v", exeName, err)
	}
	if manifestVersion != "" {
		manifestJSON := fmt.Sprintf(`{"version": %q}`, manifestVersion)
		if err := os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(manifestJSON), 0o644); err != nil {
			t.Fatalf("write manifest.json: %v", err)
		}
	}
	return dir
}

func v114StubNoOrphanProcesses(t *testing.T) {
	t.Helper()
	origFind := findBrowserUserDataProcesses
	findBrowserUserDataProcesses = func(string) ([]browserUserDataProcess, error) { return nil, nil }
	t.Cleanup(func() { findBrowserUserDataProcesses = origFind })
}

func v114NewTestApp(t *testing.T, root string, cores []config.BrowserCore, proxies []BrowserProxy) *App {
	t.Helper()
	cfg := config.DefaultConfig()
	cfg.Browser.UserDataRoot = filepath.Join(root, "data")
	cfg.Browser.Cores = cores
	cfg.Browser.Proxies = append([]BrowserProxy{
		{ProxyId: "__direct__", ProxyName: "直连（不走代理）", ProxyConfig: "direct://"},
	}, proxies...)

	app := NewApp(root)
	app.config = cfg
	app.browserMgr = browser.NewManager(cfg, root)
	return app
}

// TestV114AcceptanceR1WebRTCPolicyLaunchContextAndPrefs verifies R1:
// integrated prepareBrowserLaunchContext / writeBrowserLanguagePreferences flow writes
// webrtc.ip_handling_policy into Default/Preferences preserving sibling keys, cleans up
// stale policy when cleared, and never creates Default/Preferences on empty args.
func TestV114AcceptanceR1WebRTCPolicyLaunchContextAndPrefs(t *testing.T) {
	v114StubNoOrphanProcesses(t)

	t.Run("writes webrtc policy preserving sibling keys and supports last-wins override", func(t *testing.T) {
		root := t.TempDir()
		coreDir := v114CreateFakeCoreDir(t, filepath.Join(root, "chrome", "aliasmode-160"), "chrome.exe", "160.0.0.0")
		app := v114NewTestApp(t, root, []config.BrowserCore{
			{CoreId: "c-am", CoreName: "Aliasmode", CorePath: coreDir, EngineType: browser.CoreEngineAliasmodeChromium, IsDefault: true},
		}, nil)

		profile := &browser.Profile{
			ProfileId:   "p-r1-merge",
			ProfileName: "R1 Merge",
			UserDataDir: "p-r1-merge",
			CoreId:      "c-am",
			ProxyId:     "__direct__",
			ProxyConfig: "direct://",
			FingerprintArgs: []string{
				"--fingerprint=424242",
				"--lang=en-US",
				"--disable-non-proxied-udp",
			},
		}

		userDataDir := app.browserMgr.ResolveUserDataDir(profile)
		prefsPath := filepath.Join(userDataDir, "Default", "Preferences")
		if err := os.MkdirAll(filepath.Dir(prefsPath), 0o755); err != nil {
			t.Fatal(err)
		}
		initialPrefs := `{"profile":{"name":"US-Persona"},"webrtc":{"multiple_routes_enabled":false,"keep_me":"yes"}}`
		if err := os.WriteFile(prefsPath, []byte(initialPrefs), 0o644); err != nil {
			t.Fatal(err)
		}

		input := newBrowserStartInput(profile.ProfileId, nil, nil, false, false, true, "", "")
		if _, err := app.prepareBrowserLaunchContext(input, profile, nil, nil); err != nil {
			t.Fatalf("prepareBrowserLaunchContext() error = %v", err)
		}

		prefs := readTestPreferencesMap(t, prefsPath)
		profileMap, _ := prefs["profile"].(map[string]interface{})
		if profileMap["name"] != "US-Persona" {
			t.Fatalf("sibling profile.name lost: %#v", prefs["profile"])
		}
		webrtcMap, _ := prefs["webrtc"].(map[string]interface{})
		if webrtcMap["ip_handling_policy"] != "disable_non_proxied_udp" {
			t.Fatalf("webrtc.ip_handling_policy = %#v, want disable_non_proxied_udp", webrtcMap["ip_handling_policy"])
		}
		if webrtcMap["multiple_routes_enabled"] != false || webrtcMap["keep_me"] != "yes" {
			t.Fatalf("sibling webrtc keys lost: %#v", webrtcMap)
		}

		// Subsequent launch overriding via --force-webrtc-ip-handling-policy updates policy in-place.
		inputOverride := newBrowserStartInput(profile.ProfileId, []string{"--force-webrtc-ip-handling-policy=default_public_interface_only"}, nil, false, false, true, "", "")
		if _, err := app.prepareBrowserLaunchContext(inputOverride, profile, nil, nil); err != nil {
			t.Fatalf("prepareBrowserLaunchContext(override) error = %v", err)
		}
		prefsOverride := readTestPreferencesMap(t, prefsPath)
		webrtcOverride, _ := prefsOverride["webrtc"].(map[string]interface{})
		if webrtcOverride["ip_handling_policy"] != "default_public_interface_only" {
			t.Fatalf("overridden ip_handling_policy = %#v, want default_public_interface_only", webrtcOverride["ip_handling_policy"])
		}
		if webrtcOverride["keep_me"] != "yes" {
			t.Fatalf("sibling webrtc key lost on override: %#v", webrtcOverride)
		}
	})

	t.Run("cleans up stale webrtc ip_handling_policy when cleared via direct or empty args", func(t *testing.T) {
		root := t.TempDir()
		coreDir := v114CreateFakeCoreDir(t, filepath.Join(root, "chrome", "aliasmode-160"), "chrome.exe", "160.0.0.0")
		app := v114NewTestApp(t, root, []config.BrowserCore{
			{CoreId: "c-am", CoreName: "Aliasmode", CorePath: coreDir, EngineType: browser.CoreEngineAliasmodeChromium, IsDefault: true},
		}, nil)

		profile := &browser.Profile{
			ProfileId:       "p-r1-cleanup",
			ProfileName:     "R1 Cleanup",
			UserDataDir:     "p-r1-cleanup",
			CoreId:          "c-am",
			ProxyId:         "__direct__",
			ProxyConfig:     "direct://",
			FingerprintArgs: []string{"--fingerprint=100", "--disable-non-proxied-udp", "--fingerprint-webrtc-udp=direct"},
		}
		userDataDir := app.browserMgr.ResolveUserDataDir(profile)
		prefsPath := filepath.Join(userDataDir, "Default", "Preferences")
		if err := os.MkdirAll(filepath.Dir(prefsPath), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(prefsPath, []byte(`{"profile":{"name":"Keep"},"webrtc":{"ip_handling_policy":"disable_non_proxied_udp","extra":1}}`), 0o644); err != nil {
			t.Fatal(err)
		}

		// Case 1: cleared by --fingerprint-webrtc-udp=direct during launch context prep, sibling key preserved.
		if _, err := app.prepareBrowserLaunchContext(newBrowserStartInput(profile.ProfileId, nil, nil, false, false, true, "", ""), profile, nil, nil); err != nil {
			t.Fatalf("prepareBrowserLaunchContext(direct) error = %v", err)
		}
		prefs1 := readTestPreferencesMap(t, prefsPath)
		webrtc1, _ := prefs1["webrtc"].(map[string]interface{})
		if _, hasPolicy := webrtc1["ip_handling_policy"]; hasPolicy {
			t.Fatalf("stale ip_handling_policy should be removed, got %#v", webrtc1)
		}
		if webrtc1["extra"] != float64(1) {
			t.Fatalf("sibling webrtc.extra lost: %#v", webrtc1)
		}

		// Case 2: empty args cleans up ip_handling_policy and deletes empty webrtc object.
		if err := os.WriteFile(prefsPath, []byte(`{"profile":{"name":"Keep"},"webrtc":{"ip_handling_policy":"disable_non_proxied_udp"}}`), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := writeBrowserLanguagePreferences(userDataDir, nil); err != nil {
			t.Fatalf("writeBrowserLanguagePreferences(nil) error = %v", err)
		}
		prefs2 := readTestPreferencesMap(t, prefsPath)
		if _, hasWebRTC := prefs2["webrtc"]; hasWebRTC {
			t.Fatalf("empty webrtc object should be deleted after cleanup: %#v", prefs2)
		}
		if profileMap, _ := prefs2["profile"].(map[string]interface{}); profileMap["name"] != "Keep" {
			t.Fatalf("profile key lost after empty-args cleanup: %#v", prefs2)
		}
	})

	t.Run("never creates Default/Preferences on empty args", func(t *testing.T) {
		root := t.TempDir()
		coreDir := v114CreateFakeCoreDir(t, filepath.Join(root, "chrome", "aliasmode-160"), "chrome.exe", "160.0.0.0")
		app := v114NewTestApp(t, root, []config.BrowserCore{
			{CoreId: "c-am", CoreName: "Aliasmode", CorePath: coreDir, EngineType: browser.CoreEngineAliasmodeChromium, IsDefault: true},
		}, nil)

		profile := &browser.Profile{
			ProfileId:   "p-r1-empty",
			ProfileName: "R1 Empty",
			UserDataDir: "p-r1-empty",
			CoreId:      "c-am",
			ProxyId:     "__direct__",
			ProxyConfig: "direct://",
		}
		if _, err := app.prepareBrowserLaunchContext(newBrowserStartInput(profile.ProfileId, nil, nil, false, false, true, "", ""), profile, nil, nil); err != nil {
			t.Fatalf("prepareBrowserLaunchContext(empty) error = %v", err)
		}
		prefsPath := filepath.Join(app.browserMgr.ResolveUserDataDir(profile), "Default", "Preferences")
		if _, err := os.Stat(prefsPath); !os.IsNotExist(err) {
			t.Fatalf("Default/Preferences should not be created for empty args, stat err = %v", err)
		}
	})
}

// TestV114AcceptanceR2NoDefaultNoiseAndStripClientRects144Plus verifies R2:
// default profile creation does not inject --fingerprinting-canvas-image-data-noise,
// 144+ launch plans strip --fingerprinting-client-rects-noise and --fingerprint-client-rects-noise
// with Status="removed", while explicit canvas noise still works when requested.
func TestV114AcceptanceR2NoDefaultNoiseAndStripClientRects144Plus(t *testing.T) {
	v114StubNoOrphanProcesses(t)

	root := t.TempDir()
	core148Dir := v114CreateFakeCoreDir(t, filepath.Join(root, "chrome", "chromium-148"), "chrome.exe", "148.0.7778.215")
	app := v114NewTestApp(t, root, []config.BrowserCore{
		{CoreId: "c-148", CoreName: "FP 148", CorePath: core148Dir, EngineType: browser.CoreEngineFingerprintChromium, IsDefault: true},
	}, nil)

	// 1. Default profile creation omits --fingerprinting-canvas-image-data-noise.
	created, err := app.BrowserProfileCreate(BrowserProfileInput{
		ProfileName: "R2 Default Profile",
		CoreId:      "c-148",
		ProxyId:     "__direct__",
	})
	if err != nil {
		t.Fatalf("BrowserProfileCreate() error = %v", err)
	}
	assertArgsDoNotContainKey(t, created.FingerprintArgs, "--fingerprinting-canvas-image-data-noise")
	assertArgsDoNotContainKey(t, created.FingerprintArgs, "--fingerprinting-client-rects-noise")
	assertArgsContain(t, created.FingerprintArgs, "--disable-non-proxied-udp")

	defaultReport := app.BrowserProfileFingerprintMatrix(created.ProfileId, created.CoreId, created.FingerprintArgs)
	assertArgsDoNotContainKey(t, defaultReport.LaunchArgs, "--fingerprinting-canvas-image-data-noise")
	assertArgsDoNotContainKey(t, defaultReport.LaunchArgs, "--fingerprinting-client-rects-noise")

	// 2. 144+ profile with legacy ClientRects noise flags strips both variants with Status="removed".
	legacyProfile := &browser.Profile{
		ProfileId:   "p-r2-legacy",
		ProfileName: "R2 Legacy 148",
		UserDataDir: "p-r2-legacy",
		CoreId:      "c-148",
		ProxyId:     "__direct__",
		ProxyConfig: "direct://",
		FingerprintArgs: []string{
			"--fingerprint=777",
			"--fingerprinting-client-rects-noise",
		},
	}
	ctxLegacy, err := app.prepareBrowserLaunchContext(newBrowserStartInput(legacyProfile.ProfileId, nil, nil, false, false, true, "", ""), legacyProfile, nil, nil)
	if err != nil {
		t.Fatalf("prepareBrowserLaunchContext(legacy client-rects) error = %v", err)
	}
	assertArgsDoNotContainKey(t, ctxLegacy.fingerprintLaunchArgs, "--fingerprinting-client-rects-noise")
	assertArgsDoNotContainKey(t, ctxLegacy.fingerprintLaunchArgs, "--fingerprint-client-rects-noise")

	for _, flag := range []string{"--fingerprinting-client-rects-noise", "--fingerprint-client-rects-noise=1"} {
		report := app.BrowserProfileFingerprintMatrix(legacyProfile.ProfileId, "c-148", []string{
			"--fingerprint=777",
			flag,
		})
		assertArgsDoNotContainKey(t, report.LaunchArgs, "--fingerprinting-client-rects-noise")
		assertArgsDoNotContainKey(t, report.LaunchArgs, "--fingerprint-client-rects-noise")
		assertRowsContainStatus(t, report.Rows, "ClientRects", "removed")
	}

	// 3. Explicit --fingerprinting-canvas-image-data-noise still passes through when requested.
	explicitReport := app.BrowserProfileFingerprintMatrix(legacyProfile.ProfileId, "c-148", []string{
		"--fingerprint=777",
		"--fingerprinting-canvas-image-data-noise",
	})
	assertArgsContain(t, explicitReport.LaunchArgs, "--fingerprinting-canvas-image-data-noise")
	assertRowsContainStatus(t, explicitReport.Rows, "Canvas ImageData", "kept")
}

// TestV114AcceptanceR3AliasmodeChainLoopbackPorts verifies R3:
// integrated prepareBrowserStartPlan with Aliasmode core + chain:// entry hop 127.0.0.1:10808
// injects --aliasmode-closed-loopback-ports=<bridgePort>,10808, respects temporary proxy override
// priority, deduplicates ports, and keeps bridge port if chain hop resolution fails.
func TestV114AcceptanceR3AliasmodeChainLoopbackPorts(t *testing.T) {
	// Direct driver contract for deterministic 17890 + 10808, deduplication, and failed chain fallback.
	driver := resolveBrowserKernelDriver(browser.CoreEngineAliasmodeChromium)
	gotPorts := driver.ExtraRuntimeArgs(browserKernelDriverRuntimeContext{
		EffectiveProxy:      "socks5://127.0.0.1:17890",
		ResolvedProxyConfig: "chain://hop-entry,hop-dup,hop-exit",
		Proxies: []BrowserProxy{
			{ProxyId: "hop-entry", ProxyConfig: "socks5://127.0.0.1:10808"},
			{ProxyId: "hop-dup", ProxyConfig: "http://localhost:17890"},
			{ProxyId: "hop-exit", ProxyConfig: "socks5://user:pass@203.0.113.10:1080"},
		},
	})
	assertArgsContain(t, gotPorts, "--aliasmode-closed-loopback-ports=17890,10808")

	gotMissingChain := driver.ExtraRuntimeArgs(browserKernelDriverRuntimeContext{
		EffectiveProxy:      "socks5://127.0.0.1:17890",
		ResolvedProxyConfig: "chain://hop-missing,hop-exit",
		Proxies:             nil,
	})
	assertArgsContain(t, gotMissingChain, "--aliasmode-closed-loopback-ports=17890")

	// Integrated prepareBrowserStartPlan with real Mihomo bridge (bin/mihomo.exe).
	mihomoPath, err := filepath.Abs(filepath.Join("..", "bin", "mihomo.exe"))
	if err != nil {
		t.Fatalf("resolve mihomo binary: %v", err)
	}
	if _, statErr := os.Stat(mihomoPath); statErr != nil {
		t.Skipf("bin/mihomo.exe not present (%s): %v", mihomoPath, statErr)
	}
	v114StubNoOrphanProcesses(t)

	root := t.TempDir()
	coreDir := v114CreateFakeCoreDir(t, filepath.Join(root, "chrome", "aliasmode-chromium-160"), "chrome.exe", "160.0.0.0")
	proxies := []BrowserProxy{
		{ProxyId: "hop-entry", ProxyName: "Local Entry", ProxyConfig: "socks5://127.0.0.1:10808"},
		{ProxyId: "hop-exit", ProxyName: "Remote Exit", ProxyConfig: "socks5://user:pass@203.0.113.10:1080"},
		{ProxyId: "px-chain", ProxyName: "Two-Hop Chain", ProxyConfig: "chain://hop-entry,hop-exit"},
		{ProxyId: "px-remote", ProxyName: "Remote Direct", ProxyConfig: "socks5://user:pass@10.0.0.2:1080"},
	}
	app := v114NewTestApp(t, root, []config.BrowserCore{
		{CoreId: "c-am", CoreName: "Aliasmode 160", CorePath: coreDir, EngineType: browser.CoreEngineAliasmodeChromium, IsDefault: true},
	}, proxies)
	app.config.Browser.MihomoBinaryPath = mihomoPath
	app.mihomoMgr = proxy.NewMihomoManager(app.config, root)
	t.Cleanup(app.mihomoMgr.StopAll)

	extractBridgePort := func(effectiveProxy string) string {
		t.Helper()
		parsed, parseErr := url.Parse(effectiveProxy)
		if parseErr != nil || parsed.Port() == "" {
			t.Fatalf("unexpected effectiveProxy %q (err=%v)", effectiveProxy, parseErr)
		}
		return parsed.Port()
	}

	// 1. Profile bound to chain:// with 127.0.0.1:10808 entry hop -> <bridgePort>,10808
	chainProfile := &browser.Profile{
		ProfileId:       "p-r3-chain",
		ProfileName:     "R3 Chain",
		UserDataDir:     "p-r3-chain",
		CoreId:          "c-am",
		ProxyMode:       browser.ProxyModeFixed,
		ProxyId:         "px-chain",
		ProxyConfig:     "chain://hop-entry,hop-exit",
		FingerprintArgs: []string{"--fingerprint=424242", "--lang=en-US"},
	}
	planChain, err := app.prepareBrowserStartPlan(newBrowserStartInput(chainProfile.ProfileId, nil, nil, false, false, false, "", ""), chainProfile)
	if err != nil {
		t.Fatalf("prepareBrowserStartPlan(chain) error = %v", err)
	}
	defer planChain.releaseBridgeIfNeeded(app)

	if !strings.HasPrefix(planChain.effectiveProxy, "socks5://127.0.0.1:") {
		t.Fatalf("effectiveProxy = %q, want socks5://127.0.0.1:<port>", planChain.effectiveProxy)
	}
	bridgePort := extractBridgePort(planChain.effectiveProxy)
	assertArgsContain(t, planChain.args, fmt.Sprintf("--aliasmode-closed-loopback-ports=%s,10808", bridgePort))

	// 2. TemporaryProxyConfig override shadows profile's chain:// (must NOT include 10808).
	planTempCfg, err := app.prepareBrowserStartPlan(newBrowserStartInput(chainProfile.ProfileId, nil, nil, false, false, false, "", "socks5://user:pass@10.0.0.2:1080"), chainProfile)
	if err != nil {
		t.Fatalf("prepareBrowserStartPlan(temp config) error = %v", err)
	}
	defer planTempCfg.releaseBridgeIfNeeded(app)

	tempBridgePort := extractBridgePort(planTempCfg.effectiveProxy)
	assertArgsContain(t, planTempCfg.args, fmt.Sprintf("--aliasmode-closed-loopback-ports=%s", tempBridgePort))

	// 3. TemporaryProxyID=__direct__ overrides profile's chain:// (no loopback blocking flag).
	planDirect, err := app.prepareBrowserStartPlan(newBrowserStartInput(chainProfile.ProfileId, nil, nil, false, false, false, "__direct__", ""), chainProfile)
	if err != nil {
		t.Fatalf("prepareBrowserStartPlan(__direct__) error = %v", err)
	}
	defer planDirect.releaseBridgeIfNeeded(app)
	if planDirect.effectiveProxy != "direct://" {
		t.Fatalf("effectiveProxy = %q, want direct://", planDirect.effectiveProxy)
	}
	assertArgsDoNotContainKey(t, planDirect.args, "--aliasmode-closed-loopback-ports")

	// 4. TemporaryProxyID=px-chain overrides remote profile proxy -> <bridgePort>,10808.
	remoteProfile := &browser.Profile{
		ProfileId:       "p-r3-remote",
		ProfileName:     "R3 Remote",
		UserDataDir:     "p-r3-remote",
		CoreId:          "c-am",
		ProxyMode:       browser.ProxyModeFixed,
		ProxyId:         "px-remote",
		ProxyConfig:     "socks5://user:pass@10.0.0.2:1080",
		FingerprintArgs: []string{"--fingerprint=424242", "--lang=en-US"},
	}
	planTempChain, err := app.prepareBrowserStartPlan(newBrowserStartInput(remoteProfile.ProfileId, nil, nil, false, false, false, "px-chain", ""), remoteProfile)
	if err != nil {
		t.Fatalf("prepareBrowserStartPlan(temp chain) error = %v", err)
	}
	defer planTempChain.releaseBridgeIfNeeded(app)
	tempChainBridgePort := extractBridgePort(planTempChain.effectiveProxy)
	assertArgsContain(t, planTempChain.args, fmt.Sprintf("--aliasmode-closed-loopback-ports=%s,10808", tempChainBridgePort))
}

// TestV114AcceptanceR4AliasmodePromotionAndCoreScanPreference verifies R4:
// Aliasmode display name promotion, capability registry alignment, and multi-core scan
// preferring aliasmode-chromium over chromium-148 when initializing default core.
func TestV114AcceptanceR4AliasmodePromotionAndCoreScanPreference(t *testing.T) {
	if got := browser.CoreEngineDisplayName(browser.CoreEngineAliasmodeChromium); got != "Aliasmode Chromium" {
		t.Fatalf("CoreEngineDisplayName(aliasmode) = %q, want %q", got, "Aliasmode Chromium")
	}

	root := t.TempDir()
	fpDir := v114CreateFakeCoreDir(t, filepath.Join(root, "chrome", "chromium-148"), "chrome.exe", "148.0.7778.215")
	amDir := v114CreateFakeCoreDir(t, filepath.Join(root, "chrome", "aliasmode-chromium-160"), "chrome.exe", "160.0.0.0")
	_ = fpDir
	_ = amDir

	cfg := config.DefaultConfig()
	cfg.Browser.Cores = nil
	app := NewApp(root)
	app.config = cfg
	app.browserMgr = browser.NewManager(cfg, root)
	dao := &browserCoreDAOStub{}
	app.browserMgr.CoreDAO = dao

	cores := app.BrowserCoreScan()
	if len(cores) != 2 {
		t.Fatalf("BrowserCoreScan() count = %d, want 2 (%+v)", len(cores), cores)
	}
	defaultCore, ok := app.browserMgr.GetDefaultCore()
	if !ok {
		t.Fatal("expected a default core after BrowserCoreScan()")
	}
	if defaultCore.CoreId != "core-aliasmode-chromium-160" {
		t.Fatalf("default core = %q, want core-aliasmode-chromium-160 (cores=%+v)", defaultCore.CoreId, cores)
	}

	aliasTable := app.BrowserProfileFingerprintCapabilityTable("", defaultCore.CoreId)
	if aliasTable.EngineLabel != "Aliasmode Chromium" {
		t.Fatalf("aliasTable.EngineLabel = %q, want Aliasmode Chromium", aliasTable.EngineLabel)
	}
	for _, note := range aliasTable.Notes {
		if strings.Contains(note, "实验性") {
			t.Fatalf("aliasTable.Notes unexpectedly contains 实验性: %q", note)
		}
	}

	fpTable := app.BrowserProfileFingerprintCapabilityTable("", "core-chromium-148")
	if fpTable.CurrentVersionKey != "v144" || fpTable.CurrentMajor != 148 {
		t.Fatalf("fpTable version = (%q, %d), want (v144, 148)", fpTable.CurrentVersionKey, fpTable.CurrentMajor)
	}
	checkedClientRects := 0
	for _, group := range fpTable.Groups {
		for _, item := range group.Items {
			if item.Arg == "--fingerprinting-client-rects-noise" || item.Arg == "--fingerprint-client-rects-noise" {
				checkedClientRects++
				if item.Support["v144"] != fingerprintSupportUnsupportedMeasured || item.Support["v150"] != fingerprintSupportUnsupportedMeasured {
					t.Fatalf("capability %s support on v144/v150 = %v, want unsupported_measured", item.Arg, item.Support)
				}
			}
		}
	}
	if checkedClientRects != 2 {
		t.Fatalf("expected 2 client-rects items in capability table, got %d", checkedClientRects)
	}
}

// TestV114AcceptanceR5SystemBrowserDiscoveryAndImportIdempotency verifies R5:
// BrowserCoreDiscoverSystem & BrowserCoreImportSystem end-to-end idempotency,
// non-nil slices, deduplication against pre-registered .exe or dir paths,
// vanilla-chromium registration, and preservation of existing default core.
func TestV114AcceptanceR5SystemBrowserDiscoveryAndImportIdempotency(t *testing.T) {
	root := t.TempDir()
	chromeDir := filepath.Join(root, "ProgramFiles", "Google", "Chrome", "Application")
	edgeDir := filepath.Join(root, "ProgramFiles", "Microsoft", "Edge", "Application")
	chromeExe := filepath.Join(chromeDir, "chrome.exe")
	edgeExe := filepath.Join(edgeDir, "msedge.exe")
	v114CreateFakeCoreDir(t, chromeDir, "chrome.exe", "159.0.0.0")
	v114CreateFakeCoreDir(t, edgeDir, "msedge.exe", "159.0.0.0")

	origDiscover := discoverSystemBrowsers
	t.Cleanup(func() { discoverSystemBrowsers = origDiscover })

	// 1. Empty discovery returns non-nil slices that serialize as JSON [].
	discoverSystemBrowsers = func() []BrowserCoreSystemCandidate { return nil }
	app := v114NewTestApp(t, root, nil, nil)
	app.browserMgr.CoreDAO = &browserCoreDAOStub{}

	emptyDiscovered := app.BrowserCoreDiscoverSystem()
	if emptyDiscovered == nil || len(emptyDiscovered) != 0 {
		t.Fatalf("BrowserCoreDiscoverSystem() = %#v, want non-nil empty slice", emptyDiscovered)
	}
	emptyRes, err := app.BrowserCoreImportSystem()
	if err != nil {
		t.Fatalf("BrowserCoreImportSystem(empty) error = %v", err)
	}
	if emptyRes.Candidates == nil || emptyRes.ImportedCores == nil {
		t.Fatalf("expected non-nil empty slices in import result: %+v", emptyRes)
	}
	rawJSON, err := json.Marshal(emptyRes)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(rawJSON), ":null") {
		t.Fatalf("import result JSON must not contain null arrays: %s", rawJSON)
	}

	// 2. Pre-existing default core + pre-registered direct .exe Chrome path:
	//    Edge should be imported as vanilla-chromium, Chrome skipped, default preserved.
	if err := app.browserMgr.SaveCore(browser.CoreInput{
		CoreId:     "c-alias-default",
		CoreName:   "Aliasmode 160",
		CorePath:   "chrome/aliasmode-160",
		EngineType: browser.CoreEngineAliasmodeChromium,
		IsDefault:  true,
	}); err != nil {
		t.Fatal(err)
	}
	if err := app.browserMgr.SaveCore(browser.CoreInput{
		CoreId:     "c-manual-chrome-exe",
		CoreName:   "Manual Chrome Exe",
		CorePath:   chromeExe,
		EngineType: browser.CoreEngineVanillaChromium,
	}); err != nil {
		t.Fatal(err)
	}

	discoverSystemBrowsers = func() []BrowserCoreSystemCandidate {
		return []BrowserCoreSystemCandidate{
			{
				Kind:           "chrome",
				CoreName:       "系统 Google Chrome",
				CorePath:       chromeDir,
				ExecutablePath: chromeExe,
				EngineType:     browser.CoreEngineVanillaChromium,
			},
			{
				Kind:           "edge",
				CoreName:       "系统 Microsoft Edge",
				CorePath:       edgeDir,
				ExecutablePath: edgeExe,
				EngineType:     browser.CoreEngineVanillaChromium,
			},
		}
	}

	discovered := app.BrowserCoreDiscoverSystem()
	if len(discovered) != 2 {
		t.Fatalf("BrowserCoreDiscoverSystem() len = %d, want 2", len(discovered))
	}
	if !discovered[0].AlreadyRegistered || discovered[1].AlreadyRegistered {
		t.Fatalf("unexpected AlreadyRegistered flags: %+v", discovered)
	}

	firstImport, err := app.BrowserCoreImportSystem()
	if err != nil {
		t.Fatalf("first BrowserCoreImportSystem() error = %v", err)
	}
	if firstImport.DiscoveredCount != 2 || len(firstImport.ImportedCores) != 1 || firstImport.SkippedCount != 1 {
		t.Fatalf("unexpected first import summary: %+v", firstImport)
	}
	importedEdge := firstImport.ImportedCores[0]
	if importedEdge.EngineType != browser.CoreEngineVanillaChromium || importedEdge.CorePath != edgeDir || importedEdge.IsDefault {
		t.Fatalf("unexpected imported edge core: %+v", importedEdge)
	}

	defaultCore, ok := app.browserMgr.GetDefaultCore()
	if !ok || defaultCore.CoreId != "c-alias-default" {
		t.Fatalf("existing default core changed unexpectedly: %+v (ok=%v)", defaultCore, ok)
	}

	// 3. Repeat discover & import: fully idempotent, zero duplicates.
	discoveredAfter := app.BrowserCoreDiscoverSystem()
	for _, c := range discoveredAfter {
		if !c.AlreadyRegistered {
			t.Fatalf("candidate should be AlreadyRegistered after import: %+v", c)
		}
	}
	secondImport, err := app.BrowserCoreImportSystem()
	if err != nil {
		t.Fatalf("second BrowserCoreImportSystem() error = %v", err)
	}
	if secondImport.DiscoveredCount != 2 || len(secondImport.ImportedCores) != 0 || secondImport.SkippedCount != 2 {
		t.Fatalf("second import must be idempotent: %+v", secondImport)
	}
}
