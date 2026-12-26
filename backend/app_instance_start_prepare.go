package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/fingerprintcheck"
	"ant-chrome/backend/internal/logger"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type browserStartInput struct {
	ProfileID            string
	ExtraLaunchArgs      []string
	StartURLs            []string
	SkipDefaultStartURLs bool
	PreferVisibleWindow  bool
	ForceDirectProxy     bool
	TemporaryProxyID     string
	TemporaryProxyConfig string
}

type browserStartPlan struct {
	profile             *BrowserProfile
	chromeBinaryPath    string
	userDataDir         string
	args                []string
	effectiveProxy      string
	acquiredProxyBridge profileProxyBridgeRef
	releaseProxyBridge  bool
}

var clearBrowserSessionRestoreData = browser.ClearSessionRestoreData

func newBrowserStartInput(profileID string, extraLaunchArgs []string, startURLs []string, skipDefaultStartURLs bool, preferVisibleWindow bool, forceDirectProxy bool, proxyID string, proxyConfig string) browserStartInput {
	normalizedExtraLaunchArgs := normalizeNonEmptyStrings(extraLaunchArgs)

	return browserStartInput{
		ProfileID:            profileID,
		ExtraLaunchArgs:      normalizedExtraLaunchArgs,
		StartURLs:            sanitizeLaunchTargetURLs(startURLs),
		SkipDefaultStartURLs: skipDefaultStartURLs,
		PreferVisibleWindow:  preferVisibleWindow,
		ForceDirectProxy:     forceDirectProxy,
		TemporaryProxyID:     strings.TrimSpace(proxyID),
		TemporaryProxyConfig: strings.TrimSpace(proxyConfig),
	}
}

func (input browserStartInput) hasTemporaryProxy() bool {
	return strings.TrimSpace(input.TemporaryProxyID) != "" || strings.TrimSpace(input.TemporaryProxyConfig) != ""
}

func (plan *browserStartPlan) releaseBridgeIfNeeded(a *App) {
	if plan == nil || a == nil {
		return
	}
	if plan.releaseProxyBridge {
		a.releaseProxyBridgeRef(plan.acquiredProxyBridge)
	}
}

func (a *App) resolveBrowserStartProfilePhase(input browserStartInput) (*BrowserProfile, *BrowserProfile, bool, error) {
	log := logger.New("Browser")

	a.browserMgr.Mutex.Lock()
	if !a.browserInstanceStartAllowed() {
		a.browserMgr.Mutex.Unlock()
		return nil, nil, false, errBrowserStartRuntimeStopped
	}

	profile, exists := a.browserMgr.Profiles[input.ProfileID]
	if !exists {
		a.browserMgr.Mutex.Unlock()
		err := fmt.Errorf("实例启动失败：未找到实例配置（ID=%s）。请刷新列表后重试。", input.ProfileID)
		log.Error("实例不存在", logger.F("profile_id", input.ProfileID), logger.F("reason", err.Error()))
		return nil, nil, false, err
	}

	if profile.Running {
		if isBrowserProfileLive(profile, a.browserMgr.BrowserProcesses[input.ProfileID]) {
			if len(normalizeNonEmptyStrings(input.StartURLs)) == 0 && len(normalizeNonEmptyStrings(input.ExtraLaunchArgs)) == 0 {
				snapshot := copyBrowserProfileSnapshot(profile)
				a.browserMgr.Mutex.Unlock()
				a.emitBrowserInstanceStarted(snapshot, true)
				return nil, snapshot, true, nil
			}

			snapshot := copyBrowserProfileSnapshot(profile)
			trackedBinaryPath := a.runningBrowserBinaryPathLocked(profile.ProfileId)
			a.browserMgr.Mutex.Unlock()

			fingerprintExpectedArgs := a.fingerprintCheckExpectedArgsForRunningProfile(snapshot, input.ExtraLaunchArgs)
			resolvedStartURLs := a.resolveFingerprintCheckStartURLsForExpectedArgsAndProfileWithRuntime(snapshot.ProfileId, fingerprintExpectedArgs, snapshot, input.StartURLs, nil, fingerprintCheckRuntimeProxy{RunningBinaryPath: trackedBinaryPath})
			if err := a.openBrowserTabForRunningProfile(snapshot, input.ExtraLaunchArgs, resolvedStartURLs); err != nil {
				if errors.Is(err, errProfileNotRunningForHandoff) {
					log.Info("运行中实例在交接瞬间已退出，切换为完整冷启动", logger.F("profile_id", input.ProfileID))
					a.browserMgr.Mutex.Lock()
					liveProfile, stillExists := a.browserMgr.Profiles[input.ProfileID]
					if !stillExists || liveProfile == nil {
						a.browserMgr.Mutex.Unlock()
						return nil, nil, false, fmt.Errorf("实例启动失败：未找到实例配置（ID=%s）。", input.ProfileID)
					}
					workProfile := copyBrowserProfileSnapshot(liveProfile)
					a.browserMgr.Mutex.Unlock()
					return workProfile, nil, false, nil
				}
				startErr := fmt.Errorf("实例已在运行，但新标签打开失败：%w", err)
				log.Error("运行中实例新标签打开失败",
					logger.F("profile_id", input.ProfileID),
					logger.F("error", err.Error()),
					logger.F("reason", startErr.Error()),
				)
				snapshot.LastError = startErr.Error()
				if synced := a.syncBrowserStartErrorToLiveProfile(input.ProfileID, snapshot); synced != nil {
					snapshot = synced
				}
				return nil, snapshot, true, startErr
			}

			a.emitBrowserInstanceStarted(snapshot, true)
			return nil, snapshot, true, nil
		}

		log.Info("检测到实例运行状态已失效，准备重新启动",
			logger.F("profile_id", input.ProfileID),
			logger.F("pid", profile.Pid),
		)
		a.markProfileStoppedLocked(input.ProfileID, profile)
	}

	workProfile := copyBrowserProfileSnapshot(profile)
	a.browserMgr.Mutex.Unlock()
	return workProfile, nil, false, nil
}

func copyBrowserProfileMetadataFields(dst, src *BrowserProfile) {
	if dst == nil || src == nil {
		return
	}
	dst.UserDataDir = src.UserDataDir
	dst.CoreId = src.CoreId
	dst.FingerprintArgs = append([]string{}, src.FingerprintArgs...)
	dst.LaunchArgs = append([]string{}, src.LaunchArgs...)
	dst.ProxyMode = src.ProxyMode
	dst.ProxyId = src.ProxyId
	dst.ProxyConfig = src.ProxyConfig
	dst.ProxyGroupName = src.ProxyGroupName
	dst.ProxyBindSourceID = src.ProxyBindSourceID
	dst.ProxyBindSourceURL = src.ProxyBindSourceURL
	dst.ProxyBindName = src.ProxyBindName
	dst.ProxyBindUpdatedAt = src.ProxyBindUpdatedAt
	dst.ProxyBindError = src.ProxyBindError
	dst.RuntimeWarning = src.RuntimeWarning
	dst.LastError = src.LastError
}

func (a *App) syncBrowserStartErrorToLiveProfile(profileID string, workProfile *BrowserProfile) *BrowserProfile {
	if a == nil || a.browserMgr == nil || workProfile == nil {
		return workProfile
	}
	a.browserMgr.Mutex.Lock()
	defer a.browserMgr.Mutex.Unlock()
	liveProfile, exists := a.browserMgr.Profiles[profileID]
	if !exists || liveProfile == nil {
		return nil
	}
	copyBrowserProfileMetadataFields(liveProfile, workProfile)
	return copyBrowserProfileSnapshot(liveProfile)
}

func (a *App) prepareBrowserStartPlan(input browserStartInput, profile *BrowserProfile) (*browserStartPlan, error) {
	bookmarks := a.BookmarkList()
	proxies := a.getLatestProxies()
	launchCtx, err := a.prepareBrowserLaunchContext(input, profile, bookmarks, proxies)
	if err != nil {
		return nil, err
	}

	effectiveProxy, acquiredProxyBridge, releaseProxyBridge, err := a.resolveBrowserStartProxyForEngine(input, profile, proxies, launchCtx.engineType)
	if err != nil {
		return nil, err
	}

	resolvedProxyID, resolvedProxyConfig := resolveStartPlanProxyTarget(input, profile, acquiredProxyBridge, proxies)

	hostDisplayScale := 1.0
	if a.browserAutoSyncDisplayScale() {
		hostDisplayScale = hostDisplayScaleFactor()
	}
	fingerprintLaunchArgs := append([]string{}, launchCtx.fingerprintLaunchArgs...)
	driver := resolveBrowserKernelDriver(launchCtx.engineType)
	driverExtraArgs := driver.ExtraRuntimeArgs(browserKernelDriverRuntimeContext{
		EffectiveProxy:        effectiveProxy,
		ResolvedProxyConfig:   resolvedProxyConfig,
		Proxies:               proxies,
		FingerprintLaunchArgs: fingerprintLaunchArgs,
		ProfileLaunchArgs:     launchCtx.sanitizedProfileLaunchArgs,
		ExtraLaunchArgs:       launchCtx.sanitizedExtraLaunchArgs,
		HostDisplayScale:      hostDisplayScale,
	})
	if len(driverExtraArgs) > 0 {
		fingerprintLaunchArgs = append(fingerprintLaunchArgs, driverExtraArgs...)
	}

	configuredDefaultStartURLs, defaultRestoreLastSession := a.snapshotBrowserLaunchDefaults()
	restoreLastSession := profileRestoreLastSessionWithDefault(profile, defaultRestoreLastSession)
	fingerprintExpectedArgs := combineFingerprintExpectedArgs(fingerprintLaunchArgs, launchCtx.sanitizedProfileLaunchArgs, launchCtx.sanitizedExtraLaunchArgs)
	if consistencyWarning := a.evaluateBrowserStartConsistencyForEngine(profile, fingerprintExpectedArgs, effectiveProxy, resolvedProxyID, resolvedProxyConfig, proxies, launchCtx.engineType); consistencyWarning != "" {
		logger.New("Browser").Warn("实例启动一致性提醒",
			logger.F("profile_id", profile.ProfileId),
			logger.F("proxy_id", resolvedProxyID),
			logger.F("engine_type", launchCtx.engineType),
			logger.F("warning", consistencyWarning),
		)
		profile.RuntimeWarning = joinBrowserStartWarnings(profile.RuntimeWarning, consistencyWarning)
	}
	runtimeProxy := fingerprintCheckRuntimeProxy{
		EffectiveProxy:      effectiveProxy,
		ResolvedProxyID:     resolvedProxyID,
		ResolvedProxyConfig: resolvedProxyConfig,
		ForceDirect:         input.ForceDirectProxy,
		Temporary:           input.hasTemporaryProxy(),
		RunningBinaryPath:   launchCtx.chromeBinaryPath,
	}
	defaultStartURLs := a.resolveFingerprintCheckStartURLsForExpectedArgsAndProfileWithRuntime(profile.ProfileId, fingerprintExpectedArgs, profile, mergeStartURLs(configuredDefaultStartURLs, bookmarkStartURLs(bookmarks)), proxies, runtimeProxy)
	startURLs := a.resolveFingerprintCheckStartURLsForExpectedArgsAndProfileWithRuntime(profile.ProfileId, fingerprintExpectedArgs, profile, input.StartURLs, proxies, runtimeProxy)
	launchTargets := resolveConfiguredStartTargets(startURLs, defaultStartURLs, input.SkipDefaultStartURLs)

	// 插件通过启动参数加载未打包目录：只对本次启动生效，不写注册表、
	// 不写 Chrome 的 Secure Preferences，宿主机与其他实例都不受影响。
	extensionPaths := a.browserMgr.ProfileExtensionLoadPaths(profile)
	instanceArgs := buildBrowserLaunchArgs(launchCtx.userDataDir, effectiveProxy, fingerprintLaunchArgs, launchCtx.sanitizedProfileLaunchArgs, launchCtx.sanitizedExtraLaunchArgs, extensionPaths, launchTargets, restoreLastSession)

	return &browserStartPlan{
		profile:             profile,
		chromeBinaryPath:    launchCtx.chromeBinaryPath,
		userDataDir:         launchCtx.userDataDir,
		args:                instanceArgs,
		effectiveProxy:      effectiveProxy,
		acquiredProxyBridge: acquiredProxyBridge,
		releaseProxyBridge:  releaseProxyBridge,
	}, nil
}

// resolveStartPlanProxyTarget resolves effective proxy ID and config by strict launch-override priority.
func resolveStartPlanProxyTarget(input browserStartInput, profile *BrowserProfile, acquiredProxyBridge profileProxyBridgeRef, proxies []BrowserProxy) (string, string) {
	lookupProxyConfig := func(proxyID string) string {
		for _, item := range proxies {
			if strings.EqualFold(strings.TrimSpace(item.ProxyId), proxyID) {
				return strings.TrimSpace(item.ProxyConfig)
			}
		}
		return ""
	}

	// 1) Force direct proxy override.
	if input.ForceDirectProxy {
		return temporaryDirectProxyID, "direct://"
	}
	// 2) Temporary proxy ID override.
	if tempID := strings.TrimSpace(input.TemporaryProxyID); tempID != "" {
		if strings.EqualFold(tempID, temporaryDirectProxyID) {
			return temporaryDirectProxyID, "direct://"
		}
		return tempID, lookupProxyConfig(tempID)
	}
	// 3) Temporary proxy config override.
	if tempCfg := strings.TrimSpace(input.TemporaryProxyConfig); tempCfg != "" {
		return "", tempCfg
	}
	// 4) Bridge-acquired proxy ID (e.g. dynamic proxy mode).
	if bridgeID := strings.TrimSpace(acquiredProxyBridge.ProxyID); bridgeID != "" {
		if strings.EqualFold(bridgeID, temporaryDirectProxyID) {
			return temporaryDirectProxyID, "direct://"
		}
		return bridgeID, lookupProxyConfig(bridgeID)
	}
	// 5) Persisted profile.ProxyId, falling back to snapshot profile.ProxyConfig if absent from pool.
	if profile != nil {
		if profileProxyID := strings.TrimSpace(profile.ProxyId); profileProxyID != "" {
			if strings.EqualFold(profileProxyID, temporaryDirectProxyID) {
				return temporaryDirectProxyID, "direct://"
			}
			cfg := lookupProxyConfig(profileProxyID)
			if cfg == "" {
				cfg = strings.TrimSpace(profile.ProxyConfig)
			}
			return profileProxyID, cfg
		}
		// 6) Persisted profile.ProxyConfig.
		return "", strings.TrimSpace(profile.ProxyConfig)
	}
	return "", ""
}

// joinBrowserStartWarnings 合并启动阶段的多条提示，空值自动跳过。
func joinBrowserStartWarnings(parts ...string) string {
	joined := make([]string, 0, len(parts))
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			joined = append(joined, trimmed)
		}
	}
	return strings.Join(joined, "；")
}

func joinBrowserStartExtensionWarnings(warnings []error) string {
	if len(warnings) == 0 {
		return ""
	}
	parts := make([]string, 0, len(warnings))
	for _, warning := range warnings {
		if warning == nil {
			continue
		}
		parts = append(parts, strings.TrimSpace(warning.Error()))
	}
	joined := strings.Join(parts, "；")
	if len(joined) > 500 {
		joined = joined[:500] + "…"
	}
	return joined
}

func (a *App) fingerprintCheckExpectedArgsForRunningProfile(profile *BrowserProfile, _ []string) []string {
	return a.fingerprintCheckExpectedArgsFromProfile(profile)
}

type browserLaunchContextResult struct {
	sanitizedProfileLaunchArgs []string
	sanitizedExtraLaunchArgs   []string
	fingerprintLaunchArgs      []string
	chromeBinaryPath           string
	userDataDir                string
	engineType                 string
}

func (a *App) prepareBrowserLaunchContext(input browserStartInput, profile *BrowserProfile, bookmarks []BrowserBookmark, proxies []BrowserProxy) (browserLaunchContextResult, error) {
	log := logger.New("Browser")

	sanitizedFingerprintArgs, managedFingerprintArgs := sanitizeManagedLaunchArgs(profile.FingerprintArgs)
	sanitizedProfileLaunchArgs, managedProfileArgs := sanitizeManagedLaunchArgs(profile.LaunchArgs)
	sanitizedExtraLaunchArgs, managedExtraArgs := sanitizeManagedLaunchArgs(input.ExtraLaunchArgs)
	profile.FingerprintArgs = sanitizedFingerprintArgs
	logManagedLaunchArgOverrides(log, input.ProfileID, "profile.fingerprintArgs", managedFingerprintArgs)
	logManagedLaunchArgOverrides(log, input.ProfileID, "profile.launchArgs", managedProfileArgs)
	logManagedLaunchArgOverrides(log, input.ProfileID, "start.extraLaunchArgs", managedExtraArgs)

	proxyChanged, proxyNotice, proxyErr := a.browserMgr.ApplyDefaultsWithPool(profile, proxies)
	if proxyChanged {
		a.browserMgr.Mutex.Lock()
		if liveProfile, exists := a.browserMgr.Profiles[input.ProfileID]; exists && liveProfile != nil {
			copyBrowserProfileMetadataFields(liveProfile, profile)
		}
		a.browserMgr.Mutex.Unlock()
		if err := a.browserMgr.SaveProfile(copyBrowserProfileSnapshot(profile)); err != nil {
			log.Warn("持久化启动期代理自愈结果失败",
				logger.F("profile_id", input.ProfileID),
				logger.F("error", err),
			)
		}
	}
	// 代理绑定被自动修正（按快照找回节点 / 改用配置快照）时必须让用户看见，
	// 由 execute 阶段并入 RuntimeWarning 返回给前端。
	if proxyNotice != "" {
		profile.RuntimeWarning = proxyNotice
	}
	if proxyErr != nil {
		startErr := fmt.Errorf("实例启动失败：%w", proxyErr)
		log.Error("代理绑定不可用",
			logger.F("profile_id", input.ProfileID),
			logger.F("proxy_id", profile.ProxyId),
			logger.F("error", proxyErr.Error()),
			logger.F("reason", startErr.Error()),
		)
		profile.LastError = startErr.Error()
		return browserLaunchContextResult{}, startErr
	}

	chromeBinaryPath, err := a.browserMgr.ResolveChromeBinary(profile)
	if err != nil {
		startErr := fmt.Errorf("实例启动失败：%w", err)
		log.Error("内核路径解析失败",
			logger.F("profile_id", input.ProfileID),
			logger.F("error", err.Error()),
			logger.F("reason", startErr.Error()),
		)
		profile.LastError = startErr.Error()
		return browserLaunchContextResult{}, startErr
	}

	userDataDir := a.browserMgr.ResolveUserDataDir(profile)
	if err := os.MkdirAll(userDataDir, 0o755); err != nil {
		startErr := fmt.Errorf("实例启动失败：无法创建用户数据目录 %s。原因：%w。请检查目录权限或路径配置。", userDataDir, err)
		log.Error("用户数据目录创建失败",
			logger.F("profile_id", input.ProfileID),
			logger.F("dir", userDataDir),
			logger.F("error", err.Error()),
			logger.F("reason", startErr.Error()),
		)
		profile.LastError = startErr.Error()
		return browserLaunchContextResult{}, startErr
	}

	// 同一用户数据目录存在残留浏览器进程时，后续启动会被 Chrome 单实例机制交接；
	// 必须先结束残留进程再写入书签与语言偏好，防止退出刷盘或文件锁竞争覆盖刚写入的配置文件。
	if terminated, terminateErr := terminateBrowserUserDataOrphans(userDataDir, 5*time.Second); terminateErr != nil {
		log.Warn("清理残留浏览器进程失败",
			logger.F("profile_id", input.ProfileID),
			logger.F("user_data_dir", userDataDir),
			logger.F("error", terminateErr.Error()),
		)
	} else if terminated {
		log.Warn("检测到残留浏览器进程，已结束并重新启动实例",
			logger.F("profile_id", input.ProfileID),
			logger.F("user_data_dir", userDataDir),
		)
	}

	capabilityReport := a.buildBrowserFingerprintCapabilityReport(input.ProfileID, profile.CoreId, sanitizedFingerprintArgs)
	fingerprintLaunchArgs := capabilityReport.LaunchArgs
	fingerprintExpectedArgs := combineFingerprintExpectedArgs(fingerprintLaunchArgs, sanitizedProfileLaunchArgs, sanitizedExtraLaunchArgs)
	languageIntentArgs := combineFingerprintExpectedArgs(sanitizedFingerprintArgs, fingerprintLaunchArgs, sanitizedProfileLaunchArgs, sanitizedExtraLaunchArgs)
	runtimeBookmarks, fingerprintBookmarkURL, bookmarkErr := a.runtimeBookmarksForProfileExpectedArgsAndProfileWithPool(profile.ProfileId, fingerprintExpectedArgs, profile, bookmarks, proxies)
	if bookmarkErr != nil {
		log.Error("指纹检测书签生成失败", logger.F("profile_id", input.ProfileID), logger.F("error", bookmarkErr.Error()))
		runtimeBookmarks = bookmarks
	}
	if fingerprintBookmarkURL != "" {
		if _, err := browser.ReplaceBookmarkMatching(userDataDir, fingerprintBookmarkURL, fingerprintcheck.DefaultCheckBookmarkName, fingerprintcheck.IsLegacyCheckBookmarkURL, fingerprintcheck.IsLegacyCheckBookmarkName); err != nil {
			log.Warn("旧指纹检测书签迁移失败", logger.F("profile_id", input.ProfileID), logger.F("error", err.Error()))
		}
	}
	if err := browser.EnsureDefaultBookmarks(userDataDir, runtimeBookmarks); err != nil {
		log.Error("默认书签写入失败", logger.F("error", err.Error()))
	}
	if err := writeBrowserLanguagePreferencesForEngine(userDataDir, languageIntentArgs, capabilityReport.EngineType); err != nil {
		log.Error("浏览器语言偏好写入失败", logger.F("profile_id", input.ProfileID), logger.F("error", err.Error()))
	}

	result := browserLaunchContextResult{
		sanitizedProfileLaunchArgs: sanitizedProfileLaunchArgs,
		sanitizedExtraLaunchArgs:   sanitizedExtraLaunchArgs,
		fingerprintLaunchArgs:      fingerprintLaunchArgs,
		chromeBinaryPath:           chromeBinaryPath,
		userDataDir:                userDataDir,
		engineType:                 capabilityReport.EngineType,
	}

	_, defaultRestoreLastSession := a.snapshotBrowserLaunchDefaults()
	if !profileRestoreLastSessionWithDefault(profile, defaultRestoreLastSession) {
		if err := clearBrowserSessionRestoreData(userDataDir); err != nil {
			if terminated, terminateErr := terminateBrowserProcessesByUserDataDir(userDataDir, 5*time.Second); terminateErr == nil && terminated {
				log.Warn("会话缓存被旧浏览器进程占用，已结束占用进程并重试清理",
					logger.F("profile_id", input.ProfileID),
					logger.F("user_data_dir", userDataDir),
				)
				if retryErr := clearBrowserSessionRestoreData(userDataDir); retryErr == nil {
					return result, nil
				} else {
					err = retryErr
				}
			} else if terminateErr != nil {
				log.Warn("会话缓存清理失败后尝试结束占用进程失败",
					logger.F("profile_id", input.ProfileID),
					logger.F("user_data_dir", userDataDir),
					logger.F("error", terminateErr.Error()),
				)
			}
			sessionDir := filepath.Join(userDataDir, "Default", "Sessions")
			startErr := fmt.Errorf("实例启动失败：无法清理上次会话缓存 %s。原因：%w。请关闭占用该目录的浏览器进程后重试。", sessionDir, err)
			log.Error("会话恢复缓存清理失败",
				logger.F("profile_id", input.ProfileID),
				logger.F("dir", sessionDir),
				logger.F("error", err.Error()),
				logger.F("reason", startErr.Error()),
			)
			profile.LastError = startErr.Error()
			return browserLaunchContextResult{}, startErr
		}
	}

	return result, nil
}

func buildBrowserLaunchArgs(userDataDir string, effectiveProxy string, fingerprintLaunchArgs []string, sanitizedProfileLaunchArgs []string, sanitizedExtraLaunchArgs []string, extensionPaths []string, launchTargets []string, restoreLastSession bool) []string {
	args := []string{
		fmt.Sprintf("--user-data-dir=%s", userDataDir),
		"--disable-session-crashed-bubble",
	}
	if restoreLastSession {
		args = append(args, "--restore-last-session")
	}
	if len(extensionPaths) > 0 {
		args = append(args, "--load-extension="+strings.Join(extensionPaths, ","))
	}

	if effectiveProxy == "direct://" {
		args = append(args, "--no-proxy-server")
	} else if effectiveProxy != "" {
		args = append(args, fmt.Sprintf("--proxy-server=%s", effectiveProxy))
		if !hasLaunchArgFlag(sanitizedProfileLaunchArgs, "--proxy-bypass-list") && !hasLaunchArgFlag(sanitizedExtraLaunchArgs, "--proxy-bypass-list") {
			args = append(args, "--proxy-bypass-list=localhost;127.0.0.1;[::1]")
		}
	}

	args = append(args, normalizeNonEmptyStrings(fingerprintLaunchArgs)...)
	args = append(args, sanitizedProfileLaunchArgs...)
	args = append(args, sanitizedExtraLaunchArgs...)
	return browser.BuildLaunchArgs(args, launchTargets)
}

func hasLaunchArgFlag(args []string, flag string) bool {
	prefix := strings.ToLower(strings.TrimSpace(flag))
	if prefix == "" {
		return false
	}
	for _, arg := range args {
		trimmed := strings.ToLower(strings.TrimSpace(arg))
		if trimmed == prefix || strings.HasPrefix(trimmed, prefix+"=") {
			return true
		}
	}
	return false
}
