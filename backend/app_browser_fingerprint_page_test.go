package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/fingerprintcheck"
	"encoding/base64"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func decodeOnlineCheckContext(t *testing.T, rawURL string) fingerprintcheck.CheckContext {
	t.Helper()
	parsed, err := url.Parse(rawURL)
	if err != nil {
		t.Fatalf("parse online url error = %v", err)
	}
	if parsed.Scheme != "https" && parsed.Scheme != "http" {
		t.Fatalf("online url scheme = %q, want http/https", parsed.Scheme)
	}
	if parsed.RawQuery != "" {
		t.Fatalf("online url must not place context in query string: %q", parsed.RawQuery)
	}
	if !strings.HasPrefix(parsed.Fragment, "ctx=") {
		t.Fatalf("online url missing #ctx= fragment: %q", rawURL)
	}
	decoded, err := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(parsed.Fragment, "ctx="))
	if err != nil {
		t.Fatalf("decode fragment error = %v", err)
	}
	var ctx fingerprintcheck.CheckContext
	if err := json.Unmarshal(decoded, &ctx); err != nil {
		t.Fatalf("unmarshal context error = %v", err)
	}
	return ctx
}

func TestResolveFingerprintCheckURLsOnlineAndOfflineModes(t *testing.T) {
	appRoot := t.TempDir()
	app := NewApp(appRoot)
	app.config = &config.Config{}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	app.browserMgr.Profiles["profile-123"] = &browser.Profile{
		ProfileId:   "profile-123",
		ProfileName: "US Demo",
		FingerprintArgs: []string{
			"--lang=ja-JP",
			"--timezone=Asia/Tokyo",
			"--fingerprint-hardware-concurrency=8",
			"--force-device-scale-factor=1.25",
		},
	}

	// Online mode produces HTTPS URL with #ctx= and writes nothing under data/fingerprint-check/.
	onlineURL := app.resolveFingerprintCheckStartURLForExpectedArgs("profile-123", app.fingerprintCheckExpectedArgsFromProfile(app.browserMgr.Profiles["profile-123"]), fingerprintCheckBookmarkURL)
	ctx := decodeOnlineCheckContext(t, onlineURL)
	if ctx.ProfileID != "profile-123" || ctx.Expected.Language != "ja-JP" || ctx.Expected.Timezone != "Asia/Tokyo" || ctx.Expected.DeviceScaleFactor != "1.25" {
		t.Fatalf("unexpected online context: %+v", ctx)
	}
	if _, err := os.Stat(filepath.Join(appRoot, "data", "fingerprint-check")); !os.IsNotExist(err) {
		t.Fatalf("expected no data/fingerprint-check directory to be created")
	}

	// Offline mode writes singlefile HTML to OS temp dir, not appRoot/data.
	offlineURL := app.resolveFingerprintCheckStartURLForExpectedArgs("profile-123", app.fingerprintCheckExpectedArgsFromProfile(app.browserMgr.Profiles["profile-123"]), fingerprintCheckOfflineSentinelURL)
	parsed, err := url.Parse(offlineURL)
	if err != nil || parsed.Scheme != "file" {
		t.Fatalf("offlineURL = %q, err = %v", offlineURL, err)
	}
	pagePath := parsed.Path
	if runtime.GOOS == "windows" && len(pagePath) >= 3 && pagePath[0] == '/' && pagePath[2] == ':' {
		pagePath = strings.TrimPrefix(pagePath, "/")
	}
	defer func() { _ = os.Remove(filepath.FromSlash(pagePath)) }()
	contentBytes, err := os.ReadFile(filepath.FromSlash(pagePath))
	if err != nil {
		t.Fatalf("read offline page error = %v", err)
	}
	if !strings.Contains(string(contentBytes), `"profileId":"profile-123"`) {
		t.Fatalf("offline HTML missing injected profileId")
	}
}

func TestFingerprintCheckContextSanitizesProxyAndExtractsHealthCountry(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = &config.Config{}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)

	healthBytes, _ := json.Marshal(ProxyIPHealthResult{
		ProxyId:   "proxy-auth",
		Ok:        true,
		Country:   "US",
		UpdatedAt: time.Now().UTC().Format(time.RFC3339),
		RawData: map[string]interface{}{
			"country_code": "us",
			"timezone":     "America/New_York",
		},
	})
	app.config.Browser.Proxies = []browser.Proxy{
		{
			ProxyId:          "proxy-auth",
			ProxyName:        "US Residential",
			ProxyConfig:      "http://ant:secret-pass@198.51.100.7:18080",
			GroupName:        "US Group",
			LastIPHealthJSON: string(healthBytes),
		},
	}
	profile := &browser.Profile{
		ProfileId:   "profile-proxy",
		ProxyId:     "proxy-auth",
		ProxyMode:   "fixed",
		ProxyConfig: "http://ant:secret-pass@198.51.100.7:18080",
	}

	ctx := app.buildFingerprintCheckContext(profile.ProfileId, nil, profile, app.config.Browser.Proxies, fingerprintCheckRuntimeProxy{})
	raw, err := json.Marshal(ctx)
	if err != nil {
		t.Fatal(err)
	}
	rawStr := string(raw)
	for _, forbidden := range []string{"secret-pass", "198.51.100.7", "18080"} {
		if strings.Contains(rawStr, forbidden) {
			t.Fatalf("context leaked sensitive proxy info %q: %s", forbidden, rawStr)
		}
	}
	if !ctx.Proxy.Configured || ctx.Proxy.Direct || ctx.Proxy.Protocol != "http" || ctx.Proxy.DisplayName != "US Residential" || ctx.Proxy.ExpectedCountry != "US" || ctx.Proxy.ExpectedTimezone != "America/New_York" {
		t.Fatalf("unexpected sanitized proxy summary: %+v", ctx.Proxy)
	}
}

func TestFingerprintCheckContextTracksRuntimeDirectAndChainAndLiveBridge(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = &config.Config{}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	proxies := []BrowserProxy{
		{ProxyId: "dyn-1", ProxyName: "Tokyo Node", ProxyConfig: "socks5://u:p@example.org:1080"},
	}

	// Chain proxy reports hop count without revealing hop IDs.
	chainCtx := app.buildFingerprintCheckContext("p-chain", nil, &BrowserProfile{
		ProfileId:   "p-chain",
		ProxyId:     "proxy-chain",
		ProxyConfig: "chain://hop-1,hop-2",
	}, proxies, fingerprintCheckRuntimeProxy{})
	if !chainCtx.Proxy.IsChain || chainCtx.Proxy.HopCount != 2 || chainCtx.Proxy.Protocol != "chain" {
		t.Fatalf("unexpected chain proxy summary: %+v", chainCtx.Proxy)
	}

	// ForceDirectProxy overrides configured proxy.
	directCtx := app.buildFingerprintCheckContext("p-direct", nil, &BrowserProfile{
		ProfileId:   "p-direct",
		ProxyId:     "dyn-1",
		ProxyConfig: "socks5://u:p@example.org:1080",
	}, proxies, fingerprintCheckRuntimeProxy{ForceDirect: true, EffectiveProxy: "direct://"})
	if !directCtx.Proxy.Direct || directCtx.Proxy.Protocol != "direct" {
		t.Fatalf("unexpected direct proxy summary: %+v", directCtx.Proxy)
	}

	// Running dynamic profile resolves active bridge node.
	app.bindProfileProxyBridge("p-dyn", newProfileProxyBridgeRef(profileProxyBridgeEngineMihomo, "k1", "dyn-1"))
	dynCtx := app.buildFingerprintCheckContext("p-dyn", nil, &BrowserProfile{
		ProfileId: "p-dyn",
		Running:   true,
		ProxyMode: "dynamic",
	}, proxies, fingerprintCheckRuntimeProxy{})
	if dynCtx.Proxy.DisplayName != "Tokyo Node" || dynCtx.Proxy.Protocol != "socks5" {
		t.Fatalf("expected live bridge proxy Tokyo Node, got %+v", dynCtx.Proxy)
	}
}

func TestFingerprintCheckContextUsesLastLaunchArgsOnlyWhenRunning(t *testing.T) {
	app := NewApp(t.TempDir())
	app.browserMgr = browser.NewManager(nil, app.appRoot)
	stopped := &browser.Profile{
		ProfileId:      "profile-stopped",
		Running:        false,
		LaunchArgs:     []string{"--timezone=Asia/Shanghai"},
		LastLaunchArgs: []string{"--timezone=Asia/Tokyo"},
	}
	app.browserMgr.Profiles[stopped.ProfileId] = stopped
	if got := buildBrowserFingerprintExpected(app.fingerprintCheckExpectedArgsFromProfile(stopped)).Timezone; got != "Asia/Shanghai" {
		t.Fatalf("stopped timezone = %q, want Asia/Shanghai", got)
	}

	running := &browser.Profile{
		ProfileId:      "profile-running",
		Running:        true,
		LaunchArgs:     []string{"--timezone=Asia/Shanghai"},
		LastLaunchArgs: []string{"--timezone=Asia/Tokyo"},
	}
	app.browserMgr.Profiles[running.ProfileId] = running
	if got := buildBrowserFingerprintExpected(app.fingerprintCheckExpectedArgsFromProfile(running)).Timezone; got != "Asia/Tokyo" {
		t.Fatalf("running timezone = %q, want Asia/Tokyo", got)
	}
}

func TestBuildBrowserFingerprintExpected(t *testing.T) {
	expected := buildBrowserFingerprintExpected([]string{
		"--fingerprint=12345",
		"--fingerprint-brand=Chrome",
		"--fingerprint-brand-version=144.0.7559.132",
		"--fingerprint-platform=windows",
		"--fingerprint-platform-version=10.0.0",
		"--lang=en-US",
		"--timezone=America/New_York",
		"--window-size=1280,720",
		"--force-device-scale-factor=1.5",
		"--fingerprint-hardware-concurrency=8",
		"--disable-non-proxied-udp",
		"--fingerprint-webrtc-udp=direct",
		"--fingerprint-gpu-host",
	})
	if expected.Seed != "12345" || expected.Brand != "Chrome" || expected.Platform != "windows" {
		t.Fatalf("unexpected identity fields: %+v", expected)
	}
	if expected.Language != "en-US" || expected.AcceptLanguage != "en-US,en" || expected.Timezone != "America/New_York" {
		t.Fatalf("unexpected locale fields: %+v", expected)
	}
	if expected.DeviceScaleFactor != "1.5" || expected.WebRTCUDPMode != "direct" || !expected.GPUHost {
		t.Fatalf("unexpected new expected fields: %+v", expected)
	}
	if expected.WebRTCPolicy != "" {
		t.Fatalf("WebRTCPolicy = %q, want empty when overridden by --fingerprint-webrtc-udp=direct", expected.WebRTCPolicy)
	}
}

func TestBuildBrowserFingerprintExpectedNoiseSwitches(t *testing.T) {
	disabled := buildBrowserFingerprintExpected([]string{
		"--fingerprinting-canvas-image-data-noise=0",
		"--fingerprint-client-rects-noise=false",
	})
	if disabled.CanvasNoise != "" || disabled.ClientRectsNoise != "" {
		t.Fatalf("expected disabled switches empty: %+v", disabled)
	}

	enabled := buildBrowserFingerprintExpected([]string{
		"--fingerprinting-canvas-image-data-noise=yes",
		"--fingerprint-client-rects-noise=on",
	})
	if enabled.CanvasNoise != "1" || enabled.ClientRectsNoise != "1" {
		t.Fatalf("expected enabled switches = 1: %+v", enabled)
	}

	latest := buildBrowserFingerprintExpected([]string{
		"--fingerprinting-canvas-image-data-noise",
		"--fingerprint-canvas-noise=0",
		"--fingerprint-client-rects-noise=0",
		"--fingerprinting-client-rects-noise",
	})
	if latest.CanvasNoise != "" || latest.ClientRectsNoise != "1" {
		t.Fatalf("unexpected latest switch precedence: %+v", latest)
	}
}

func TestFingerprintCheckCustomURLInSettingsValidation(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.browserMgr = browser.NewManager(app.config, app.appRoot)

	s := app.GetBrowserSettings()
	s.FingerprintCheckURL = "file:///evil/check.html"
	if err := app.SaveBrowserSettings(s); err == nil {
		t.Fatalf("expected SaveBrowserSettings to reject file:// check URL")
	}

	s.FingerprintCheckURL = "https://check.example.com/app/"
	if err := app.SaveBrowserSettings(s); err != nil {
		t.Fatalf("SaveBrowserSettings(https) error = %v", err)
	}
	if got := app.resolvedFingerprintCheckURL(); got != "https://check.example.com/app/" {
		t.Fatalf("resolvedFingerprintCheckURL = %q", got)
	}
}

func TestFingerprintCheckContextProxyHealthTTLAndStrictISOCode(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = &config.Config{}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)

	staleBytes, _ := json.Marshal(ProxyIPHealthResult{
		ProxyId:   "proxy-stale",
		Ok:        true,
		Country:   "US",
		UpdatedAt: time.Now().UTC().Add(-45 * time.Minute).Format(time.RFC3339),
		RawData:   map[string]interface{}{"country_code": "US", "timezone": "America/New_York"},
	})
	invalidISOBytes, _ := json.Marshal(ProxyIPHealthResult{
		ProxyId:   "proxy-non-iso",
		Ok:        true,
		Country:   "Atlantis",
		UpdatedAt: time.Now().UTC().Format(time.RFC3339),
		RawData:   map[string]interface{}{"country_code": "123", "timezone": "America/New_York"},
	})
	proxies := []BrowserProxy{
		{ProxyId: "proxy-stale", ProxyName: "Stale US", ProxyConfig: "socks5://1.2.3.4:1080", LastIPHealthJSON: string(staleBytes)},
		{ProxyId: "proxy-non-iso", ProxyName: "Bad ISO", ProxyConfig: "socks5://1.2.3.4:1080", LastIPHealthJSON: string(invalidISOBytes)},
	}

	staleCtx := app.buildFingerprintCheckContext("p-stale", nil, &BrowserProfile{ProfileId: "p-stale", ProxyId: "proxy-stale"}, proxies, fingerprintCheckRuntimeProxy{})
	if staleCtx.Proxy.ExpectedCountry != "" || staleCtx.Proxy.ExpectedTimezone != "" {
		t.Fatalf("expected stale health (>30min) to be ignored, got %+v", staleCtx.Proxy)
	}

	nonISOCtx := app.buildFingerprintCheckContext("p-bad", nil, &BrowserProfile{ProfileId: "p-bad", ProxyId: "proxy-non-iso"}, proxies, fingerprintCheckRuntimeProxy{})
	if nonISOCtx.Proxy.ExpectedCountry != "" {
		t.Fatalf("expected non-2-letter ISO country to be filtered out, got %q", nonISOCtx.Proxy.ExpectedCountry)
	}
	if nonISOCtx.Proxy.ExpectedTimezone != "America/New_York" {
		t.Fatalf("expected fresh valid timezone to be kept, got %q", nonISOCtx.Proxy.ExpectedTimezone)
	}
}

func TestFingerprintCheckContextHotOpenPrefersRunningBrowserBinary(t *testing.T) {
	appRoot := t.TempDir()
	aliasDir := filepath.Join(appRoot, "chrome", "aliasmode-160")
	fpDir := filepath.Join(appRoot, "chrome", "fp-148")
	if err := os.MkdirAll(aliasDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(fpDir, 0o755); err != nil {
		t.Fatal(err)
	}
	aliasBin := filepath.Join(aliasDir, "chrome.exe")
	fpBin := filepath.Join(fpDir, "chrome.exe")
	if err := os.WriteFile(aliasBin, []byte("alias"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(fpBin, []byte("fp"), 0o644); err != nil {
		t.Fatal(err)
	}

	cfg := config.DefaultConfig()
	cfg.Browser.Cores = []config.BrowserCore{
		{CoreId: "core-alias", CoreName: "Aliasmode 160", CorePath: aliasDir, EngineType: browser.CoreEngineAliasmodeChromium},
		{CoreId: "core-fp", CoreName: "FP 148", CorePath: fpDir, EngineType: browser.CoreEngineFingerprintChromium, IsDefault: true},
	}
	app := NewApp(appRoot)
	app.config = cfg
	app.browserMgr = browser.NewManager(cfg, app.appRoot)
	app.runningBrowserBinaries["prof-hot"] = aliasBin

	// Profile config was edited to core-fp while the live process is still running core-alias.
	profile := &BrowserProfile{
		ProfileId: "prof-hot",
		CoreId:    "core-fp",
		Running:   true,
	}
	args := []string{
		"--fingerprint=777",
		"--fingerprint-brand=Chrome",
		"--fingerprint-locale=en-US",
		"--fingerprint-timezone=America/New_York",
	}
	ctx := app.buildFingerprintCheckContext(profile.ProfileId, args, profile, nil, fingerprintCheckRuntimeProxy{})
	if ctx.EngineType != browser.CoreEngineAliasmodeChromium {
		t.Fatalf("hot-open EngineType = %q, want %q from runningBrowserBinaries", ctx.EngineType, browser.CoreEngineAliasmodeChromium)
	}
	if ctx.Expected.Brand != "" {
		t.Fatalf("aliasmode expected.Brand should be cleared, got %q", ctx.Expected.Brand)
	}
	if ctx.Expected.Language != "en-US" || ctx.Expected.Timezone != "America/New_York" {
		t.Fatalf("unexpected aliasmode expected locale/tz: %+v", ctx.Expected)
	}
}

func TestBuildBrowserFingerprintExpectedForEngineAndPrecedence(t *testing.T) {
	args := []string{
		"--fingerprint=4242",
		"--fingerprint-brand=Chrome",
		"--fingerprint-platform=windows",
		"--fingerprint-hardware-concurrency=8",
		"--lang=en-US",
		"--fingerprint-locale=",
		"--timezone=America/New_York",
		"--fingerprint-timezone=",
		"--disable-non-proxied-udp",
		"--fingerprint-webrtc-udp=direct",
		"--window-size=1280,720",
	}

	// Trailing empty --fingerprint-locale= preserves --lang=en-US, while trailing empty --fingerprint-timezone=
	// clears timezone to follow system (matching aliasmodeChromiumDriver's latestArgIndexOfAny semantics).
	aliasExp := buildBrowserFingerprintExpectedForEngine(args, browser.CoreEngineAliasmodeChromium)
	if aliasExp.Language != "en-US" || aliasExp.Timezone != "" {
		t.Fatalf("aliasmode locale/timezone precedence mismatch: %+v", aliasExp)
	}
	if aliasExp.Brand != "" || aliasExp.Platform != "" || aliasExp.HardwareConcurrency != "" {
		t.Fatalf("aliasmode should omit adryfish-only fields: %+v", aliasExp)
	}
	if aliasExp.WebRTCUDPMode != "direct" || aliasExp.WebRTCPolicy != "" {
		t.Fatalf("aliasmode udp=direct should clear webrtcPolicy: %+v", aliasExp)
	}

	// Explicit non-empty timezone stays active for Aliasmode.
	aliasWithTz := buildBrowserFingerprintExpectedForEngine([]string{
		"--timezone=Asia/Tokyo",
		"--fingerprint-timezone=America/New_York",
	}, browser.CoreEngineAliasmodeChromium)
	if aliasWithTz.Timezone != "America/New_York" {
		t.Fatalf("aliasmode explicit timezone = %q, want America/New_York", aliasWithTz.Timezone)
	}

	// writeBrowserLanguagePreferencesForEngine agrees with drivers: trailing empty --fingerprint-timezone=
	// does NOT infer variations_country from the cleared earlier timezone.
	prefsRoot := t.TempDir()
	if err := writeBrowserLanguagePreferencesForEngine(prefsRoot, []string{"--timezone=America/New_York", "--fingerprint-timezone="}, browser.CoreEngineAliasmodeChromium); err != nil {
		t.Fatalf("writeBrowserLanguagePreferencesForEngine error = %v", err)
	}
	if _, err := os.Stat(filepath.Join(prefsRoot, "Local State")); !os.IsNotExist(err) {
		t.Fatalf("expected Local State not to be written when trailing --fingerprint-timezone= clears timezone")
	}

	fpExp := buildBrowserFingerprintExpectedForEngine(args, browser.CoreEngineFingerprintChromium)
	if fpExp.Brand != "Chrome" || fpExp.Platform != "windows" || fpExp.HardwareConcurrency != "8" || fpExp.Timezone != "America/New_York" {
		t.Fatalf("fp148 should keep adryfish fields: %+v", fpExp)
	}
	if fpExp.WebRTCUDPMode != "" || fpExp.WebRTCPolicy != "disable_non_proxied_udp" {
		t.Fatalf("fp148 must ignore --fingerprint-webrtc-udp=direct and preserve disable_non_proxied_udp: %+v", fpExp)
	}

	// GroupName containing URL/credentials must be sanitized out of CheckContext.Proxy.
	app := NewApp(t.TempDir())
	app.config = &config.Config{}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	sanitizedCtx := app.buildFingerprintCheckContext("p-grp", nil, &BrowserProfile{
		ProfileId:      "p-grp",
		ProxyMode:      "dynamic",
		ProxyGroupName: "https://user:pass@sub.example.com/list",
	}, nil, fingerprintCheckRuntimeProxy{})
	if sanitizedCtx.Proxy.GroupName != "" {
		t.Fatalf("expected URL-like groupName to be sanitized, got %q", sanitizedCtx.Proxy.GroupName)
	}

	vanillaExp := buildBrowserFingerprintExpectedForEngine(args, browser.CoreEngineVanillaChromium)
	if vanillaExp.Seed != "" || vanillaExp.Timezone != "" || vanillaExp.Brand != "" || vanillaExp.WebRTCUDPMode != "" {
		t.Fatalf("vanilla should strip spoofing expected fields: %+v", vanillaExp)
	}
	if vanillaExp.Language != "en-US" || vanillaExp.WebRTCPolicy != "disable_non_proxied_udp" || vanillaExp.WindowSize != "1280,720" {
		t.Fatalf("vanilla should preserve standard expected fields: %+v", vanillaExp)
	}

	// Aliasmode: --fingerprint-webrtc-udp=block overridden by a non-disable_non_proxied_udp policy clears WebRTCUDPMode.
	aliasOverriddenBlock := buildBrowserFingerprintExpectedForEngine([]string{
		"--fingerprint-webrtc-udp=block",
		"--force-webrtc-ip-handling-policy=default_public_interface_only",
	}, browser.CoreEngineAliasmodeChromium)
	if aliasOverriddenBlock.WebRTCUDPMode != "" || aliasOverriddenBlock.WebRTCPolicy != "default_public_interface_only" {
		t.Fatalf("expected WebRTCUDPMode cleared when policy overridden, got %+v", aliasOverriddenBlock)
	}
}
