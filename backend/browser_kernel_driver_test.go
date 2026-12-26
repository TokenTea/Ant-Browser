package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestAliasmodeDriverTranslatesStableFlagsAndIgnoresAdryfishArgs(t *testing.T) {
	driver := resolveBrowserKernelDriver(browser.CoreEngineAliasmodeChromium)
	plan := driver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID:     "profile-us-1",
		ChromeVersion: "159.0.8154.34",
		HostPlatform:  "windows",
		RawArgs: []string{
			"--fingerprint=424242",
			"--fingerprint-brand=Chrome",
			"--fingerprint-platform=macos",
			"--fingerprint-hardware-concurrency=16",
			"--fingerprinting-canvas-image-data-noise=1",
			"--lang=en-US",
			"--accept-lang=en-US,en",
			"--timezone=America/New_York",
			"--disable-non-proxied-udp",
			"--disable-spoofing=font,gpu",
			"--window-size=1280,720",
			"--fingerprint-noise",
		},
	})

	assertArgsContain(t, plan.launchArgs, "--fingerprint=424242")
	assertArgsContain(t, plan.launchArgs, "--fingerprint-locale=en-US")
	assertArgsContain(t, plan.launchArgs, "--fingerprint-timezone=America/New_York")
	assertArgsContain(t, plan.launchArgs, "--force-webrtc-ip-handling-policy=disable_non_proxied_udp")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--fingerprint-webrtc-udp")
	assertArgsContain(t, plan.launchArgs, "--fingerprint-gpu-host")
	assertArgsContain(t, plan.launchArgs, "--window-size=1280,720")
	assertArgsContain(t, plan.launchArgs, "--fingerprint-noise")

	assertArgsDoNotContainKey(t, plan.launchArgs, "--lang")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--accept-lang")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--timezone")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--disable-non-proxied-udp")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--disable-spoofing")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--fingerprint-brand")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--fingerprint-platform")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--fingerprint-hardware-concurrency")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--fingerprinting-canvas-image-data-noise")

	assertRowsContainStatus(t, plan.rows, "语言", "converted")
	assertRowsContainStatus(t, plan.rows, "Accept-Language", "applied_to_prefs")
	assertRowsContainStatus(t, plan.rows, "时区", "converted")
	assertRowsContainStatus(t, plan.rows, "GPU 透传", "converted")
	assertRowsContainStatus(t, plan.rows, "平台", "unsupported_by_driver")
	assertRowsContainStatus(t, plan.rows, "--fingerprint-noise", "kept_unknown")

	joinedWarnings := strings.Join(plan.warnings, ";")
	if !strings.Contains(joinedWarnings, "不支持跨平台伪装") {
		t.Fatalf("expected cross-platform warning in %#v", plan.warnings)
	}
}

func TestAliasmodeDriverExtraRuntimeArgsLoopbackPort(t *testing.T) {
	driver := resolveBrowserKernelDriver(browser.CoreEngineAliasmodeChromium)

	cases := []struct {
		name string
		ctx  browserKernelDriverRuntimeContext
		want string
	}{
		{
			name: "injects 127.0.0.1 loopback port",
			ctx:  browserKernelDriverRuntimeContext{EffectiveProxy: "socks5://127.0.0.1:17890"},
			want: "--aliasmode-closed-loopback-ports=17890",
		},
		{
			name: "injects ipv6 loopback port",
			ctx:  browserKernelDriverRuntimeContext{EffectiveProxy: "http://[::1]:10808"},
			want: "--aliasmode-closed-loopback-ports=10808",
		},
		{
			name: "skips direct proxy",
			ctx:  browserKernelDriverRuntimeContext{EffectiveProxy: "direct://"},
			want: "",
		},
		{
			name: "skips remote proxy host",
			ctx:  browserKernelDriverRuntimeContext{EffectiveProxy: "socks5://10.0.0.2:1080"},
			want: "",
		},
		{
			name: "does not duplicate explicit user flag",
			ctx: browserKernelDriverRuntimeContext{
				EffectiveProxy:  "socks5://127.0.0.1:17890",
				ExtraLaunchArgs: []string{"--aliasmode-closed-loopback-ports=17890,9999"},
			},
			want: "",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := driver.ExtraRuntimeArgs(tc.ctx)
			if tc.want == "" {
				if len(got) != 0 {
					t.Fatalf("ExtraRuntimeArgs = %#v, want empty", got)
				}
				return
			}
			assertArgsContain(t, got, tc.want)
		})
	}
}

func TestAliasmodeDriverExtraRuntimeArgsChainAndSingleLoopbackHops(t *testing.T) {
	driver := resolveBrowserKernelDriver(browser.CoreEngineAliasmodeChromium)

	cases := []struct {
		name string
		ctx  browserKernelDriverRuntimeContext
		want string
	}{
		{
			name: "chain with 127.0.0.1 entry hop and mihomo bridge",
			ctx: browserKernelDriverRuntimeContext{
				EffectiveProxy:      "socks5://127.0.0.1:17890",
				ResolvedProxyConfig: "chain://hop-entry,hop-exit",
				Proxies: []BrowserProxy{
					{ProxyId: "hop-entry", ProxyConfig: "socks5://127.0.0.1:10808"},
					{ProxyId: "hop-exit", ProxyConfig: "socks5://user:pass@203.0.113.10:1080"},
				},
			},
			want: "--aliasmode-closed-loopback-ports=17890,10808",
		},
		{
			name: "deduplicates repeated loopback ports across bridge and hops",
			ctx: browserKernelDriverRuntimeContext{
				EffectiveProxy:      "socks5://127.0.0.1:17890",
				ResolvedProxyConfig: "chain://hop-1,hop-2,hop-3",
				Proxies: []BrowserProxy{
					{ProxyId: "hop-1", ProxyConfig: "socks5://127.0.0.1:17890"},
					{ProxyId: "hop-2", ProxyConfig: "http://localhost:10808"},
					{ProxyId: "hop-3", ProxyConfig: "socks5://127.0.0.1:10808"},
				},
			},
			want: "--aliasmode-closed-loopback-ports=17890,10808",
		},
		{
			name: "clash yaml loopback hop config",
			ctx: browserKernelDriverRuntimeContext{
				EffectiveProxy:      "socks5://127.0.0.1:17890",
				ResolvedProxyConfig: "chain://hop-yaml,hop-remote",
				Proxies: []BrowserProxy{
					{
						ProxyId:     "hop-yaml",
						ProxyConfig: "type: socks5\nserver: 127.0.0.1\nport: 20808",
					},
					{
						ProxyId:     "hop-remote",
						ProxyConfig: "type: socks5\nserver: 203.0.113.10\nport: 443",
					},
				},
			},
			want: "--aliasmode-closed-loopback-ports=17890,20808",
		},
		{
			name: "chain with remote entry hop only blocks mihomo bridge port",
			ctx: browserKernelDriverRuntimeContext{
				EffectiveProxy:      "socks5://127.0.0.1:17890",
				ResolvedProxyConfig: "chain://hop-remote-1,hop-remote-2",
				Proxies: []BrowserProxy{
					{ProxyId: "hop-remote-1", ProxyConfig: "socks5://198.51.100.1:1080"},
					{ProxyId: "hop-remote-2", ProxyConfig: "socks5://203.0.113.2:7401"},
				},
			},
			want: "--aliasmode-closed-loopback-ports=17890",
		},
		{
			name: "single non-chain loopback node bridged via mihomo",
			ctx: browserKernelDriverRuntimeContext{
				EffectiveProxy:      "socks5://127.0.0.1:17890",
				ResolvedProxyConfig: "socks5://user:pass@127.0.0.1:10808",
			},
			want: "--aliasmode-closed-loopback-ports=17890,10808",
		},
		{
			name: "broken chain gracefully keeps mihomo bridge port",
			ctx: browserKernelDriverRuntimeContext{
				EffectiveProxy:      "socks5://127.0.0.1:17890",
				ResolvedProxyConfig: "chain://missing-1,missing-2",
				Proxies:             nil,
			},
			want: "--aliasmode-closed-loopback-ports=17890",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := driver.ExtraRuntimeArgs(tc.ctx)
			assertArgsContain(t, got, tc.want)
			if len(got) != 1 {
				t.Fatalf("ExtraRuntimeArgs = %#v, want single flag", got)
			}
		})
	}
}

func TestAliasmodeDriverExtraRuntimeArgsDisplayScaleFactor(t *testing.T) {
	driver := resolveBrowserKernelDriver(browser.CoreEngineAliasmodeChromium)

	cases := []struct {
		name      string
		ctx       browserKernelDriverRuntimeContext
		wantScale string
		wantPort  string
	}{
		{
			name: "omits scale when unset or 1.0",
			ctx:  browserKernelDriverRuntimeContext{HostDisplayScale: 1.0},
		},
		{
			name: "omits scale when zero",
			ctx:  browserKernelDriverRuntimeContext{HostDisplayScale: 0},
		},
		{
			name:      "injects 1.25 scale",
			ctx:       browserKernelDriverRuntimeContext{HostDisplayScale: 1.25},
			wantScale: "--force-device-scale-factor=1.25",
		},
		{
			name:      "injects 1.5 scale",
			ctx:       browserKernelDriverRuntimeContext{HostDisplayScale: 1.5},
			wantScale: "--force-device-scale-factor=1.5",
		},
		{
			name:      "injects 2 scale",
			ctx:       browserKernelDriverRuntimeContext{HostDisplayScale: 2.0},
			wantScale: "--force-device-scale-factor=2",
		},
		{
			name: "explicit --force-device-scale-factor in ExtraLaunchArgs suppresses injection",
			ctx: browserKernelDriverRuntimeContext{
				HostDisplayScale: 1.5,
				ExtraLaunchArgs:  []string{"--force-device-scale-factor=1"},
			},
		},
		{
			name: "explicit --force-device-scale-factor in FingerprintLaunchArgs suppresses injection",
			ctx: browserKernelDriverRuntimeContext{
				HostDisplayScale:      1.5,
				FingerprintLaunchArgs: []string{"--force-device-scale-factor=1"},
			},
		},
		{
			name: "explicit --force-device-scale-factor in ProfileLaunchArgs suppresses injection",
			ctx: browserKernelDriverRuntimeContext{
				HostDisplayScale:  1.5,
				ProfileLaunchArgs: []string{"--force-device-scale-factor=1"},
			},
		},
		{
			name: "explicit loopback ports flag does NOT suppress scale injection",
			ctx: browserKernelDriverRuntimeContext{
				EffectiveProxy:   "socks5://127.0.0.1:17890",
				ExtraLaunchArgs:  []string{"--aliasmode-closed-loopback-ports=17890"},
				HostDisplayScale: 1.5,
			},
			wantScale: "--force-device-scale-factor=1.5",
		},
		{
			name: "injects both loopback ports and display scale",
			ctx: browserKernelDriverRuntimeContext{
				EffectiveProxy:   "socks5://127.0.0.1:17890",
				HostDisplayScale: 1.5,
			},
			wantPort:  "--aliasmode-closed-loopback-ports=17890",
			wantScale: "--force-device-scale-factor=1.5",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := driver.ExtraRuntimeArgs(tc.ctx)
			if tc.wantScale == "" {
				assertArgsDoNotContainKey(t, got, "--force-device-scale-factor")
			} else {
				assertArgsContain(t, got, tc.wantScale)
			}
			if tc.wantPort != "" {
				assertArgsContain(t, got, tc.wantPort)
			}
		})
	}
}

func TestAliasmodeDriverBuildFingerprintPlanKeepsExplicitScaleFactor(t *testing.T) {
	driver := resolveBrowserKernelDriver(browser.CoreEngineAliasmodeChromium)
	plan := driver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID: "profile-scale-1",
		RawArgs:   []string{"--force-device-scale-factor=1"},
	})
	assertArgsContain(t, plan.launchArgs, "--force-device-scale-factor=1")
	assertRowsContainStatus(t, plan.rows, "显示缩放", "kept")
}

func TestVanillaDriverStripsFingerprintFlagsAndPreservesStandardArgs(t *testing.T) {
	driver := resolveBrowserKernelDriver(browser.CoreEngineVanillaChromium)
	plan := driver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID:     "profile-vanilla",
		ChromeVersion: "148.0.7778.0",
		HostPlatform:  "windows",
		RawArgs: []string{
			"--fingerprint=424242",
			"--fingerprint-brand=Chrome",
			"--fingerprint-platform=windows",
			"--fingerprint-locale=en-US",
			"--timezone=America/New_York",
			"--accept-lang=en-US,en",
			"--disable-non-proxied-udp",
			"--webrtc-ip-handling-policy=disable_non_proxied_udp",
			"--disable-spoofing=gpu",
			"--window-size=1280,720",
			"--disable-sync",
		},
	})

	assertArgsContain(t, plan.launchArgs, "--lang=en-US")
	assertArgsContain(t, plan.launchArgs, "--window-size=1280,720")
	assertArgsContain(t, plan.launchArgs, "--force-webrtc-ip-handling-policy=disable_non_proxied_udp")
	assertArgsContain(t, plan.launchArgs, "--disable-sync")
	if countArgsWithKey(plan.launchArgs, "--force-webrtc-ip-handling-policy") != 1 {
		t.Fatalf("duplicate --force-webrtc-ip-handling-policy in %#v", plan.launchArgs)
	}

	assertArgsDoNotContainKey(t, plan.launchArgs, "--fingerprint")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--fingerprint-brand")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--fingerprint-platform")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--fingerprint-locale")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--timezone")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--accept-lang")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--disable-non-proxied-udp")
	assertArgsDoNotContainKey(t, plan.launchArgs, "--disable-spoofing")
	assertRowsContainStatus(t, plan.rows, "时区", "unsupported_by_driver")
	assertRowsContainStatus(t, plan.rows, "Accept-Language", "applied_to_prefs")
	assertRowsContainStatus(t, plan.rows, "指纹种子", "removed")
}

func TestWriteBrowserLanguagePreferencesAliasmodeFlags(t *testing.T) {
	userDataDir := t.TempDir()
	err := writeBrowserLanguagePreferences(userDataDir, []string{
		"--fingerprint-locale=en-US",
		"--fingerprint-timezone=America/Los_Angeles",
	})
	if err != nil {
		t.Fatalf("writeBrowserLanguagePreferences failed: %v", err)
	}

	prefsData, err := os.ReadFile(filepath.Join(userDataDir, "Default", "Preferences"))
	if err != nil {
		t.Fatalf("read Preferences: %v", err)
	}
	var prefs map[string]interface{}
	if err := json.Unmarshal(prefsData, &prefs); err != nil {
		t.Fatalf("unmarshal Preferences: %v", err)
	}
	intl := prefs["intl"].(map[string]interface{})
	if intl["accept_languages"] != "en-US,en" {
		t.Fatalf("accept_languages = %#v, want en-US,en", intl["accept_languages"])
	}

	localStateData, err := os.ReadFile(filepath.Join(userDataDir, "Local State"))
	if err != nil {
		t.Fatalf("read Local State: %v", err)
	}
	var localState map[string]interface{}
	if err := json.Unmarshal(localStateData, &localState); err != nil {
		t.Fatalf("unmarshal Local State: %v", err)
	}
	if localState["variations_country"] != "us" {
		t.Fatalf("variations_country = %#v, want us", localState["variations_country"])
	}
}

func TestEvaluateBrowserStartConsistencyForEngine(t *testing.T) {
	app := NewApp(t.TempDir())
	app.browserMgr = browser.NewManager(config.DefaultConfig(), app.appRoot)

	freshHealth, _ := json.Marshal(ProxyIPHealthResult{
		Ok:      true,
		IP:      "23.227.38.1",
		Country: "United States",
		Region:  "California",
		City:    "Los Angeles",
		RawData: map[string]interface{}{
			"countryCode": "US",
			"timezone":    "America/Los_Angeles",
		},
		UpdatedAt: time.Now().UTC().Format(time.RFC3339),
	})
	proxies := []BrowserProxy{{
		ProxyId:          "p-us",
		ProxyName:        "US Exit",
		ProxyConfig:      "socks5://1.2.3.4:1080",
		LastIPHealthJSON: string(freshHealth),
	}}

	profile := &BrowserProfile{ProfileId: "prof-1", ProxyId: "p-us"}

	aliasClean := app.evaluateBrowserStartConsistencyForEngine(
		profile,
		[]string{"--fingerprint-locale=en-US", "--fingerprint-timezone=America/Los_Angeles"},
		"socks5://127.0.0.1:17890",
		"p-us",
		"",
		proxies,
		browser.CoreEngineAliasmodeChromium,
	)
	if aliasClean != "" {
		t.Fatalf("expected no warning for aligned aliasmode args, got %q", aliasClean)
	}

	vanillaWarn := app.evaluateBrowserStartConsistencyForEngine(
		profile,
		[]string{"--lang=en-US"},
		"socks5://127.0.0.1:17890",
		"p-us",
		"",
		proxies,
		browser.CoreEngineVanillaChromium,
	)
	if !strings.Contains(vanillaWarn, "vanilla-chromium") || strings.Contains(vanillaWarn, "未锁定目标 --timezone") {
		t.Fatalf("unexpected vanilla warning: %q", vanillaWarn)
	}
}

func TestBuildBrowserFingerprintExpectedSupportsAliasmodeArgs(t *testing.T) {
	expected := buildBrowserFingerprintExpected([]string{
		"--fingerprint=987654",
		"--fingerprint-locale=en-US",
		"--fingerprint-timezone=America/New_York",
		"--fingerprint-webrtc-udp=block",
		"--fingerprint-gpu-host",
	})
	if expected.Seed != "987654" {
		t.Fatalf("Seed = %q, want 987654", expected.Seed)
	}
	if expected.Language != "en-US" || expected.AcceptLanguage != "en-US,en" {
		t.Fatalf("Language/AcceptLanguage = (%q, %q)", expected.Language, expected.AcceptLanguage)
	}
	if expected.Timezone != "America/New_York" {
		t.Fatalf("Timezone = %q", expected.Timezone)
	}
	if expected.WebRTCPolicy != "disable_non_proxied_udp" {
		t.Fatalf("WebRTCPolicy = %q", expected.WebRTCPolicy)
	}
	if expected.DisableSpoofing != "gpu" {
		t.Fatalf("DisableSpoofing = %q, want gpu", expected.DisableSpoofing)
	}
}

func TestBrowserProfileFingerprintCapabilityTableAndMatrixByEngine(t *testing.T) {
	cfg := config.DefaultConfig()
	cfg.Browser.Cores = []config.BrowserCore{
		{CoreId: "c-fp", CoreName: "FP 148", CorePath: "chrome/fp148", IsDefault: true},
		{CoreId: "c-am", CoreName: "Aliasmode 159", CorePath: "chrome/aliasmode-159", EngineType: browser.CoreEngineAliasmodeChromium},
		{CoreId: "c-vn", CoreName: "Vanilla", CorePath: "chrome/vanilla", EngineType: browser.CoreEngineVanillaChromium},
	}
	app := NewApp(t.TempDir())
	app.config = cfg
	app.browserMgr = browser.NewManager(cfg, app.appRoot)

	amTable := app.BrowserProfileFingerprintCapabilityTable("", "c-am")
	if amTable.EngineType != browser.CoreEngineAliasmodeChromium || amTable.CurrentVersionKey != "aliasmode" {
		t.Fatalf("aliasmode table header mismatch: %+v", amTable)
	}
	vnTable := app.BrowserProfileFingerprintCapabilityTable("", "c-vn")
	if vnTable.EngineType != browser.CoreEngineVanillaChromium || vnTable.CurrentVersionKey != "vanilla" {
		t.Fatalf("vanilla table header mismatch: %+v", vnTable)
	}

	report := app.BrowserProfileFingerprintMatrix("prof-am", "c-am", []string{"--lang=en-US", "--timezone=America/New_York"})
	if report.EngineType != browser.CoreEngineAliasmodeChromium {
		t.Fatalf("report EngineType = %q, want aliasmode-chromium", report.EngineType)
	}
	assertArgsContain(t, report.LaunchArgs, "--fingerprint-locale=en-US")
	assertArgsContain(t, report.LaunchArgs, "--fingerprint-timezone=America/New_York")
}

func TestKernelDriverLastFlagWinsPrecedence(t *testing.T) {
	aliasDriver := resolveBrowserKernelDriver(browser.CoreEngineAliasmodeChromium)

	tzOverride := aliasDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID: "prof-tz-1",
		RawArgs: []string{
			"--timezone=Asia/Shanghai",
			"--timezone=America/New_York",
		},
	})
	assertArgsContain(t, tzOverride.launchArgs, "--fingerprint-timezone=America/New_York")
	if countArgsWithKey(tzOverride.launchArgs, "--fingerprint-timezone") != 1 {
		t.Fatalf("expected single --fingerprint-timezone, got %#v", tzOverride.launchArgs)
	}

	tzSystem := aliasDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID: "prof-tz-2",
		RawArgs: []string{
			"--timezone=America/New_York",
			"--timezone=system",
		},
	})
	assertArgsDoNotContainKey(t, tzSystem.launchArgs, "--fingerprint-timezone")

	webrtcOverride := aliasDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID: "prof-webrtc-1",
		RawArgs: []string{
			"--disable-non-proxied-udp",
			"--force-webrtc-ip-handling-policy=default_public_interface_only",
		},
	})
	assertArgsContain(t, webrtcOverride.launchArgs, "--force-webrtc-ip-handling-policy=default_public_interface_only")
	assertArgsDoNotContainKey(t, webrtcOverride.launchArgs, "--fingerprint-webrtc-udp")

	vanillaDriver := resolveBrowserKernelDriver(browser.CoreEngineVanillaChromium)
	vanillaWebRTC := vanillaDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID: "prof-vanilla-webrtc",
		RawArgs: []string{
			"--disable-non-proxied-udp",
			"--force-webrtc-ip-handling-policy=default_public_interface_only",
		},
	})
	assertArgsContain(t, vanillaWebRTC.launchArgs, "--force-webrtc-ip-handling-policy=default_public_interface_only")
	if countArgsWithKey(vanillaWebRTC.launchArgs, "--force-webrtc-ip-handling-policy") != 1 {
		t.Fatalf("expected single --force-webrtc-ip-handling-policy, got %#v", vanillaWebRTC.launchArgs)
	}
}

func TestAliasmodeDriverHardening(t *testing.T) {
	aliasDriver := resolveBrowserKernelDriver(browser.CoreEngineAliasmodeChromium)
	vanillaDriver := resolveBrowserKernelDriver(browser.CoreEngineVanillaChromium)
	fpDriver := resolveBrowserKernelDriver(browser.CoreEngineFingerprintChromium)

	// 1. Reject empty and non-"--" tokens from passthrough across all drivers.
	for _, drv := range []browserKernelDriver{aliasDriver, vanillaDriver, fpDriver} {
		plan := drv.BuildFingerprintPlan(browserKernelDriverLaunchInput{
			ProfileID:     "prof-tokens",
			ChromeVersion: "148.0.7778.0",
			RawArgs: []string{
				"",
				"   ",
				"-single-dash",
				"bare-token",
				"https://evil.example.com",
				"--disable-sync",
			},
		})
		for _, arg := range plan.launchArgs {
			if !strings.HasPrefix(arg, "--") {
				t.Fatalf("%s passed through non--- token %q in %#v", drv.EngineType(), arg, plan.launchArgs)
			}
		}
		assertArgsContain(t, plan.launchArgs, "--disable-sync")
	}

	// 2. Skip empty --fingerprint-locale= and allow --lang fallback.
	emptyLocaleWithLang := aliasDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID: "prof-locale-fallback",
		RawArgs:   []string{"--fingerprint-locale=", "--lang=en-US"},
	})
	assertArgsContain(t, emptyLocaleWithLang.launchArgs, "--fingerprint-locale=en-US")

	emptyLocaleAlone := aliasDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID: "prof-locale-empty",
		RawArgs:   []string{"--fingerprint-locale="},
	})
	assertArgsDoNotContainKey(t, emptyLocaleAlone.launchArgs, "--fingerprint-locale")

	// 3. Strip --fingerprint-timezone=system, local, and empty.
	for _, tzVal := range []string{"system", "SYSTEM", "local", "LOCAL", ""} {
		plan := aliasDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
			ProfileID: "prof-tz-strip",
			RawArgs:   []string{"--fingerprint-timezone=" + tzVal},
		})
		assertArgsDoNotContainKey(t, plan.launchArgs, "--fingerprint-timezone")
	}

	// 4. Legacy proxy is removed (automatic SOCKS5 UDP); allow converts to direct; block/direct kept; invalid stripped with warning.
	for _, tc := range []struct {
		name string
		args []string
	}{
		{
			name: "proxy after disable-non-proxied-udp",
			args: []string{"--disable-non-proxied-udp", "--fingerprint-webrtc-udp=proxy"},
		},
		{
			name: "proxy before disable-non-proxied-udp",
			args: []string{"--fingerprint-webrtc-udp=proxy", "--disable-non-proxied-udp"},
		},
		{
			name: "proxy before force-webrtc-ip-handling-policy",
			args: []string{"--fingerprint-webrtc-udp=proxy", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"},
		},
		{
			name: "proxy before legacy webrtc-ip-handling-policy",
			args: []string{"--fingerprint-webrtc-udp=proxy", "--webrtc-ip-handling-policy=disable_non_proxied_udp"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			plan := aliasDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
				ProfileID: "prof-webrtc-proxy",
				RawArgs:   tc.args,
			})
			assertArgsDoNotContainKey(t, plan.launchArgs, "--fingerprint-webrtc-udp")
			assertArgsContain(t, plan.launchArgs, "--force-webrtc-ip-handling-policy=disable_non_proxied_udp")
			assertRowsContainStatus(t, plan.rows, "WebRTC UDP", "converted")
		})
	}

	allowPlan := aliasDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID: "prof-webrtc-allow",
		RawArgs:   []string{"--fingerprint-webrtc-udp=allow"},
	})
	assertArgsContain(t, allowPlan.launchArgs, "--fingerprint-webrtc-udp=direct")
	assertRowsContainStatus(t, allowPlan.rows, "WebRTC UDP", "converted")

	blockPlan := aliasDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID: "prof-webrtc-block",
		RawArgs:   []string{"--fingerprint-webrtc-udp=BLOCK"},
	})
	assertArgsContain(t, blockPlan.launchArgs, "--fingerprint-webrtc-udp=block")

	directPlan := aliasDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID: "prof-webrtc-direct",
		RawArgs:   []string{"--fingerprint-webrtc-udp=DiReCt"},
	})
	assertArgsContain(t, directPlan.launchArgs, "--fingerprint-webrtc-udp=direct")

	invalidPlan := aliasDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID: "prof-webrtc-invalid",
		RawArgs:   []string{"--fingerprint-webrtc-udp=bogus"},
	})
	assertArgsDoNotContainKey(t, invalidPlan.launchArgs, "--fingerprint-webrtc-udp")
	if len(invalidPlan.warnings) == 0 {
		t.Fatalf("expected warning for invalid --fingerprint-webrtc-udp value")
	}

	// 5. Trailing empty --fingerprint-webrtc-udp= clears an earlier --fingerprint-webrtc-udp=block.
	clearedWebRTC := aliasDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID: "prof-webrtc-clear",
		RawArgs:   []string{"--fingerprint-webrtc-udp=block", "--fingerprint-webrtc-udp="},
	})
	assertArgsDoNotContainKey(t, clearedWebRTC.launchArgs, "--fingerprint-webrtc-udp")
}

func TestNormalizeAndWriteBrowserLanguageArgsWithAliasmodeLocale(t *testing.T) {
	normalized := normalizeBrowserLanguageArgs([]string{"--fingerprint-locale=fr-FR"})
	assertArgsContain(t, normalized, "--accept-lang=fr-FR,fr")

	emptyNormalized := normalizeBrowserLanguageArgs([]string{"--fingerprint-locale="})
	assertArgsDoNotContainKey(t, emptyNormalized, "--accept-lang")
	assertArgsDoNotContainKey(t, emptyNormalized, "--lang")

	userDataDir := t.TempDir()
	if err := writeBrowserLanguagePreferences(userDataDir, []string{"--fingerprint-locale="}); err != nil {
		t.Fatalf("writeBrowserLanguagePreferences(empty) error = %v", err)
	}
	if _, err := os.Stat(filepath.Join(userDataDir, "Default", "Preferences")); !os.IsNotExist(err) {
		t.Fatalf("expected no Preferences written for empty --fingerprint-locale=")
	}

	userDataDir2 := t.TempDir()
	if err := writeBrowserLanguagePreferences(userDataDir2, []string{"--lang=ja-JP", "--fingerprint-locale="}); err != nil {
		t.Fatalf("writeBrowserLanguagePreferences(lang+empty locale) error = %v", err)
	}
	prefsData, err := os.ReadFile(filepath.Join(userDataDir2, "Default", "Preferences"))
	if err != nil {
		t.Fatalf("read Preferences: %v", err)
	}
	var prefs map[string]interface{}
	if err := json.Unmarshal(prefsData, &prefs); err != nil {
		t.Fatalf("unmarshal Preferences: %v", err)
	}
	intl := prefs["intl"].(map[string]interface{})
	if intl["accept_languages"] != "ja-JP,ja" {
		t.Fatalf("accept_languages = %#v, want ja-JP,ja", intl["accept_languages"])
	}
}

func TestAliasmodeWebRTCDirectConflictAndFP148KernelSwitchCleanup(t *testing.T) {
	aliasDriver := resolveBrowserKernelDriver(browser.CoreEngineAliasmodeChromium)
	fpDriver := resolveBrowserKernelDriver(browser.CoreEngineFingerprintChromium)

	// 1. Aliasmode: --disable-non-proxied-udp followed by --fingerprint-webrtc-udp=direct must NOT emit both.
	directAfterDisable := aliasDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID: "p-conflict-1",
		RawArgs:   []string{"--disable-non-proxied-udp", "--fingerprint-webrtc-udp=direct"},
	})
	assertArgsContain(t, directAfterDisable.launchArgs, "--fingerprint-webrtc-udp=direct")
	assertArgsDoNotContainKey(t, directAfterDisable.launchArgs, "--force-webrtc-ip-handling-policy")

	// 2. Aliasmode: --fingerprint-webrtc-udp=direct followed by --disable-non-proxied-udp keeps only disable_non_proxied_udp.
	disableAfterDirect := aliasDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID: "p-conflict-2",
		RawArgs:   []string{"--fingerprint-webrtc-udp=direct", "--disable-non-proxied-udp"},
	})
	assertArgsContain(t, disableAfterDirect.launchArgs, "--force-webrtc-ip-handling-policy=disable_non_proxied_udp")
	assertArgsDoNotContainKey(t, disableAfterDirect.launchArgs, "--fingerprint-webrtc-udp")

	// 3. Switch from Aliasmode to FP148: residual aliasmode flags are stripped/converted cleanly.
	fpSwitchPlan := fpDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID:     "p-switch-fp",
		ChromeVersion: "148.0.7778.215",
		HostPlatform:  "windows",
		RawArgs: []string{
			"--fingerprint=4242",
			"--fingerprint-locale=en-US",
			"--fingerprint-timezone=America/New_York",
			"--fingerprint-gpu-host",
			"--disable-non-proxied-udp",
			"--fingerprint-webrtc-udp=direct",
			"--aliasmode-closed-loopback-ports=17890",
		},
	})
	assertArgsContain(t, fpSwitchPlan.launchArgs, "--lang=en-US")
	assertArgsContain(t, fpSwitchPlan.launchArgs, "--timezone=America/New_York")
	assertArgsContain(t, fpSwitchPlan.launchArgs, "--disable-spoofing=gpu")
	assertArgsContain(t, fpSwitchPlan.launchArgs, "--disable-non-proxied-udp")
	assertArgsDoNotContainKey(t, fpSwitchPlan.launchArgs, "--fingerprint-locale")
	assertArgsDoNotContainKey(t, fpSwitchPlan.launchArgs, "--fingerprint-timezone")
	assertArgsDoNotContainKey(t, fpSwitchPlan.launchArgs, "--fingerprint-gpu-host")
	assertArgsDoNotContainKey(t, fpSwitchPlan.launchArgs, "--fingerprint-webrtc-udp")
	assertArgsDoNotContainKey(t, fpSwitchPlan.launchArgs, "--aliasmode-closed-loopback-ports")

	// 4. Switching to FP148 with residual --fingerprint-webrtc-udp=direct must NOT delete Preferences webrtc.ip_handling_policy.
	userDataDir := t.TempDir()
	prefsDir := filepath.Join(userDataDir, "Default")
	if err := os.MkdirAll(prefsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(prefsDir, "Preferences"), []byte(`{"webrtc":{"ip_handling_policy":"disable_non_proxied_udp"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	intentArgs := combineFingerprintExpectedArgs(
		[]string{"--disable-non-proxied-udp", "--fingerprint-webrtc-udp=direct"},
		fpSwitchPlan.launchArgs,
	)
	if err := writeBrowserLanguagePreferencesForEngine(userDataDir, intentArgs, browser.CoreEngineFingerprintChromium); err != nil {
		t.Fatalf("writeBrowserLanguagePreferencesForEngine failed: %v", err)
	}
	prefs := readTestPreferencesMap(t, filepath.Join(prefsDir, "Preferences"))
	webrtcMap, ok := prefs["webrtc"].(map[string]interface{})
	if !ok || webrtcMap["ip_handling_policy"] != "disable_non_proxied_udp" {
		t.Fatalf("FP148 Preferences webrtc.ip_handling_policy was unexpectedly cleared: %#v", prefs["webrtc"])
	}

	// 5. FP148 kernel-switch deduplicates mixed --lang/--fingerprint-locale and --timezone/--fingerprint-timezone,
	//    preserves last non-empty locale when trailing --fingerprint-locale= is empty, and respects system timezone override.
	fpMixed := fpDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID:     "p-switch-mixed",
		ChromeVersion: "148.0.7778.215",
		HostPlatform:  "windows",
		RawArgs: []string{
			"--fingerprint=4242",
			"--lang=en-US",
			"--fingerprint-locale=ja-JP",
			"--fingerprint-locale=",
			"--timezone=Asia/Tokyo",
			"--fingerprint-timezone=America/New_York",
		},
	})
	assertArgsContain(t, fpMixed.launchArgs, "--lang=ja-JP")
	if countArgsWithKey(fpMixed.launchArgs, "--lang") != 1 {
		t.Fatalf("expected single --lang after switch, got %#v", fpMixed.launchArgs)
	}
	assertArgsContain(t, fpMixed.launchArgs, "--timezone=America/New_York")
	if countArgsWithKey(fpMixed.launchArgs, "--timezone") != 1 {
		t.Fatalf("expected single --timezone after switch, got %#v", fpMixed.launchArgs)
	}

	fpSysTz := fpDriver.BuildFingerprintPlan(browserKernelDriverLaunchInput{
		ProfileID:     "p-switch-sys-tz",
		ChromeVersion: "148.0.7778.215",
		HostPlatform:  "windows",
		RawArgs: []string{
			"--fingerprint=4242",
			"--timezone=America/New_York",
			"--fingerprint-timezone=system",
		},
	})
	assertArgsDoNotContainKey(t, fpSysTz.launchArgs, "--timezone")
}
