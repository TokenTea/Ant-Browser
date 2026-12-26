package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/fingerprintcheck"
	"ant-chrome/backend/internal/logger"
	"fmt"
	"net/url"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

const (
	fingerprintCheckBookmarkURL        = fingerprintcheck.LegacyCheckBookmarkURL
	fingerprintCheckOfflineSentinelURL = fingerprintcheck.OfflineCheckSentinelURL
)

type fingerprintCheckRuntimeProxy struct {
	EffectiveProxy      string
	ResolvedProxyID     string
	ResolvedProxyConfig string
	ForceDirect         bool
	Temporary           bool
	RunningBinaryPath   string
}

// BrowserInstanceOpenFingerprintCheck 启动或复用实例，并在目标浏览器内打开在线完整环境体检页（HTTPS + #ctx=）。
func (a *App) BrowserInstanceOpenFingerprintCheck(profileId string) (*BrowserProfile, error) {
	profileId = strings.TrimSpace(profileId)
	if profileId == "" {
		return nil, fmt.Errorf("实例 ID 不能为空")
	}
	return a.browserInstanceStartInternal(profileId, nil, []string{fingerprintCheckBookmarkURL}, true, true, false, "", "")
}

// BrowserInstanceOpenFingerprintCheckOffline 启动或复用实例，并在目标浏览器内打开内嵌单文件离线隐私体检页（默认零外联）。
func (a *App) BrowserInstanceOpenFingerprintCheckOffline(profileId string) (*BrowserProfile, error) {
	profileId = strings.TrimSpace(profileId)
	if profileId == "" {
		return nil, fmt.Errorf("实例 ID 不能为空")
	}
	return a.browserInstanceStartInternal(profileId, nil, []string{fingerprintCheckOfflineSentinelURL}, true, true, false, "", "")
}

func (a *App) resolvedFingerprintCheckURL() string {
	if a != nil && a.config != nil {
		if normalized, err := fingerprintcheck.NormalizeCheckBaseURL(a.config.Browser.FingerprintCheckURL); err == nil {
			return normalized
		}
	}
	return fingerprintcheck.DefaultOnlineCheckURL
}

func (a *App) resolveFingerprintCheckStartURLForExpectedArgs(profileId string, expectedArgs []string, targetURL string) string {
	return a.resolveFingerprintCheckStartURLForExpectedArgsAndProfileWithRuntime(profileId, expectedArgs, nil, targetURL, nil, fingerprintCheckRuntimeProxy{})
}

func (a *App) resolveFingerprintCheckStartURLForExpectedArgsAndProfileWithRuntime(
	profileId string,
	expectedArgs []string,
	profile *BrowserProfile,
	targetURL string,
	proxies []BrowserProxy,
	runtimeProxy fingerprintCheckRuntimeProxy,
) string {
	trimmed := strings.TrimSpace(targetURL)
	isOnline := strings.EqualFold(trimmed, fingerprintCheckBookmarkURL)
	isOffline := strings.EqualFold(trimmed, fingerprintCheckOfflineSentinelURL)
	if !isOnline && !isOffline {
		return targetURL
	}

	ctx := a.buildFingerprintCheckContext(profileId, expectedArgs, profile, proxies, runtimeProxy)
	if isOffline {
		fileURL, err := fingerprintcheck.WriteTempOfflineCheckFile(ctx)
		if err != nil {
			logger.New("Browser").Error("生成离线隐私体检页失败", logger.F("profile_id", profileId), logger.F("error", err.Error()))
			return targetURL
		}
		return fileURL
	}

	onlineURL, err := fingerprintcheck.BuildOnlineCheckURL(a.resolvedFingerprintCheckURL(), ctx)
	if err != nil {
		logger.New("Browser").Error("生成在线环境体检 URL 失败", logger.F("profile_id", profileId), logger.F("error", err.Error()))
		return a.resolvedFingerprintCheckURL()
	}
	return onlineURL
}

func (a *App) resolveFingerprintCheckStartURLs(profileId string, urls []string) []string {
	expectedArgs, err := a.fingerprintCheckProfileExpectedArgs(profileId)
	if err != nil {
		return append([]string{}, urls...)
	}
	return a.resolveFingerprintCheckStartURLsForExpectedArgs(profileId, expectedArgs, urls)
}

func (a *App) resolveFingerprintCheckStartURLsForExpectedArgs(profileId string, expectedArgs []string, urls []string) []string {
	return a.resolveFingerprintCheckStartURLsForExpectedArgsAndProfileWithRuntime(profileId, expectedArgs, nil, urls, nil, fingerprintCheckRuntimeProxy{})
}

func (a *App) resolveFingerprintCheckStartURLsForExpectedArgsAndProfile(profileId string, expectedArgs []string, profile *BrowserProfile, urls []string) []string {
	return a.resolveFingerprintCheckStartURLsForExpectedArgsAndProfileWithRuntime(profileId, expectedArgs, profile, urls, nil, fingerprintCheckRuntimeProxy{})
}

func (a *App) resolveFingerprintCheckStartURLsForExpectedArgsAndProfileWithRuntime(
	profileId string,
	expectedArgs []string,
	profile *BrowserProfile,
	urls []string,
	proxies []BrowserProxy,
	runtimeProxy fingerprintCheckRuntimeProxy,
) []string {
	if len(urls) == 0 {
		return urls
	}
	out := append([]string{}, urls...)
	for index, item := range out {
		out[index] = a.resolveFingerprintCheckStartURLForExpectedArgsAndProfileWithRuntime(profileId, expectedArgs, profile, item, proxies, runtimeProxy)
	}
	return out
}

func (a *App) runtimeBookmarksForProfile(profileId string, bookmarks []BrowserBookmark) ([]BrowserBookmark, string, error) {
	return a.runtimeBookmarksForProfileExpectedArgsAndProfileWithPool(profileId, nil, nil, bookmarks, nil)
}

func (a *App) runtimeBookmarksForProfileExpectedArgsAndProfile(profileId string, expectedArgs []string, profile *BrowserProfile, bookmarks []BrowserBookmark) ([]BrowserBookmark, string, error) {
	return a.runtimeBookmarksForProfileExpectedArgsAndProfileWithPool(profileId, expectedArgs, profile, bookmarks, nil)
}

// runtimeBookmarksForProfileExpectedArgsAndProfileWithPool maps any legacy ant://fingerprint-check bookmark
// to the stable configured HTTPS check URL (never writing files under data/fingerprint-check/).
func (a *App) runtimeBookmarksForProfileExpectedArgsAndProfileWithPool(_ string, _ []string, _ *BrowserProfile, bookmarks []BrowserBookmark, _ []BrowserProxy) ([]BrowserBookmark, string, error) {
	targetURL := a.resolvedFingerprintCheckURL()
	if len(bookmarks) == 0 {
		return bookmarks, targetURL, nil
	}
	normTargetURL := browser.NormalizeBookmarkURL(targetURL)
	out := append([]BrowserBookmark{}, bookmarks...)
	for index := range out {
		isLegacyURL := fingerprintcheck.IsLegacyCheckBookmarkURL(out[index].URL)
		isTargetURL := browser.NormalizeBookmarkURL(out[index].URL) == normTargetURL
		if isLegacyURL {
			out[index].URL = targetURL
		}
		if (isLegacyURL || isTargetURL) && fingerprintcheck.IsLegacyCheckBookmarkName(out[index].Name) {
			out[index].Name = fingerprintcheck.DefaultCheckBookmarkName
		}
	}
	return out, targetURL, nil
}

func (a *App) buildFingerprintCheckContext(
	profileId string,
	expectedArgs []string,
	profile *BrowserProfile,
	proxies []BrowserProxy,
	runtimeProxy fingerprintCheckRuntimeProxy,
) fingerprintcheck.CheckContext {
	engineType := ""
	chromeMajor := 0
	profileName := ""
	runningBinaryPath := strings.TrimSpace(runtimeProxy.RunningBinaryPath)
	if profile != nil {
		profileName = strings.TrimSpace(profile.ProfileName)
		if runningBinaryPath == "" && profile.Running && a != nil && a.browserMgr != nil {
			a.browserMgr.Mutex.Lock()
			runningBinaryPath = a.runningBrowserBinaryPathLocked(profile.ProfileId)
			a.browserMgr.Mutex.Unlock()
		}

		effectiveCoreID := strings.TrimSpace(profile.CoreId)
		matchedRunningCore := false
		if runningBinaryPath != "" {
			if matchedID := a.findCoreIDByBinaryPath(runningBinaryPath); matchedID != "" {
				effectiveCoreID = matchedID
				matchedRunningCore = true
			}
		}

		if runningBinaryPath != "" && !matchedRunningCore {
			engineType, _ = browser.DetectCoreEngineType(BrowserCore{CorePath: runningBinaryPath})
			if a != nil && a.browserMgr != nil {
				chromeMajor = parseChromeMajor(a.browserMgr.GetChromeVersion(filepath.Dir(runningBinaryPath)))
			}
		} else if core, found := a.resolveBrowserCoreForFingerprintReport(effectiveCoreID); found {
			engineType, _ = browser.DetectCoreEngineType(core)
			if a != nil && a.browserMgr != nil {
				chromeMajor = parseChromeMajor(a.browserMgr.GetChromeVersion(core.CorePath))
			}
		}
	} else if chromeVersion, core, found := a.fingerprintReportCoreInfo(profileId, ""); found {
		engineType, _ = browser.DetectCoreEngineType(core)
		chromeMajor = parseChromeMajor(chromeVersion)
	}

	expected := buildBrowserFingerprintExpectedForEngine(expectedArgs, engineType)

	return fingerprintcheck.CheckContext{
		SchemaVersion: fingerprintcheck.SchemaVersion,
		ProfileID:     strings.TrimSpace(profileId),
		ProfileName:   profileName,
		EngineType:    engineType,
		ChromeMajor:   chromeMajor,
		UILanguage:    fingerprintCheckPreferredUILanguage(expected),
		GeneratedAt:   time.Now().UTC().Format(time.RFC3339),
		Expected: fingerprintcheck.ExpectedFingerprint{
			Seed:                expected.Seed,
			Brand:               expected.Brand,
			BrandVersion:        expected.BrandVersion,
			Platform:            expected.Platform,
			PlatformVersion:     expected.PlatformVersion,
			Language:            expected.Language,
			AcceptLanguage:      expected.AcceptLanguage,
			Timezone:            expected.Timezone,
			WindowSize:          expected.WindowSize,
			DeviceScaleFactor:   expected.DeviceScaleFactor,
			HardwareConcurrency: expected.HardwareConcurrency,
			WebRTCPolicy:        expected.WebRTCPolicy,
			WebRTCUDPMode:       expected.WebRTCUDPMode,
			DisableSpoofing:     expected.DisableSpoofing,
			GPUHost:             expected.GPUHost,
			CanvasNoise:         expected.CanvasNoise,
			ClientRectsNoise:    expected.ClientRectsNoise,
		},
		Proxy: a.buildFingerprintCheckProxySummary(profile, expectedArgs, proxies, runtimeProxy),
	}
}

func (a *App) buildFingerprintCheckProxySummary(
	profile *BrowserProfile,
	expectedArgs []string,
	proxies []BrowserProxy,
	runtimeProxy fingerprintCheckRuntimeProxy,
) fingerprintcheck.ProxySummary {
	summary := fingerprintcheck.ProxySummary{}
	if profile != nil {
		summary.Mode = strings.TrimSpace(profile.ProxyMode)
	}

	lookupProxy := func(proxyID string) (BrowserProxy, bool) {
		targetID := strings.TrimSpace(proxyID)
		if targetID == "" {
			return BrowserProxy{}, false
		}
		if proxies != nil {
			for _, item := range proxies {
				if strings.EqualFold(strings.TrimSpace(item.ProxyId), targetID) {
					return item, true
				}
			}
			return BrowserProxy{}, false
		}
		if a != nil && a.browserMgr != nil {
			return a.browserMgr.GetProxyByID(targetID)
		}
		return BrowserProxy{}, false
	}

	effectiveProxyID := strings.TrimSpace(runtimeProxy.ResolvedProxyID)
	effectiveConfig := strings.TrimSpace(runtimeProxy.ResolvedProxyConfig)
	if effectiveProxyID == "" && runtimeProxy.ForceDirect {
		effectiveProxyID = temporaryDirectProxyID
		effectiveConfig = "direct://"
	}

	// For already-running profiles (hot-open path), prefer live bridge proxy ID & LastLaunchArgs.
	if effectiveProxyID == "" && effectiveConfig == "" && profile != nil && profile.Running {
		if a != nil {
			if bridgeID := a.bridgeProxyIDForProfile(profile.ProfileId); bridgeID != "" {
				effectiveProxyID = bridgeID
			}
		}
		if effectiveProxyID == "" && hasLaunchArgFlag(expectedArgs, "--no-proxy-server") {
			effectiveProxyID = temporaryDirectProxyID
			effectiveConfig = "direct://"
		}
	}

	if effectiveProxyID == "" && effectiveConfig == "" && profile != nil {
		effectiveProxyID = strings.TrimSpace(profile.ProxyId)
		effectiveConfig = strings.TrimSpace(profile.ProxyConfig)
	}

	if runtimeProxy.Temporary && summary.Mode == "" {
		summary.Mode = "temporary"
	}

	var matchedProxy BrowserProxy
	var hasMatchedProxy bool
	if strings.EqualFold(effectiveProxyID, temporaryDirectProxyID) || strings.EqualFold(strings.TrimSpace(runtimeProxy.EffectiveProxy), "direct://") {
		summary.Configured = true
		summary.Direct = true
		summary.Protocol = "direct"
		return summary
	}
	if effectiveProxyID != "" {
		if item, ok := lookupProxy(effectiveProxyID); ok {
			matchedProxy = item
			hasMatchedProxy = true
			summary.DisplayName = strings.TrimSpace(item.ProxyName)
			summary.GroupName = strings.TrimSpace(item.GroupName)
			if effectiveConfig == "" {
				effectiveConfig = strings.TrimSpace(item.ProxyConfig)
			}
		}
	}
	if summary.DisplayName == "" && profile != nil && !runtimeProxy.Temporary && strings.EqualFold(effectiveProxyID, strings.TrimSpace(profile.ProxyId)) {
		summary.DisplayName = strings.TrimSpace(profile.ProxyBindName)
	}
	if summary.GroupName == "" && profile != nil && strings.EqualFold(summary.Mode, "dynamic") {
		summary.GroupName = strings.TrimSpace(profile.ProxyGroupName)
	}

	protocol, isChain, hopCount, direct := sanitizedProxyKind(effectiveConfig)
	summary.Protocol = protocol
	summary.IsChain = isChain
	summary.HopCount = hopCount
	summary.Direct = direct
	summary.Configured = strings.TrimSpace(effectiveConfig) != "" || effectiveProxyID != "" || summary.DisplayName != "" || strings.EqualFold(summary.Mode, "dynamic")

	if hasMatchedProxy {
		if health, ok := parseProxyHealthRecord(matchedProxy); ok {
			if strings.TrimSpace(health.ProxyId) == "" {
				health.ProxyId = strings.TrimSpace(matchedProxy.ProxyId)
			}
			if isProxyIPHealthFresh(health, time.Now(), defaultProxyLocationCacheTTL) {
				if code := strings.ToUpper(strings.TrimSpace(resolveProxyLocationCountryCode(health))); len(code) == 2 && isASCIIAlpha(code) {
					summary.ExpectedCountry = code
				}
				if tz := strings.TrimSpace(resolveProxyTimezoneFromRawData(health.RawData)); tz != "" {
					summary.ExpectedTimezone = tz
				}
			}
		}
	}

	// Double-check displayName/groupName never accidentally hold raw proxy URI/credentials.
	if strings.Contains(summary.DisplayName, "://") || strings.Contains(summary.DisplayName, "@") {
		summary.DisplayName = ""
	}
	if strings.Contains(summary.GroupName, "://") || strings.Contains(summary.GroupName, "@") {
		summary.GroupName = ""
	}
	return summary
}

func sanitizedProxyKind(raw string) (protocol string, isChain bool, hopCount int, direct bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", false, 0, false
	}
	lower := strings.ToLower(trimmed)
	if lower == "direct://" || lower == "__direct__" || lower == "direct" {
		return "direct", false, 0, true
	}
	if strings.HasPrefix(lower, "chain://") {
		body := strings.TrimSpace(trimmed[len("chain://"):])
		hops := 0
		for _, part := range strings.Split(body, ",") {
			if strings.TrimSpace(part) != "" {
				hops++
			}
		}
		return "chain", true, hops, false
	}
	if parsed, err := url.Parse(trimmed); err == nil && parsed.Scheme != "" {
		return strings.ToLower(parsed.Scheme), false, 0, false
	}
	if strings.HasPrefix(trimmed, "{") || strings.Contains(lower, "outbounds") || strings.Contains(lower, "proxies:") {
		return "config", false, 0, false
	}
	return "custom", false, 0, false
}

func fingerprintCheckPreferredUILanguage(expected BrowserFingerprintExpectedInfo) string {
	if fingerprintCheckLanguageUsesEnglish(expected.Language) || fingerprintCheckLanguageUsesEnglish(expected.AcceptLanguage) {
		return "en"
	}
	if fingerprintCheckPlatformUsesEnglish(expected.Platform) || fingerprintCheckPlatformUsesEnglish(expected.PlatformVersion) {
		return "en"
	}
	if runtime.GOOS == "linux" || runtime.GOOS == "darwin" {
		return "en"
	}
	return "zh"
}

func fingerprintCheckLanguageUsesEnglish(value string) bool {
	value = strings.ToLower(strings.TrimSpace(value))
	if value == "" {
		return false
	}
	return strings.HasPrefix(value, "en-") || value == "en" || strings.HasPrefix(value, "en,")
}

func fingerprintCheckPlatformUsesEnglish(value string) bool {
	normalized := strings.ToLower(strings.TrimSpace(value))
	return strings.Contains(normalized, "linux") || strings.Contains(normalized, "x11") || strings.Contains(normalized, "mac") || strings.Contains(normalized, "darwin")
}

func (a *App) fingerprintCheckProfileExpectedArgs(profileId string) ([]string, error) {
	profile, err := a.fingerprintCheckProfileSnapshot(profileId)
	if err != nil {
		return nil, err
	}
	return a.fingerprintCheckExpectedArgsFromProfile(profile), nil
}

func (a *App) buildFingerprintCheckExpectedArgs(profileId string, coreId string, fingerprintArgs []string, launchArgs []string) []string {
	sanitizedFPArgs, _ := sanitizeManagedLaunchArgs(fingerprintArgs)
	fingerprintLaunchArgs := a.buildBrowserFingerprintCapabilityReport(profileId, coreId, sanitizedFPArgs).LaunchArgs
	sanitizedLaunchArgs, _ := sanitizeManagedLaunchArgs(launchArgs)
	return combineFingerprintExpectedArgs(fingerprintLaunchArgs, sanitizedLaunchArgs)
}

func combineFingerprintExpectedArgs(argGroups ...[]string) []string {
	result := make([]string, 0)
	for _, args := range argGroups {
		result = append(result, normalizeNonEmptyStrings(args)...)
	}
	return result
}

func (a *App) fingerprintCheckExpectedArgsFromProfile(profile *BrowserProfile) []string {
	if profile == nil {
		return nil
	}
	if browserProfileMayHaveRuntimeLaunchArgs(profile) {
		if args := normalizeNonEmptyStrings(profile.LastLaunchArgs); len(args) > 0 {
			return args
		}
		if args := a.recoverBrowserLaunchArgsForProfile(profile); len(args) > 0 {
			profile.LastLaunchArgs = append([]string{}, args...)
			return args
		}
	}
	return a.buildFingerprintCheckExpectedArgs(profile.ProfileId, profile.CoreId, profile.FingerprintArgs, profile.LaunchArgs)
}

func browserProfileMayHaveRuntimeLaunchArgs(profile *BrowserProfile) bool {
	return profile != nil && (profile.Running || profile.Pid > 0)
}

func (a *App) recoverBrowserLaunchArgsForProfile(profile *BrowserProfile) []string {
	if a == nil || a.browserMgr == nil || profile == nil {
		return nil
	}
	if a.browserMgr.Config == nil || (!profile.Running && profile.Pid <= 0) {
		return nil
	}
	userDataDir := a.browserMgr.ResolveUserDataDir(profile)
	processes, err := findBrowserUserDataProcesses(userDataDir)
	if err != nil || len(processes) == 0 {
		return nil
	}
	if profile.Pid > 0 {
		for _, process := range processes {
			if process.PID == profile.Pid {
				return parseBrowserProcessCommandLineArgs(process.CommandLine)
			}
		}
	}
	return parseBrowserProcessCommandLineArgs(processes[0].CommandLine)
}

func (a *App) fingerprintCheckProfileSnapshot(profileId string) (*BrowserProfile, error) {
	if a == nil || a.browserMgr == nil {
		return nil, fmt.Errorf("浏览器管理器未初始化")
	}
	a.browserMgr.Mutex.Lock()
	defer a.browserMgr.Mutex.Unlock()
	profile := a.browserMgr.Profiles[profileId]
	if profile == nil {
		return nil, fmt.Errorf("实例不存在: %s", profileId)
	}
	snapshot := *profile
	snapshot.FingerprintArgs = append([]string{}, profile.FingerprintArgs...)
	snapshot.LaunchArgs = append([]string{}, profile.LaunchArgs...)
	snapshot.LastLaunchArgs = append([]string{}, profile.LastLaunchArgs...)
	return &snapshot, nil
}

type BrowserFingerprintExpectedInfo struct {
	Language            string `json:"language"`
	AcceptLanguage      string `json:"acceptLanguage"`
	Timezone            string `json:"timezone"`
	HardwareConcurrency string `json:"hardwareConcurrency"`
	WindowSize          string `json:"windowSize"`
	DeviceScaleFactor   string `json:"deviceScaleFactor,omitempty"`
	Brand               string `json:"brand"`
	BrandVersion        string `json:"brandVersion"`
	Platform            string `json:"platform"`
	PlatformVersion     string `json:"platformVersion"`
	Seed                string `json:"seed"`
	DisableSpoofing     string `json:"disableSpoofing"`
	GPUHost             bool   `json:"gpuHost,omitempty"`
	WebRTCPolicy        string `json:"webrtcPolicy"`
	WebRTCUDPMode       string `json:"webrtcUdpMode,omitempty"`
	CanvasNoise         string `json:"canvasNoise"`
	ClientRectsNoise    string `json:"clientRectsNoise"`
}

func buildBrowserFingerprintExpected(args []string) BrowserFingerprintExpectedInfo {
	return buildBrowserFingerprintExpectedForEngine(args, "")
}

func buildBrowserFingerprintExpectedForEngine(args []string, engineType string) BrowserFingerprintExpectedInfo {
	normalizedEngine := browser.NormalizeCoreEngineType(engineType)
	hasExplicitEngine := strings.TrimSpace(engineType) != ""
	normalizedArgs := normalizeBrowserLanguageArgs(args)

	var language string
	if hasExplicitEngine && (normalizedEngine == browser.CoreEngineFingerprintChromium || normalizedEngine == browser.CoreEngineVanillaChromium) {
		language = browserLastNonEmptyArgValue(normalizedArgs, browserLangArg)
		if language == "" {
			language = browserLastNonEmptyArgValue(normalizedArgs, browserAliasmodeLocaleArg)
		}
	} else {
		language = browserLastNonEmptyArgValue(normalizedArgs, browserLangArg, browserAliasmodeLocaleArg)
	}

	acceptLanguage := browserLastNonEmptyArgValue(normalizedArgs, browserAcceptLangArg)
	if acceptLanguage == "" && language != "" {
		acceptLanguage = buildAcceptLanguage(language)
	}

	var timezone string
	if hasExplicitEngine && normalizedEngine == browser.CoreEngineVanillaChromium {
		timezone = ""
	} else if hasExplicitEngine && normalizedEngine == browser.CoreEngineFingerprintChromium {
		timezone = browserLastArgValue(normalizedArgs, browserTimezoneArg)
	} else {
		timezone = browserLastArgValue(normalizedArgs, browserTimezoneArg, browserAliasmodeTimezoneArg)
	}
	if strings.EqualFold(timezone, "system") || strings.EqualFold(timezone, "local") {
		timezone = ""
	}

	webrtcPolicy := resolveBrowserWebRTCPolicyForEngine(normalizedArgs, engineType)

	if hasExplicitEngine && normalizedEngine == browser.CoreEngineVanillaChromium {
		return BrowserFingerprintExpectedInfo{
			Language:          language,
			AcceptLanguage:    acceptLanguage,
			WindowSize:        browserLastNonEmptyArgValue(normalizedArgs, "--window-size"),
			DeviceScaleFactor: browserLastNonEmptyArgValue(normalizedArgs, "--force-device-scale-factor"),
			WebRTCPolicy:      webrtcPolicy,
		}
	}

	disableSpoofing := browserLastNonEmptyArgValue(normalizedArgs, "--disable-spoofing")
	gpuHost := hasLaunchArgFlag(normalizedArgs, "--fingerprint-gpu-host")
	if gpuHost {
		items := splitCSV(disableSpoofing)
		if !hasStringValue(items, "gpu") {
			items = append(items, "gpu")
		}
		disableSpoofing = strings.Join(items, ",")
	}

	webrtcUDPMode := ""
	if !hasExplicitEngine || normalizedEngine == browser.CoreEngineAliasmodeChromium {
		rawUDP := strings.ToLower(strings.TrimSpace(browserLastArgValue(normalizedArgs, "--fingerprint-webrtc-udp")))
		switch rawUDP {
		case "block":
			if webrtcPolicy == "" || strings.EqualFold(webrtcPolicy, "disable_non_proxied_udp") {
				webrtcUDPMode = "block"
			}
		case "direct", "allow":
			if webrtcPolicy == "" {
				webrtcUDPMode = "direct"
			}
		default:
			webrtcUDPMode = ""
		}
	}

	if hasExplicitEngine && normalizedEngine == browser.CoreEngineAliasmodeChromium {
		aliasDisableSpoofing := ""
		if gpuHost || hasStringValue(splitCSV(disableSpoofing), "gpu") {
			aliasDisableSpoofing = "gpu"
		}
		return BrowserFingerprintExpectedInfo{
			Language:          language,
			AcceptLanguage:    acceptLanguage,
			Timezone:          timezone,
			WindowSize:        browserLastNonEmptyArgValue(normalizedArgs, "--window-size"),
			DeviceScaleFactor: browserLastNonEmptyArgValue(normalizedArgs, "--force-device-scale-factor"),
			Seed:              browserLastNonEmptyArgValue(normalizedArgs, "--fingerprint"),
			DisableSpoofing:   aliasDisableSpoofing,
			GPUHost:           gpuHost || aliasDisableSpoofing == "gpu",
			WebRTCPolicy:      webrtcPolicy,
			WebRTCUDPMode:     webrtcUDPMode,
		}
	}

	return BrowserFingerprintExpectedInfo{
		Language:            language,
		AcceptLanguage:      acceptLanguage,
		Timezone:            timezone,
		HardwareConcurrency: browserLastNonEmptyArgValue(normalizedArgs, "--fingerprint-hardware-concurrency"),
		WindowSize:          browserLastNonEmptyArgValue(normalizedArgs, "--window-size"),
		DeviceScaleFactor:   browserLastNonEmptyArgValue(normalizedArgs, "--force-device-scale-factor"),
		Brand:               browserLastNonEmptyArgValue(normalizedArgs, "--fingerprint-brand"),
		BrandVersion:        browserLastNonEmptyArgValue(normalizedArgs, "--fingerprint-brand-version"),
		Platform:            browserLastNonEmptyArgValue(normalizedArgs, "--fingerprint-platform"),
		PlatformVersion:     browserLastNonEmptyArgValue(normalizedArgs, "--fingerprint-platform-version"),
		Seed:                browserLastNonEmptyArgValue(normalizedArgs, "--fingerprint"),
		DisableSpoofing:     disableSpoofing,
		GPUHost:             gpuHost,
		WebRTCPolicy:        webrtcPolicy,
		WebRTCUDPMode:       webrtcUDPMode,
		CanvasNoise:         browserFingerprintExpectedSwitch(normalizedArgs, "--fingerprinting-canvas-image-data-noise", "--fingerprint-canvas-noise"),
		ClientRectsNoise:    browserFingerprintExpectedSwitch(normalizedArgs, "--fingerprinting-client-rects-noise", "--fingerprint-client-rects-noise"),
	}
}

func browserFingerprintExpectedSwitch(args []string, flagKey string, valueKey string) string {
	flagIndex := browserLastArgIndexWithKey(args, flagKey)
	valueIndex := browserLastArgIndexWithKey(args, valueKey)
	if flagIndex < 0 && valueIndex < 0 {
		return ""
	}
	if flagIndex > valueIndex {
		if browserFingerprintArgEnabled(args[flagIndex]) {
			return "1"
		}
		return ""
	}
	if browserFingerprintArgEnabled(args[valueIndex]) {
		return "1"
	}
	return ""
}

func browserLastArgIndexWithKey(args []string, key string) int {
	key = strings.ToLower(strings.TrimSpace(key))
	for index := len(args) - 1; index >= 0; index-- {
		arg := strings.TrimSpace(args[index])
		if browserFingerprintArgKey(arg) == key {
			return index
		}
	}
	return -1
}
