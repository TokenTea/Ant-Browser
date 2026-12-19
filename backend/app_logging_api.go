package backend

import (
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/logger"
	"fmt"
	"strings"
)

func (a *App) GetAppConfig() map[string]interface{} {
	return map[string]interface{}{
		"name":    a.appName(),
		"version": a.appVersion(),
	}
}

func (a *App) SetLogLevel(level string) error {
	normalized := strings.ToLower(strings.TrimSpace(level))
	switch normalized {
	case "debug", "info", "warn", "error":
	default:
		return fmt.Errorf("不支持的日志级别: %s", level)
	}
	if a != nil && a.config != nil {
		unlock := config.LockConfigWrite()
		prevLevel := a.config.Logging.Level
		a.config.Logging.Level = normalized
		if err := a.config.SaveLocked(a.resolveAppPath("config.yaml")); err != nil {
			a.config.Logging.Level = prevLevel
			unlock()
			return fmt.Errorf("保存日志级别失败: %w", err)
		}
		unlock()
	}
	logger.SetGlobalLevelString(normalized)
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

// FrontendOperationLog records frontend-triggered Wails operation results into the app log.
func (a *App) FrontendOperationLog(level string, method string, success bool, durationMs int64, message string) {
	log := logger.New("Frontend")
	normalizedLevel := strings.ToLower(strings.TrimSpace(level))
	fields := []logger.Field{
		logger.F("method", method),
		logger.F("success", success),
		logger.F("duration_ms", durationMs),
	}
	if message != "" {
		fields = append(fields, logger.F("message", message))
	}
	if !success || normalizedLevel == "error" {
		log.Error("前端操作失败", fields...)
		return
	}
	if normalizedLevel == "debug" {
		log.Debug("前端操作完成", fields...)
		return
	}
	log.Info("前端操作完成", fields...)
}
