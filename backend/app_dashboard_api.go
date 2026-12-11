package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/logger"
	"fmt"
	goruntime "runtime"
	"strings"
)

func (a *App) GetDashboardStats() map[string]interface{} {
	profiles := []BrowserProfile{}
	if a.browserMgr != nil {
		profiles = a.browserMgr.List()
	}
	stats := browser.BuildDashboardStats(profiles, a.config)

	var mem goruntime.MemStats
	goruntime.ReadMemStats(&mem)
	memUsedMB := float64(mem.Alloc) / 1024 / 1024

	return map[string]interface{}{
		"totalInstances":   stats.TotalInstances,
		"runningInstances": stats.RunningInstances,
		"proxyCount":       stats.ProxyCount,
		"coreCount":        stats.CoreCount,
		"memUsedMB":        int(memUsedMB),
		"appVersion":       a.appVersion(),
	}
}

func (a *App) GetAppConfig() map[string]interface{} {
	return map[string]interface{}{
		"name":    a.appName(),
		"version": a.appVersion(),
	}
}

func (a *App) GetMemoryStats() map[string]interface{} {
	var mem goruntime.MemStats
	goruntime.ReadMemStats(&mem)
	return map[string]interface{}{
		"alloc_mb":       float64(mem.Alloc) / 1024 / 1024,
		"total_alloc_mb": float64(mem.TotalAlloc) / 1024 / 1024,
		"sys_mb":         float64(mem.Sys) / 1024 / 1024,
		"num_gc":         mem.NumGC,
		"limit_mb":       a.config.Runtime.MaxMemoryMB,
		"gc_percent":     a.config.Runtime.GCPercent,
	}
}

func (a *App) TriggerGC() { goruntime.GC() }

func (a *App) SetLogLevel(level string) error {
	normalized := strings.ToLower(strings.TrimSpace(level))
	switch normalized {
	case "debug", "info", "warn", "error":
	default:
		return fmt.Errorf("不支持的日志级别: %s", level)
	}
	logger.SetGlobalLevelString(normalized)
	if a != nil && a.config != nil {
		a.config.Logging.Level = normalized
		if err := a.config.Save(a.resolveAppPath("config.yaml")); err != nil {
			return fmt.Errorf("保存日志级别失败: %w", err)
		}
	}
	return nil
}

func (a *App) GetLogLevel() string { return logger.New("App").GetLevel().String() }

// GetAppLogs 获取内存缓冲日志
func (a *App) GetAppLogs() []logger.MemoryLogEntry {
	return logger.GetMemoryWriter().GetEntries()
}

// ClearAppLogs 清空内存缓冲日志
func (a *App) ClearAppLogs() {
	logger.GetMemoryWriter().Clear()
}

// GetRunningInstances 获取运行中实例的详细信息
func (a *App) GetRunningInstances() []BrowserProfile {
	return browser.RunningProfiles(a.browserMgr.List())
}
