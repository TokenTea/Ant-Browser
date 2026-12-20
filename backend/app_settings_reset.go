package backend

import (
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/logger"
	"fmt"
)

func (a *App) ResetManagedSettings() error {
	if a == nil {
		return fmt.Errorf("应用未初始化")
	}
	if a.config == nil {
		return fmt.Errorf("应用配置未初始化")
	}
	return a.resetManagedSettings()
}

func (a *App) resetManagedSettings() error {
	a.maintenanceMu.Lock()
	defer a.maintenanceMu.Unlock()

	defaults := config.DefaultConfig()
	previous := *a.config

	next := previous
	// 仅重置应用通用设置、窗口配置、浏览器全局默认参数与书签；严禁清空或覆盖 a.config.Backup 与 backup.local.yaml。
	next.Logging.Level = defaults.Logging.Level
	next.App.Window = defaults.App.Window
	next.Browser.DefaultFingerprintArgs = append([]string{}, defaults.Browser.DefaultFingerprintArgs...)
	next.Browser.DefaultLaunchArgs = append([]string{}, defaults.Browser.DefaultLaunchArgs...)
	next.Browser.DefaultStartURLs = append([]string{}, defaults.Browser.DefaultStartURLs...)
	next.Browser.RestoreLastSession = defaults.Browser.RestoreLastSession
	if defaults.Browser.AutoSyncDisplayScale != nil {
		v := *defaults.Browser.AutoSyncDisplayScale
		next.Browser.AutoSyncDisplayScale = &v
	} else {
		next.Browser.AutoSyncDisplayScale = nil
	}
	next.Browser.MaxConcurrentInstances = defaults.Browser.MaxConcurrentInstances
	next.Browser.BridgeCustomDNS = defaults.Browser.BridgeCustomDNS
	next.Browser.ProxyWorkdirRetentionDays = defaults.Browser.ProxyWorkdirRetentionDays
	next.Browser.DefaultBookmarks = append([]config.BrowserBookmark{}, defaults.Browser.DefaultBookmarks...)
	next.Browser.DeletedBookmarkURLs = append([]string{}, defaults.Browser.DeletedBookmarkURLs...)

	*a.config = next
	logger.SetGlobalLevelString(defaults.Logging.Level)

	configPath := a.resolveAppPath("config.yaml")
	if err := a.config.Save(configPath); err != nil {
		*a.config = previous
		logger.SetGlobalLevelString(previous.Logging.Level)
		return fmt.Errorf("保存重置后的配置失败：%w", err)
	}

	return nil
}
