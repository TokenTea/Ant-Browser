package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/logger"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

var errProfileNotRunningForHandoff = errors.New("目标实例已停止，无法交接打开页面")

var startBrowserWindowProcess = func(chromeBinaryPath string, args []string) (*exec.Cmd, error) {
	cmd := exec.Command(chromeBinaryPath, args...)
	cmd.Dir = filepath.Dir(chromeBinaryPath)
	cmd.Env = buildSanitizedBrowserProcessEnv(os.Environ())
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	return cmd, nil
}

func normalizeNonEmptyStrings(items []string) []string {
	if len(items) == 0 {
		return nil
	}
	out := make([]string, 0, len(items))
	for _, item := range items {
		value := strings.TrimSpace(item)
		if value != "" {
			out = append(out, value)
		}
	}
	return out
}

func browserDefaultStartURLs(cfg *config.Config) []string {
	if cfg != nil && cfg.Browser.DefaultStartURLs != nil {
		return sanitizeLaunchTargetURLs(cfg.Browser.DefaultStartURLs)
	}
	return sanitizeLaunchTargetURLs(config.DefaultBrowserStartURLs())
}

func (a *App) snapshotBrowserLaunchDefaults() ([]string, bool) {
	if a == nil || a.config == nil {
		return browserDefaultStartURLs(nil), browserRestoreLastSession(nil)
	}
	unlock := config.LockConfigWrite()
	defer unlock()
	return browserDefaultStartURLs(a.config), browserRestoreLastSession(a.config)
}

func (a *App) browserAutoSyncDisplayScale() bool {
	if a == nil || a.config == nil {
		return true
	}
	unlock := config.LockConfigWrite()
	defer unlock()
	return a.config.Browser.AutoSyncDisplayScaleEnabled()
}

func (a *App) browserDefaultStartURLs() []string {
	configured, _ := a.snapshotBrowserLaunchDefaults()
	return mergeStartURLs(configured, bookmarkStartURLs(a.BookmarkList()))
}

func bookmarkStartURLs(bookmarks []BrowserBookmark) []string {
	if len(bookmarks) == 0 {
		return nil
	}
	urls := make([]string, 0, len(bookmarks))
	for _, bookmark := range bookmarks {
		if bookmark.OpenOnStart {
			urls = append(urls, bookmark.URL)
		}
	}
	return sanitizeLaunchTargetURLs(urls)
}

func mergeStartURLs(groups ...[]string) []string {
	seen := map[string]struct{}{}
	out := []string{}
	for _, group := range groups {
		for _, item := range normalizeNonEmptyStrings(group) {
			key := strings.ToLower(item)
			if _, ok := seen[key]; ok {
				continue
			}
			seen[key] = struct{}{}
			out = append(out, item)
		}
	}
	return out
}

func browserRestoreLastSession(cfg *config.Config) bool {
	if cfg == nil {
		return false
	}
	return cfg.Browser.RestoreLastSession
}

func profileRestoreLastSessionWithDefault(profile *BrowserProfile, defaultRestoreLastSession bool) bool {
	if profile == nil {
		return defaultRestoreLastSession
	}
	switch browser.NormalizeRestoreLastSessionMode(profile.RestoreLastSession) {
	case browser.RestoreLastSessionEnabled:
		return true
	case browser.RestoreLastSessionDisabled:
		return false
	default:
		return defaultRestoreLastSession
	}
}

func profileRestoreLastSession(profile *BrowserProfile, cfg *config.Config) bool {
	return profileRestoreLastSessionWithDefault(profile, browserRestoreLastSession(cfg))
}

func (a *App) markProfileStoppedLocked(profileId string, profile *BrowserProfile) {
	if profile == nil {
		return
	}
	delete(a.browserProcessMonitors, profileId)
	a.stopProfileWindowMarker(profileId)
	profile.WindowMarkerCode = ""
	profile.Running = false
	profile.Pid = 0
	profile.RuntimeWarning = ""
	profile.LastStopAt = time.Now().Format(time.RFC3339)
	delete(a.browserMgr.BrowserProcesses, profileId)
	delete(a.runningBrowserBinaries, profileId)
	a.releaseProfileProxyBridge(profileId)
	a.releaseInstanceLaunchSlot(profileId)
}

func (a *App) findCoreIDByBinaryPath(binaryPath string) string {
	if a == nil || a.browserMgr == nil {
		return ""
	}
	cleanedTarget := strings.TrimSpace(binaryPath)
	if cleanedTarget == "" {
		return ""
	}
	cleanedTarget = filepath.Clean(cleanedTarget)
	for _, core := range a.browserMgr.ListCores() {
		resolved, err := a.browserMgr.ResolveCoreExecutable(core)
		if err != nil {
			continue
		}
		if strings.EqualFold(filepath.Clean(resolved), cleanedTarget) {
			return core.CoreId
		}
	}
	return ""
}

func isExistingRegularFilePath(path string) bool {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return false
	}
	info, err := os.Stat(trimmed)
	return err == nil && !info.IsDir()
}

func isProtectedHandoffFlag(arg string) bool {
	trimmed := strings.TrimSpace(arg)
	if !strings.HasPrefix(trimmed, "--") {
		return false
	}
	key := trimmed
	if idx := strings.IndexByte(trimmed, '='); idx >= 0 {
		key = trimmed[:idx]
	}
	lower := strings.ToLower(key)
	switch {
	case lower == "--remote-debugging-port",
		lower == "--user-data-dir",
		lower == "--restore-last-session":
		return false
	case lower == "--proxy-server",
		lower == "--no-proxy-server",
		lower == "--proxy-bypass-list",
		lower == "--lang",
		lower == "--accept-lang",
		lower == "--timezone",
		lower == "--window-size",
		lower == "--force-device-scale-factor",
		lower == "--disable-non-proxied-udp",
		lower == "--force-webrtc-ip-handling-policy",
		lower == "--webrtc-ip-handling-policy",
		lower == "--disable-spoofing",
		lower == "--fingerprint",
		strings.HasPrefix(lower, "--fingerprint-"),
		strings.HasPrefix(lower, "--fingerprinting-"),
		strings.HasPrefix(lower, "--aliasmode-"):
		return true
	default:
		return false
	}
}

func extractHandoffProtectionArgs(lastLaunchArgs []string, userDataDir string) []string {
	args := []string{
		fmt.Sprintf("--user-data-dir=%s", userDataDir),
	}
	seen := map[string]struct{}{}
	for _, raw := range normalizeNonEmptyStrings(lastLaunchArgs) {
		if !isProtectedHandoffFlag(raw) {
			continue
		}
		lower := strings.ToLower(raw)
		if _, exists := seen[lower]; exists {
			continue
		}
		seen[lower] = struct{}{}
		args = append(args, raw)
	}
	return args
}

func hasExplicitProxyLaunchArg(args []string) bool {
	for _, raw := range args {
		lower := strings.ToLower(strings.TrimSpace(raw))
		if lower == "--no-proxy-server" || strings.HasPrefix(lower, "--proxy-server=") {
			return true
		}
	}
	return false
}

func profileRequiresNonDirectProxy(profile *BrowserProfile) bool {
	if profile == nil {
		return false
	}
	cfg := strings.TrimSpace(profile.ProxyConfig)
	if cfg != "" && !strings.EqualFold(cfg, "direct://") {
		return true
	}
	id := strings.TrimSpace(profile.ProxyId)
	return id != "" && !strings.EqualFold(id, "__direct__")
}

func (a *App) openBrowserWindowForRunningProfile(profile *BrowserProfile, extraLaunchArgs []string, startURLs []string) error {
	if profile == nil {
		return fmt.Errorf("实例配置为空")
	}

	var liveSnapshot *BrowserProfile
	var trackedBinaryPath string
	if a != nil && a.browserMgr != nil {
		a.browserMgr.Mutex.Lock()
		liveProfile, exists := a.browserMgr.Profiles[profile.ProfileId]
		if !exists || liveProfile == nil {
			a.browserMgr.Mutex.Unlock()
			return errProfileNotRunningForHandoff
		}
		if !isBrowserProfileLive(liveProfile, a.browserMgr.BrowserProcesses[profile.ProfileId]) {
			a.markProfileStoppedLocked(profile.ProfileId, liveProfile)
			a.browserMgr.Mutex.Unlock()
			return errProfileNotRunningForHandoff
		}
		liveSnapshot = copyBrowserProfileSnapshot(liveProfile)
		trackedBinaryPath = strings.TrimSpace(a.runningBrowserBinaries[profile.ProfileId])
		if trackedBinaryPath == "" {
			if trackedCmd := a.browserMgr.BrowserProcesses[profile.ProfileId]; trackedCmd != nil {
				trackedBinaryPath = strings.TrimSpace(trackedCmd.Path)
			}
		}
		a.browserMgr.Mutex.Unlock()
	} else {
		liveSnapshot = copyBrowserProfileSnapshot(profile)
	}

	var chromeBinaryPath string
	if isExistingRegularFilePath(trackedBinaryPath) {
		chromeBinaryPath = filepath.Clean(trackedBinaryPath)
	} else {
		var resolveErr error
		chromeBinaryPath, resolveErr = a.browserMgr.ResolveChromeBinary(liveSnapshot)
		if resolveErr != nil {
			return resolveErr
		}
	}

	userDataDir := a.browserMgr.ResolveUserDataDir(liveSnapshot)
	if err := os.MkdirAll(userDataDir, 0755); err != nil {
		return fmt.Errorf("无法创建用户数据目录 %s：%w", userDataDir, err)
	}

	args := extractHandoffProtectionArgs(liveSnapshot.LastLaunchArgs, userDataDir)
	if len(liveSnapshot.LastLaunchArgs) == 0 {
		sanitizedFPArgs, _ := sanitizeManagedLaunchArgs(liveSnapshot.FingerprintArgs)
		effectiveCoreID := liveSnapshot.CoreId
		if matchedCoreID := a.findCoreIDByBinaryPath(chromeBinaryPath); matchedCoreID != "" {
			effectiveCoreID = matchedCoreID
		}
		fallbackFPArgs := a.buildBrowserFingerprintCapabilityReport(liveSnapshot.ProfileId, effectiveCoreID, sanitizedFPArgs).LaunchArgs
		for _, fpArg := range normalizeNonEmptyStrings(fallbackFPArgs) {
			if isProtectedHandoffFlag(fpArg) {
				args = append(args, fpArg)
			}
		}
	}
	if profileRequiresNonDirectProxy(liveSnapshot) && !hasExplicitProxyLaunchArg(args) {
		return fmt.Errorf("运行中实例缺少有效的代理启动上下文，请重启实例后再试")
	}

	sanitizedExtraLaunchArgs, managedExtraArgs := sanitizeManagedLaunchArgs(extraLaunchArgs)
	logManagedLaunchArgOverrides(logger.New("Browser"), liveSnapshot.ProfileId, "running-window.extraLaunchArgs", managedExtraArgs)
	args = append(args, sanitizedExtraLaunchArgs...)
	sanitizedStartURLs := sanitizeLaunchTargetURLs(startURLs)
	if len(sanitizedStartURLs) > 0 {
		args = append(args, sanitizedStartURLs...)
	} else {
		args = append(args, "about:blank")
	}

	cmd, err := startBrowserWindowProcess(chromeBinaryPath, args)
	if err != nil {
		return fmt.Errorf("%s", describeChromeProcessStartError(chromeBinaryPath, err))
	}

	if cmd != nil {
		go func() {
			_ = cmd.Wait()
		}()
	}
	return nil
}

func (a *App) openBrowserTabForRunningProfile(profile *BrowserProfile, extraLaunchArgs []string, startURLs []string) error {
	explicitTargets := sanitizeLaunchTargetURLs(startURLs)
	targets := explicitTargets
	if len(targets) == 0 {
		targets = []string{"about:blank"}
	}
	err := a.openBrowserWindowForRunningProfile(profile, extraLaunchArgs, targets)
	if err != nil && len(explicitTargets) == 0 && len(normalizeNonEmptyStrings(extraLaunchArgs)) == 0 {
		return nil
	}
	return err
}
