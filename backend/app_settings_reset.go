package backend

import (
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/logger"
	"errors"
	"fmt"
	"time"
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
	scheduler := a.backupScheduler
	if scheduler != nil {
		if err := scheduler.beginReset(); err != nil {
			return err
		}
		defer scheduler.endReset()
	}

	a.maintenanceMu.Lock()
	defer a.maintenanceMu.Unlock()

	defaults := config.DefaultConfig()
	previous := *a.config

	next := previous
	next.Backup = defaults.Backup
	next.Logging.Level = defaults.Logging.Level
	*a.config = next
	logger.SetGlobalLevelString(defaults.Logging.Level)

	configPath := a.resolveAppPath("config.yaml")
	if err := a.config.Save(configPath); err != nil {
		*a.config = previous
		return fmt.Errorf("保存重置后的配置失败：%w", err)
	}

	if err := a.removeBackupLocalConfigs(); err != nil {
		rollbackErr := a.rollbackManagedSettings(previous)
		if rollbackErr != nil {
			return fmt.Errorf("删除本地备份凭据失败：%w；恢复设置失败：%v", err, rollbackErr)
		}
		return fmt.Errorf("删除本地备份凭据失败：%w", err)
	}

	if scheduler != nil {
		scheduler.applyResetSettings(defaults.Backup)
	}
	return nil
}

func (s *backupScheduler) beginReset() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.running {
		return fmt.Errorf("定时备份正在执行，请稍后再试")
	}
	s.resetting = true
	return nil
}

func (s *backupScheduler) endReset() {
	s.mu.Lock()
	s.resetting = false
	s.mu.Unlock()
}

func (s *backupScheduler) applyResetSettings(settings config.BackupConfig) {
	s.mu.Lock()
	s.settings = normalizeBackupSettings(settings)
	s.configurationError = ""
	s.state = backupScheduleState{Status: backupScheduleStatusNever}
	s.lastDate = ""
	s.nextAttemptAt = time.Time{}
	s.mu.Unlock()
}

func (a *App) rollbackManagedSettings(previous config.Config) error {
	*a.config = previous
	rollbackErrors := make([]error, 0, 1)

	if err := a.config.Save(a.resolveAppPath("config.yaml")); err != nil {
		rollbackErrors = append(rollbackErrors, fmt.Errorf("恢复配置文件失败：%w", err))
	}
	return errors.Join(rollbackErrors...)
}
