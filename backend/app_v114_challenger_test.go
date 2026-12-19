package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/proxy"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
)

// TestV114ChallengerR1PreferencesBoundary probes R1 edge cases:
// empty Default/Preferences, JSON null, non-object nested webrtc/webkit/intl,
// sibling keys, mixed --fingerprint-webrtc-udp=proxy + --disable-non-proxied-udp,
// case variations, and stale cleanup.
func TestV114ChallengerR1PreferencesBoundary(t *testing.T) {
	t.Run("empty file and whitespace file", func(t *testing.T) {
		for _, content := range []string{"", "   \r\n\t  "} {
			userDataDir := t.TempDir()
			prefsPath := filepath.Join(userDataDir, "Default", "Preferences")
			if err := os.MkdirAll(filepath.Dir(prefsPath), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(prefsPath, []byte(content), 0o644); err != nil {
				t.Fatal(err)
			}
			// Empty args on empty file should not fail.
			if err := writeBrowserLanguagePreferences(userDataDir, nil); err != nil {
				t.Fatalf("empty args on empty file failed: %v", err)
			}
			// Setting WebRTC policy on empty file should succeed.
			if err := writeBrowserLanguagePreferences(userDataDir, []string{"--disable-non-proxied-udp"}); err != nil {
				t.Fatalf("webrtc args on empty file failed: %v", err)
			}
			prefs := readTestPreferencesMap(t, prefsPath)
			webrtcMap, _ := prefs["webrtc"].(map[string]interface{})
			if webrtcMap["ip_handling_policy"] != "disable_non_proxied_udp" {
				t.Fatalf("got %#v, want disable_non_proxied_udp", webrtcMap)
			}
		}
	})

	t.Run("json null Preferences", func(t *testing.T) {
		userDataDir := t.TempDir()
		prefsPath := filepath.Join(userDataDir, "Default", "Preferences")
		if err := os.MkdirAll(filepath.Dir(prefsPath), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(prefsPath, []byte("null"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := writeBrowserLanguagePreferences(userDataDir, nil); err != nil {
			t.Fatalf("empty args on null Preferences failed: %v", err)
		}
		if err := writeBrowserLanguagePreferences(userDataDir, []string{"--disable-non-proxied-udp"}); err != nil {
			t.Fatalf("webrtc args on null Preferences failed: %v", err)
		}
		prefs := readTestPreferencesMap(t, prefsPath)
		webrtcMap, _ := prefs["webrtc"].(map[string]interface{})
		if webrtcMap["ip_handling_policy"] != "disable_non_proxied_udp" {
			t.Fatalf("got %#v, want disable_non_proxied_udp", webrtcMap)
		}
	})

	t.Run("non-object nested webrtc and webkit", func(t *testing.T) {
		for _, payload := range []string{
			`{"profile":{"name":"keep"},"webrtc":"corrupted"}`,
			`{"profile":{"name":"keep"},"webrtc":123}`,
			`{"profile":{"name":"keep"},"webrtc":["a"]}`,
			`{"profile":{"name":"keep"},"webrtc":null,"webkit":"bad","intl":42,"spellcheck":true}`,
		} {
			userDataDir := t.TempDir()
			prefsPath := filepath.Join(userDataDir, "Default", "Preferences")
			if err := os.MkdirAll(filepath.Dir(prefsPath), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(prefsPath, []byte(payload), 0o644); err != nil {
				t.Fatal(err)
			}
			// No-op cleanup should not panic or fail on non-object webrtc.
			if err := writeBrowserLanguagePreferences(userDataDir, nil); err != nil {
				t.Fatalf("empty args on %s failed: %v", payload, err)
			}
			// Setting policy + lang should overwrite corrupted nested keys while preserving profile.name.
			if err := writeBrowserLanguagePreferences(userDataDir, []string{"--lang=en-US", "--disable-non-proxied-udp"}); err != nil {
				t.Fatalf("set args on %s failed: %v", payload, err)
			}
			prefs := readTestPreferencesMap(t, prefsPath)
			if p, _ := prefs["profile"].(map[string]interface{}); p["name"] != "keep" {
				t.Fatalf("profile.name lost for %s: %#v", payload, prefs)
			}
			if w, _ := prefs["webrtc"].(map[string]interface{}); w["ip_handling_policy"] != "disable_non_proxied_udp" {
				t.Fatalf("webrtc policy not written for %s: %#v", payload, prefs)
			}
		}
	})

	t.Run("mixed fingerprint-webrtc-udp=proxy and disable-non-proxied-udp plus case variations", func(t *testing.T) {
		cases := []struct {
			name string
			args []string
			want string
		}{
			{
				name: "disable-non-proxied-udp then proxy",
				args: []string{"--disable-non-proxied-udp", "--fingerprint-webrtc-udp=proxy"},
				want: "disable_non_proxied_udp",
			},
			{
				name: "proxy then disable-non-proxied-udp",
				args: []string{"--fingerprint-webrtc-udp=proxy", "--disable-non-proxied-udp"},
				want: "disable_non_proxied_udp",
			},
			{
				name: "case variations block",
				args: []string{"--Fingerprint-WebRTC-UDP=BLOCK"},
				want: "disable_non_proxied_udp",
			},
			{
				name: "case variations disable-non-proxied-udp then direct",
				args: []string{"--DISABLE-NON-PROXIED-UDP", "--Fingerprint-WebRTC-UDP=DiReCt"},
				want: "",
			},
			{
				name: "case variations force-webrtc-ip-handling-policy overrides disable",
				args: []string{"--DISABLE-NON-PROXIED-UDP", "--Force-WebRTC-IP-Handling-Policy=default_public_interface_only"},
				want: "default_public_interface_only",
			},
			{
				name: "empty force value does not clear earlier policy",
				args: []string{"--disable-non-proxied-udp", "--force-webrtc-ip-handling-policy=   "},
				want: "disable_non_proxied_udp",
			},
		}
		for _, tc := range cases {
			got := resolveBrowserWebRTCPolicyFromArgs(tc.args)
			if got != tc.want {
				t.Fatalf("%s: resolveBrowserWebRTCPolicyFromArgs(%v) = %q, want %q", tc.name, tc.args, got, tc.want)
			}
		}

		// End-to-end through aliasmodeChromiumDriver + writeBrowserLanguagePreferences.
		for _, raw := range [][]string{
			{"--fingerprint=1", "--disable-non-proxied-udp", "--fingerprint-webrtc-udp=proxy"},
			{"--fingerprint=1", "--fingerprint-webrtc-udp=proxy", "--disable-non-proxied-udp"},
		} {
			plan := aliasmodeChromiumDriver{}.BuildFingerprintPlan(browserKernelDriverLaunchInput{
				ProfileID:     "p-mix",
				RawArgs:       raw,
				ChromeVersion: "160.0.0.0",
				HostPlatform:  "windows",
			})
			combined := combineFingerprintExpectedArgs(raw, plan.launchArgs)
			userDataDir := t.TempDir()
			if err := writeBrowserLanguagePreferences(userDataDir, combined); err != nil {
				t.Fatalf("writeBrowserLanguagePreferences(%v) failed: %v", raw, err)
			}
			prefs := readTestPreferencesMap(t, filepath.Join(userDataDir, "Default", "Preferences"))
			w, _ := prefs["webrtc"].(map[string]interface{})
			if w["ip_handling_policy"] != "disable_non_proxied_udp" {
				t.Fatalf("mixed %v wrote ip_handling_policy=%#v, want disable_non_proxied_udp", raw, w["ip_handling_policy"])
			}
		}
	})

	t.Run("stale cleanup with lang and sibling keys", func(t *testing.T) {
		userDataDir := t.TempDir()
		prefsPath := filepath.Join(userDataDir, "Default", "Preferences")
		if err := os.MkdirAll(filepath.Dir(prefsPath), 0o755); err != nil {
			t.Fatal(err)
		}
		initial := `{"profile":{"name":"US"},"webrtc":{"ip_handling_policy":"disable_non_proxied_udp","multiple_routes_enabled":false}}`
		if err := os.WriteFile(prefsPath, []byte(initial), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := writeBrowserLanguagePreferences(userDataDir, []string{"--lang=en-US", "--fingerprint-webrtc-udp=allow"}); err != nil {
			t.Fatalf("writeBrowserLanguagePreferences failed: %v", err)
		}
		prefs := readTestPreferencesMap(t, prefsPath)
		w, _ := prefs["webrtc"].(map[string]interface{})
		if _, exists := w["ip_handling_policy"]; exists {
			t.Fatalf("stale ip_handling_policy should be removed: %#v", w)
		}
		if w["multiple_routes_enabled"] != false {
			t.Fatalf("sibling key lost: %#v", w)
		}
	})
}

// TestV114ChallengerR2NoiseFlagsAndDefaults probes R2 edge cases:
// duplicate/conflicting client-rects noise flags on 144/148/150/160 vs <144 vs unknown (0),
// and zero default canvas noise across backend defaults.
func TestV114ChallengerR2NoiseFlagsAndDefaults(t *testing.T) {
	conflictSets := [][]string{
		{"--fingerprint=42", "--fingerprinting-client-rects-noise", "--fingerprint-client-rects-noise=1"},
		{"--fingerprint=42", "--fingerprint-client-rects-noise=1", "--fingerprinting-client-rects-noise=0"},
		{"--fingerprint=42", "--fingerprinting-client-rects-noise=0", "--fingerprint-client-rects-noise=1"},
		{"--fingerprint=42", "--FINGERPRINTING-CLIENT-RECTS-NOISE=true", "--fingerprint-client-rects-noise=false"},
	}

	for _, ver := range []string{"144.0.0.0", "148.0.7778.215", "150.0.0.0", "160.0.0.0"} {
		for _, args := range conflictSets {
			plan := buildBrowserFingerprintLaunchPlanForHost("p1", args, ver, "windows")
			assertArgsDoNotContainKey(t, plan.launchArgs, "--fingerprinting-client-rects-noise")
			assertArgsDoNotContainKey(t, plan.launchArgs, "--fingerprint-client-rects-noise")

			amPlan := aliasmodeChromiumDriver{}.BuildFingerprintPlan(browserKernelDriverLaunchInput{
				ProfileID:     "p1",
				RawArgs:       args,
				ChromeVersion: ver,
				HostPlatform:  "windows",
			})
			assertArgsDoNotContainKey(t, amPlan.launchArgs, "--fingerprinting-client-rects-noise")
			assertArgsDoNotContainKey(t, amPlan.launchArgs, "--fingerprint-client-rects-noise")
		}
	}

	// Legacy <144 and unknown (0 / "") keep legacy behavior for fingerprint-chromium.
	for _, ver := range []string{"143.0.7499.0", "130.0.0.0", "0", ""} {
		planNew := buildBrowserFingerprintLaunchPlanForHost("p1", []string{"--fingerprint=42", "--fingerprinting-client-rects-noise"}, ver, "windows")
		assertArgsContain(t, planNew.launchArgs, "--fingerprinting-client-rects-noise")

		planOld := buildBrowserFingerprintLaunchPlanForHost("p1", []string{"--fingerprint=42", "--fingerprint-client-rects-noise=1"}, ver, "windows")
		assertArgsContain(t, planOld.launchArgs, "--fingerprint-client-rects-noise=1")
	}

	// Backend defaults must not inject --fingerprinting-canvas-image-data-noise.
	cfg := config.DefaultConfig()
	assertArgsDoNotContainKey(t, cfg.Browser.DefaultFingerprintArgs, "--fingerprinting-canvas-image-data-noise")
}

// TestV114ChallengerR3LoopbackAndProxyBoundary probes R3 edge cases:
// IPv6 [::1]:10808, localhost:10808, Clash YAML whitespace/port int/string,
// chain:// with TemporaryProxyID=__direct__, TemporaryProxyConfig overriding profile.ProxyId,
// duplicate ports across multiple hops, and zero CDP flags.
func TestV114ChallengerR3LoopbackAndProxyBoundary(t *testing.T) {
	driver := resolveBrowserKernelDriver(browser.CoreEngineAliasmodeChromium)

	t.Run("IPv6 [::1] and localhost in URI and Clash YAML", func(t *testing.T) {
		got := driver.ExtraRuntimeArgs(browserKernelDriverRuntimeContext{
			EffectiveProxy:      "socks5://[::1]:17890",
			ResolvedProxyConfig: "chain://h1,h2,h3,h4",
			Proxies: []BrowserProxy{
				{ProxyId: "h1", ProxyConfig: "socks5://[::1]:10808"},
				{ProxyId: "h2", ProxyConfig: "http://localhost:10809"},
				{ProxyId: "h3", ProxyConfig: "type: socks5\nserver: \"::1\"\nport: 10810"},
				{ProxyId: "h4", ProxyConfig: "type: socks5\nserver: 127.0.0.1\nport: 10808"}, // duplicate 10808
			},
		})
		assertArgsContain(t, got, "--aliasmode-closed-loopback-ports=17890,10808,10809,10810")
	})

	t.Run("Clash YAML with whitespace and string port", func(t *testing.T) {
		yamlStrPort := "type: socks5\nserver: \" 127.0.0.1 \"\nport: \" 10808 \""
		ep, err := proxy.ProxyEndpoint(yamlStrPort)
		if err != nil {
			t.Fatalf("proxy.ProxyEndpoint(%q) failed: %v", yamlStrPort, err)
		}
		if ep != "127.0.0.1:10808" {
			t.Fatalf("proxy.ProxyEndpoint = %q, want 127.0.0.1:10808", ep)
		}
		got := driver.ExtraRuntimeArgs(browserKernelDriverRuntimeContext{
			EffectiveProxy:      "socks5://127.0.0.1:17890",
			ResolvedProxyConfig: "chain://h1,h2",
			Proxies: []BrowserProxy{
				{ProxyId: "h1", ProxyConfig: yamlStrPort},
				{ProxyId: "h2", ProxyConfig: "socks5://user:pass@10.0.0.2:1080"},
			},
		})
		assertArgsContain(t, got, "--aliasmode-closed-loopback-ports=17890,10808")
	})

	t.Run("Clash YAML with bracketed IPv6 [::1], nested brackets, and malformed ports", func(t *testing.T) {
		yamlBracketIPv6 := "type: socks5\nserver: \"[::1]\"\nport: 10811"
		ep, err := proxy.ProxyEndpoint(yamlBracketIPv6)
		if err != nil {
			t.Fatalf("proxy.ProxyEndpoint(%q) failed: %v", yamlBracketIPv6, err)
		}
		port, ok := extractLoopbackProxyPortFromConfig(yamlBracketIPv6)
		if !ok || port != "10811" {
			t.Fatalf("extractLoopbackProxyPortFromConfig(%q) = (%q, %v) [endpoint=%q], want (10811, true)", yamlBracketIPv6, port, ok, ep)
		}

		// Nested brackets and 127.0.0.2 loopback
		yamlNested := "type: socks5\nserver: \"[[::1]]\"\nport: 10812"
		if p, ok := extractLoopbackProxyPortFromConfig(yamlNested); !ok || p != "10812" {
			t.Fatalf("nested brackets = (%q, %v), want (10812, true)", p, ok)
		}
		yaml127002 := "type: socks5\nserver: 127.0.0.2\nport: 10813"
		if p, ok := extractLoopbackProxyPortFromConfig(yaml127002); !ok || p != "10813" {
			t.Fatalf("127.0.0.2 loopback = (%q, %v), want (10813, true)", p, ok)
		}

		// Empty / whitespace / malformed / out-of-range ports must safely return error / false (no panic).
		for _, badYAML := range []string{
			"type: socks5\nserver: 127.0.0.1\nport: \"\"",
			"type: socks5\nserver: 127.0.0.1\nport: \"   \"",
			"type: socks5\nserver: 127.0.0.1\nport: \"abc\"",
			"type: socks5\nserver: 127.0.0.1\nport: \"-5\"",
			"type: socks5\nserver: 127.0.0.1\nport: \"0\"",
			"type: socks5\nserver: 127.0.0.1\nport: \"65536\"",
		} {
			if _, ok := extractLoopbackProxyPortFromConfig(badYAML); ok {
				t.Fatalf("malformed port YAML should not extract a loopback port: %q", badYAML)
			}
		}
		if _, err := proxy.ProxyEndpoint("type: socks5\nserver: 127.0.0.1\nport: \"abc\""); err == nil {
			t.Fatal("expected ProxyEndpoint error for non-numeric port")
		}
	})

	t.Run("TemporaryProxyID __direct__ and TemporaryProxyConfig override profile.ProxyId", func(t *testing.T) {
		proxies := []BrowserProxy{
			{ProxyId: "hop-local", ProxyConfig: "socks5://127.0.0.1:10808"},
			{ProxyId: "hop-remote", ProxyConfig: "socks5://user:pass@10.0.0.2:1080"},
			{ProxyId: "px-chain", ProxyConfig: "chain://hop-local,hop-remote"},
		}
		profile := &BrowserProfile{
			ProfileId:   "p-override",
			ProxyMode:   browser.ProxyModeFixed,
			ProxyId:     "px-chain",
			ProxyConfig: "chain://hop-local,hop-remote",
		}

		// TemporaryProxyID=__direct__ shadows profile.ProxyId chain://
		idDirect, cfgDirect := resolveStartPlanProxyTarget(
			newBrowserStartInput(profile.ProfileId, nil, nil, false, false, false, "__direct__", ""),
			profile,
			profileProxyBridgeRef{},
			proxies,
		)
		if idDirect != "__direct__" || cfgDirect != "direct://" {
			t.Fatalf("direct override = (%q, %q), want (__direct__, direct://)", idDirect, cfgDirect)
		}
		if args := driver.ExtraRuntimeArgs(browserKernelDriverRuntimeContext{
			EffectiveProxy:      "direct://",
			ResolvedProxyConfig: cfgDirect,
			Proxies:             proxies,
		}); len(args) != 0 {
			t.Fatalf("direct override must not inject loopback ports, got %v", args)
		}

		// TemporaryProxyConfig overrides profile.ProxyId chain:// (no stale 10808, picks up temp local 20808)
		idTemp, cfgTemp := resolveStartPlanProxyTarget(
			newBrowserStartInput(profile.ProfileId, nil, nil, false, false, false, "", "socks5://127.0.0.1:20808"),
			profile,
			profileProxyBridgeRef{},
			proxies,
		)
		if idTemp != "" || cfgTemp != "socks5://127.0.0.1:20808" {
			t.Fatalf("temp config override = (%q, %q)", idTemp, cfgTemp)
		}
		gotTempArgs := driver.ExtraRuntimeArgs(browserKernelDriverRuntimeContext{
			EffectiveProxy:      "socks5://127.0.0.1:17890",
			ResolvedProxyConfig: cfgTemp,
			Proxies:             proxies,
		})
		assertArgsContain(t, gotTempArgs, "--aliasmode-closed-loopback-ports=17890,20808")
	})

	t.Run("SanitizeManagedLaunchArgs strips all CDP flags", func(t *testing.T) {
		raw := []string{
			"--remote-debugging-port=9222",
			"--REMOTE-DEBUGGING-PORT", "9333",
			"--remote-debugging-address=0.0.0.0",
			"--remote-debugging-pipe",
			"--remote-allow-origins=*",
			"--fingerprint=123",
			"--lang=en-US",
		}
		got, removed := browser.SanitizeManagedLaunchArgsWithRemoved(raw)
		want := []string{"--fingerprint=123", "--lang=en-US"}
		if len(got) != len(want) {
			t.Fatalf("SanitizeManagedLaunchArgsWithRemoved = %#v (removed=%#v), want %#v", got, removed, want)
		}
		for i := range want {
			if got[i] != want[i] {
				t.Fatalf("got[%d] = %q, want %q", i, got[i], want[i])
			}
		}
	})
}

// TestV114ChallengerR5SystemDiscoveryBoundary probes R5 edge cases:
// Windows real-registry read-only smoke check, %VAR% expansion with spaces in Program Files,
// deduplication with trailing slash or direct .exe path, and concurrent BrowserCoreImportSystem.
func TestV114ChallengerR5SystemDiscoveryBoundary(t *testing.T) {
	t.Run("Windows real-registry read-only BrowserCoreDiscoverSystem smoke", func(t *testing.T) {
		if runtime.GOOS != "windows" {
			t.Skip("Windows only")
		}
		cfg := config.DefaultConfig()
		app := NewApp(t.TempDir())
		app.config = cfg
		app.browserMgr = browser.NewManager(cfg, app.appRoot)
		app.browserMgr.CoreDAO = &browserCoreDAOStub{}

		candidates := app.BrowserCoreDiscoverSystem()
		if candidates == nil {
			t.Fatal("BrowserCoreDiscoverSystem() must never return nil slice")
		}
		for _, c := range candidates {
			if c.EngineType != browser.CoreEngineVanillaChromium {
				t.Fatalf("unexpected EngineType: %+v", c)
			}
			if _, err := os.Stat(c.ExecutablePath); err != nil {
				t.Fatalf("discovered executable does not exist: %+v (%v)", c, err)
			}
		}
	})

	t.Run("percent env expansion with spaces in Program Files", func(t *testing.T) {
		if runtime.GOOS != "windows" {
			t.Skip("Windows only")
		}
		t.Setenv("ANT_PF_SPACE", `C:\Program Files`)
		gotQuoted := extractExecutableFromShellCommand(expandWindowsPercentEnvVars(`"%ANT_PF_SPACE%\Google\Chrome\Application\chrome.exe" -- "%1"`))
		if gotQuoted != filepath.Clean(`C:\Program Files\Google\Chrome\Application\chrome.exe`) {
			t.Fatalf("quoted expanded path = %q", gotQuoted)
		}
		gotUnquoted := extractExecutableFromShellCommand(expandWindowsPercentEnvVars(`%ANT_PF_SPACE%\Google\Chrome\Application\chrome.exe --single-argument %1`))
		if gotUnquoted != filepath.Clean(`C:\Program Files\Google\Chrome\Application\chrome.exe`) {
			t.Fatalf("unquoted expanded path = %q", gotUnquoted)
		}
	})

	t.Run("deduplication with trailing slash and direct exe path", func(t *testing.T) {
		root := t.TempDir()
		chromeDir := filepath.Join(root, "Program Files", "Google", "Chrome", "Application")
		chromeExe := filepath.Join(chromeDir, "chrome.exe")
		if err := os.MkdirAll(chromeDir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(chromeExe, []byte("stub"), 0o755); err != nil {
			t.Fatal(err)
		}

		origDiscover := discoverSystemBrowsers
		defer func() { discoverSystemBrowsers = origDiscover }()
		discoverSystemBrowsers = func() []BrowserCoreSystemCandidate {
			return []BrowserCoreSystemCandidate{
				{
					Kind:           "chrome",
					CoreName:       "系统 Google Chrome",
					CorePath:       chromeDir,
					ExecutablePath: chromeExe,
					EngineType:     browser.CoreEngineVanillaChromium,
				},
			}
		}

		for _, existingPath := range []string{
			chromeDir + string(filepath.Separator),
			strings.ReplaceAll(chromeDir, `\`, "/") + "/",
			chromeExe,
		} {
			cfg := config.DefaultConfig()
			cfg.Browser.Cores = nil
			app := NewApp(root)
			app.config = cfg
			app.browserMgr = browser.NewManager(cfg, root)
			app.browserMgr.CoreDAO = &browserCoreDAOStub{}

			if err := app.browserMgr.SaveCore(browser.CoreInput{
				CoreId:     "existing-chrome",
				CoreName:   "Existing Chrome",
				CorePath:   existingPath,
				EngineType: browser.CoreEngineVanillaChromium,
			}); err != nil {
				t.Fatal(err)
			}
			res, err := app.BrowserCoreImportSystem()
			if err != nil {
				t.Fatalf("BrowserCoreImportSystem(%q) error = %v", existingPath, err)
			}
			if len(res.ImportedCores) != 0 || res.SkippedCount != 1 {
				t.Fatalf("expected deduplication for %q, got %+v", existingPath, res)
			}
		}
	})

	t.Run("concurrent BrowserCoreImportSystem must remain idempotent", func(t *testing.T) {
		root := t.TempDir()
		chromeDir := filepath.Join(root, "Program Files", "Google", "Chrome", "Application")
		edgeDir := filepath.Join(root, "Program Files", "Microsoft", "Edge", "Application")
		chromeExe := filepath.Join(chromeDir, "chrome.exe")
		edgeExe := filepath.Join(edgeDir, "msedge.exe")
		for _, p := range []string{chromeExe, edgeExe} {
			if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(p, []byte("stub"), 0o755); err != nil {
				t.Fatal(err)
			}
		}

		origDiscover := discoverSystemBrowsers
		defer func() { discoverSystemBrowsers = origDiscover }()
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

		cfg := config.DefaultConfig()
		cfg.Browser.Cores = nil
		app := NewApp(root)
		app.config = cfg
		app.browserMgr = browser.NewManager(cfg, root)
		app.browserMgr.CoreDAO = &challengerThreadSafeCoreDAO{}

		const workers = 8
		var wg sync.WaitGroup
		start := make(chan struct{})
		errs := make(chan error, workers)
		totalImported := 0
		var countMu sync.Mutex

		for i := 0; i < workers; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				res, err := app.BrowserCoreImportSystem()
				if err != nil {
					errs <- err
					return
				}
				countMu.Lock()
				totalImported += len(res.ImportedCores)
				countMu.Unlock()
			}()
		}
		close(start)
		wg.Wait()
		close(errs)

		for err := range errs {
			t.Fatalf("concurrent BrowserCoreImportSystem error: %v", err)
		}

		cores := app.browserMgr.ListCores()
		if len(cores) != 2 {
			t.Fatalf("concurrent BrowserCoreImportSystem created %d cores (totalImported=%d), want exactly 2: %+v", len(cores), totalImported, cores)
		}
		defaultCount := 0
		for _, c := range cores {
			if c.IsDefault {
				defaultCount++
			}
		}
		if defaultCount != 1 {
			t.Fatalf("expected exactly 1 default core, got %d (%+v)", defaultCount, cores)
		}
		_ = fmt.Sprintf("verified %d cores", len(cores))
	})
}

type challengerThreadSafeCoreDAO struct {
	mu   sync.Mutex
	list []browser.Core
}

func (s *challengerThreadSafeCoreDAO) List() ([]browser.Core, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]browser.Core{}, s.list...), nil
}

func (s *challengerThreadSafeCoreDAO) Upsert(core browser.Core) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.list {
		if s.list[i].CoreId == core.CoreId {
			s.list[i] = core
			return nil
		}
	}
	s.list = append(s.list, core)
	return nil
}

func (s *challengerThreadSafeCoreDAO) Delete(coreId string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := s.list[:0]
	for _, core := range s.list {
		if core.CoreId != coreId {
			next = append(next, core)
		}
	}
	s.list = next
	return nil
}

func (s *challengerThreadSafeCoreDAO) SetDefault(coreId string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.list {
		s.list[i].IsDefault = s.list[i].CoreId == coreId
	}
	return nil
}
