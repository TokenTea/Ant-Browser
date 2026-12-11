package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/logger"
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
		StartURLs:            normalizeNonEmptyStrings(startURLs),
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

func (a *App) resolveBrowserStartProfile(input browserStartInput) (*BrowserProfile, bool, error) {
	log := logger.New("Browser")

	profile, exists := a.browserMgr.Profiles[input.ProfileID]
	if !exists {
		err := fmt.Errorf("实例启动失败：未找到实例配置（ID=%s）。请刷新列表后重试。", input.ProfileID)
		log.Error("实例不存在", logger.F("profile_id", input.ProfileID), logger.F("reason", err.Error()))
		return nil, false, err
	}
	a.ensureProfileLaunchCode(profile)

	if !profile.Running {
		return profile, false, nil
	}

	if !isBrowserProfileLive(profile, a.browserMgr.BrowserProcesses[input.ProfileID]) {
		log.Info("检测到实例运行状态已失效，准备重新启动",
			logger.F("profile_id", input.ProfileID),
			logger.F("pid", profile.Pid),
		)
		a.markProfileStoppedLocked(input.ProfileID, profile)
		return profile, false, nil
	}

	if len(normalizeNonEmptyStrings(input.StartURLs)) == 0 && len(normalizeNonEmptyStrings(input.ExtraLaunchArgs)) == 0 {
		a.emitBrowserInstanceStarted(profile, true)
		return profile, true, nil
	}

	fingerprintExpectedArgs := a.fingerprintCheckExpectedArgsForRunningProfile(profile, input.ExtraLaunchArgs)
	resolvedStartURLs := a.resolveFingerprintCheckStartURLsForExpectedArgsAndProfile(profile.ProfileId, fingerprintExpectedArgs, profile, input.StartURLs)
	if err := a.openBrowserTabForRunningProfile(profile, input.ExtraLaunchArgs, resolvedStartURLs); err != nil {
		startErr := fmt.Errorf("实例已在运行，但新标签打开失败：%w", err)
		log.Error("运行中实例新标签打开失败",
			logger.F("profile_id", input.ProfileID),
			logger.F("error", err.Error()),
			logger.F("reason", startErr.Error()),
		)
		profile.LastError = startErr.Error()
		return profile, true, startErr
	}

	a.emitBrowserInstanceStarted(profile, true)
	return profile, true, nil
}

func (a *App) prepareBrowserStartPlan(input browserStartInput, profile *BrowserProfile) (*browserStartPlan, error) {
	bookmarks := a.BookmarkList()
	sanitizedProfileLaunchArgs, sanitizedExtraLaunchArgs, fingerprintLaunchArgs, chromeBinaryPath, userDataDir, err := a.prepareBrowserLaunchContext(input, profile, bookmarks)
	if err != nil {
		return nil, err
	}

	effectiveProxy, acquiredProxyBridge, releaseProxyBridge, err := a.resolveBrowserStartProxy(input, profile)
	if err != nil {
		return nil, err
	}

	restoreLastSession := profileRestoreLastSession(profile, a.config)
	fingerprintExpectedArgs := combineFingerprintExpectedArgs(fingerprintLaunchArgs, sanitizedProfileLaunchArgs, sanitizedExtraLaunchArgs)
	defaultStartURLs := a.resolveFingerprintCheckStartURLsForExpectedArgsAndProfile(profile.ProfileId, fingerprintExpectedArgs, profile, mergeStartURLs(browserDefaultStartURLs(a.config), bookmarkStartURLs(bookmarks)))
	startURLs := a.resolveFingerprintCheckStartURLsForExpectedArgsAndProfile(profile.ProfileId, fingerprintExpectedArgs, profile, input.StartURLs)
	launchTargets := resolveConfiguredStartTargets(startURLs, defaultStartURLs, input.SkipDefaultStartURLs)

	// 插件通过启动参数加载未打包目录：只对本次启动生效，不写注册表、
	// 不写 Chrome 的 Secure Preferences，宿主机与其他实例都不受影响。
	extensionPaths := a.browserMgr.ProfileExtensionLoadPaths(profile)
	instanceArgs := buildBrowserLaunchArgs(userDataDir, effectiveProxy, fingerprintLaunchArgs, sanitizedProfileLaunchArgs, sanitizedExtraLaunchArgs, extensionPaths, launchTargets, restoreLastSession)

	return &browserStartPlan{
		profile:             profile,
		chromeBinaryPath:    chromeBinaryPath,
		userDataDir:         userDataDir,
		args:                instanceArgs,
		effectiveProxy:      effectiveProxy,
		acquiredProxyBridge: acquiredProxyBridge,
		releaseProxyBridge:  releaseProxyBridge,
	}, nil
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
	return a.fingerprintCheckExpectedArgsFromLockedProfile(profile)
}

func (a *App) prepareBrowserLaunchContext(input browserStartInput, profile *BrowserProfile, bookmarks []BrowserBookmark) ([]string, []string, []string, string, string, error) {
	log := logger.New("Browser")

	sanitizedProfileLaunchArgs, managedProfileArgs := sanitizeManagedLaunchArgs(profile.LaunchArgs)
	sanitizedExtraLaunchArgs, managedExtraArgs := sanitizeManagedLaunchArgs(input.ExtraLaunchArgs)
	logManagedLaunchArgOverrides(log, input.ProfileID, "profile.launchArgs", managedProfileArgs)
	logManagedLaunchArgOverrides(log, input.ProfileID, "start.extraLaunchArgs", managedExtraArgs)

	proxyChanged, proxyNotice, proxyErr := a.browserMgr.ApplyDefaults(profile)
	if proxyChanged {
		_ = a.browserMgr.SaveProfiles()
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
		return nil, nil, nil, "", "", startErr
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
		return nil, nil, nil, "", "", startErr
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
		return nil, nil, nil, "", "", startErr
	}

	fingerprintLaunchArgs := a.buildBrowserFingerprintCapabilityReport(input.ProfileID, profile.CoreId, profile.FingerprintArgs).LaunchArgs
	fingerprintExpectedArgs := combineFingerprintExpectedArgs(fingerprintLaunchArgs, sanitizedProfileLaunchArgs, sanitizedExtraLaunchArgs)
	runtimeBookmarks, fingerprintBookmarkURL, bookmarkErr := a.runtimeBookmarksForProfileExpectedArgsAndProfile(profile.ProfileId, fingerprintExpectedArgs, profile, bookmarks)
	if bookmarkErr != nil {
		log.Error("指纹检测书签生成失败", logger.F("profile_id", input.ProfileID), logger.F("error", bookmarkErr.Error()))
		runtimeBookmarks = bookmarks
	}
	if fingerprintBookmarkURL != "" {
		if _, err := browser.ReplaceBookmarkURL(userDataDir, fingerprintCheckBookmarkURL, fingerprintBookmarkURL); err != nil {
			log.Warn("旧指纹检测书签更新失败", logger.F("profile_id", input.ProfileID), logger.F("error", err.Error()))
		}
	}
	if err := browser.EnsureDefaultBookmarks(userDataDir, runtimeBookmarks); err != nil {
		log.Error("默认书签写入失败", logger.F("error", err.Error()))
	}
	if err := writeBrowserLanguagePreferences(userDataDir, fingerprintLaunchArgs); err != nil {
		log.Error("浏览器语言偏好写入失败", logger.F("profile_id", input.ProfileID), logger.F("error", err.Error()))
	}

	// 同一用户数据目录存在残留浏览器进程时，后续启动会被 Chrome 单实例机制交接，启动前先清理。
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

	if !profileRestoreLastSession(profile, a.config) {
		if err := clearBrowserSessionRestoreData(userDataDir); err != nil {
			if terminated, terminateErr := terminateBrowserProcessesByUserDataDir(userDataDir, 5*time.Second); terminateErr == nil && terminated {
				log.Warn("会话缓存被旧浏览器进程占用，已结束占用进程并重试清理",
					logger.F("profile_id", input.ProfileID),
					logger.F("user_data_dir", userDataDir),
				)
				if retryErr := clearBrowserSessionRestoreData(userDataDir); retryErr == nil {
					return sanitizedProfileLaunchArgs, sanitizedExtraLaunchArgs, fingerprintLaunchArgs, chromeBinaryPath, userDataDir, nil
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
			return nil, nil, nil, "", "", startErr
		}
	}

	return sanitizedProfileLaunchArgs, sanitizedExtraLaunchArgs, fingerprintLaunchArgs, chromeBinaryPath, userDataDir, nil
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
			args = append(args, "--proxy-bypass-list=localhost;127.0.0.1;[::1];<local>")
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
