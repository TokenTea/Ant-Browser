package backend

import (
	"ant-chrome/backend/internal/backup"
	"ant-chrome/backend/internal/config"
	"fmt"
	"time"
)

type BackupScope = backup.Scope
type BackupManifest = backup.Manifest

func (a *App) backupBuildScope() (backup.Scope, error) {
	return a.backupBuildScopeWithOptions(false)
}

func (a *App) backupBuildScopeWithOptions(includeCores bool) (backup.Scope, error) {
	var hydratedCores []config.BrowserCore
	hasHydratedCores := false
	if a != nil && a.browserMgr != nil {
		if a.browserMgr.Config != nil {
			cores := a.browserMgr.ListCores()
			if len(cores) > 0 || a.browserMgr.CoreDAO != nil {
				hydratedCores = append([]config.BrowserCore(nil), cores...)
				hasHydratedCores = true
			}
		} else if a.browserMgr.CoreDAO != nil {
			if cores, err := a.browserMgr.CoreDAO.List(); err == nil {
				hydratedCores = append([]config.BrowserCore(nil), cores...)
				hasHydratedCores = true
			}
		}
	}

	var cfgCopy config.Config
	unlock := config.LockConfigWrite()
	if a != nil && a.config != nil {
		cfgCopy = *a.config
		cfgCopy.Browser.Cores = append([]config.BrowserCore(nil), a.config.Browser.Cores...)
	} else {
		cfgCopy = *config.DefaultConfig()
	}
	unlock()

	if hasHydratedCores {
		cfgCopy.Browser.Cores = hydratedCores
	}

	return backup.BuildScope(backup.BuildOptions{
		AppRoot:      a.appStateRootAbs(),
		Config:       &cfgCopy,
		IncludeCores: includeCores,
	})
}

// BackupGetScopeDefinition 返回当前环境下的备份范围定义（第一阶段：范围与包格式）。
func (a *App) BackupGetScopeDefinition() (BackupScope, error) {
	return a.backupBuildScope()
}

// BackupGetManifestTemplate 返回 manifest 结构预览（不执行实际导出）。
func (a *App) BackupGetManifestTemplate() (BackupManifest, error) {
	scope, err := a.BackupGetScopeDefinition()
	if err != nil {
		return BackupManifest{}, err
	}
	return backup.BuildManifest(scope, a.appName(), a.appVersion(), time.Now()), nil
}

func (a *App) backupCheckpointSQLiteWAL() error {
	if a == nil || a.db == nil || a.db.GetConn() == nil {
		return nil
	}

	var busy, logFrames, checkpointedFrames int
	if err := a.db.GetConn().QueryRow(`PRAGMA wal_checkpoint(TRUNCATE)`).Scan(&busy, &logFrames, &checkpointedFrames); err != nil {
		return fmt.Errorf(`SQLite WAL checkpoint failed: %w`, err)
	}
	if busy != 0 {
		return fmt.Errorf(`SQLite WAL checkpoint is busy: log_frames=%d checkpointed_frames=%d`, logFrames, checkpointedFrames)
	}
	return nil
}
