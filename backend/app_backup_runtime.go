package backend

import (
	"ant-chrome/backend/internal/backup"
	"ant-chrome/backend/internal/browser"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

var backupTerminateBrowserProcessesByUserDataDir = terminateBrowserProcessesByUserDataDir

func (a *App) backupRunningProfiles() ([]string, []string) {
	if a == nil || a.browserMgr == nil {
		return nil, nil
	}

	a.browserMgr.InitData()
	profiles := a.browserMgr.List()
	a.browserMgr.Mutex.Lock()
	trackedProcesses := make(map[string]*exec.Cmd, len(a.browserMgr.BrowserProcesses))
	for profileID, command := range a.browserMgr.BrowserProcesses {
		trackedProcesses[profileID] = command
	}
	a.browserMgr.Mutex.Unlock()

	names := make([]string, 0)
	dirs := make([]string, 0)
	seenDirs := make(map[string]struct{})
	for _, profile := range profiles {
		if !browserProfileHasRuntime(a, &profile, trackedProcesses[profile.ProfileId]) {
			continue
		}
		name := strings.TrimSpace(profile.ProfileName)
		if name == "" {
			name = strings.TrimSpace(profile.ProfileId)
		}
		if name != "" {
			names = append(names, name)
		}
		if dir := strings.TrimSpace(a.browserMgr.ResolveUserDataDir(&profile)); dir != "" {
			norm := backupNormalizePath(dir)
			if _, exists := seenDirs[norm]; !exists {
				seenDirs[norm] = struct{}{}
				dirs = append(dirs, dir)
			}
		}
	}
	sort.Strings(names)
	sort.Strings(dirs)
	return names, dirs
}

func (a *App) backupRunningProfileNames() []string {
	names, _ := a.backupRunningProfiles()
	return names
}

func (a *App) backupStopRuntimeForMaintenance() error {
	// 维护期间停止会访问数据库或代理内核的运行态服务。
	type runtimeProfile struct {
		userDataDir string
	}

	profiles := make([]runtimeProfile, 0)
	commands := make([]*exec.Cmd, 0)
	seenCommands := make(map[*exec.Cmd]struct{})
	var stopErrors []error
	if a.browserMgr != nil {
		a.browserMgr.Mutex.Lock()
		profileIDs := make(map[string]struct{}, len(a.browserMgr.Profiles)+len(a.browserMgr.BrowserProcesses))
		for profileID := range a.browserMgr.Profiles {
			profileIDs[profileID] = struct{}{}
		}
		for profileID := range a.browserMgr.BrowserProcesses {
			profileIDs[profileID] = struct{}{}
		}
		for profileID := range profileIDs {
			profile := a.browserMgr.Profiles[profileID]
			cmd := a.browserMgr.BrowserProcesses[profileID]
			if profile == nil && cmd == nil {
				continue
			}
			if profile != nil && !browserProfileHasRuntime(a, profile, cmd) && cmd == nil && !profile.Running && profile.Pid <= 0 && profile.WindowMarkerCode == "" {
				continue
			}
			item := runtimeProfile{}
			if profile != nil {
				item.userDataDir = a.browserMgr.ResolveUserDataDir(profile)
			}
			profiles = append(profiles, item)
			if cmd != nil && cmd.Process != nil {
				if _, exists := seenCommands[cmd]; !exists {
					seenCommands[cmd] = struct{}{}
					commands = append(commands, cmd)
				}
			}
		}
		a.browserMgr.Mutex.Unlock()
	}

	for _, cmd := range commands {
		if err := a.stopProcessCmd(cmd); err != nil {
			stopErrors = append(stopErrors, err)
		}
	}
	for _, profile := range profiles {
		if profile.userDataDir != "" {
			if _, err := backupTerminateBrowserProcessesByUserDataDir(profile.userDataDir, 5*time.Second); err != nil {
				stopErrors = append(stopErrors, err)
			}
		}
	}

	if err := errors.Join(stopErrors...); err != nil {
		return err
	}
	a.cancelBackgroundTasksAndWait()
	if a.speedScheduler != nil {
		a.speedScheduler.Stop()
		a.speedScheduler = nil
	}
	if a.proxySourceRefreshScheduler != nil {
		a.stopProxySourceRefreshScheduler()
		a.proxySourceRefreshScheduler = nil
	}

	if a.mihomoMgr != nil {
		a.mihomoMgr.StopAll()
	}
	a.clearProfileProxyBridges()

	if a.browserMgr != nil {
		a.browserMgr.Mutex.Lock()
		for profileID, profile := range a.browserMgr.Profiles {
			if profile == nil {
				continue
			}
			if profile.Running || profile.Pid > 0 || profile.WindowMarkerCode != "" || a.browserMgr.BrowserProcesses[profileID] != nil {
				a.markProfileStoppedLocked(profileID, profile)
			}
		}
		a.browserMgr.BrowserProcesses = make(map[string]*exec.Cmd)
		a.browserProcessMonitors = make(map[string]*browserProcessMonitor)
		a.runningBrowserBinaries = make(map[string]string)
		a.browserMgr.Mutex.Unlock()
	}
	return nil
}

func (a *App) backupResumeAllSchedulers() {
	if a == nil {
		return
	}
	a.ensureSpeedScheduler()
	a.startupInitProxySourceRefreshScheduler()
	a.resumeBackgroundTasks()
}

func (a *App) backupQuiesceDBWritersForExport() func() {
	if a == nil {
		return func() {}
	}
	hadSpeedScheduler := a.speedScheduler != nil
	hadRefreshScheduler := a.proxySourceRefreshScheduler != nil

	a.cancelBackgroundTasksAndWait()
	a.stopSpeedScheduler()
	if a.proxySourceRefreshScheduler != nil {
		a.stopProxySourceRefreshScheduler()
		a.proxySourceRefreshScheduler = nil
	}

	return func() {
		a.resumeBackgroundTasks()
		if hadSpeedScheduler {
			a.ensureSpeedScheduler()
		}
		if hadRefreshScheduler {
			a.startupInitProxySourceRefreshScheduler()
		}
	}
}

func (a *App) backupPrepareExportSnapshot(scope *backup.Scope) (func(), error) {
	if a == nil || a.db == nil || a.db.GetConn() == nil {
		return func() {}, nil
	}
	if err := a.backupCheckpointSQLiteWAL(); err != nil {
		return func() {}, err
	}
	tmpDir, err := os.MkdirTemp("", "ant-chrome-export-db-")
	if err != nil {
		return func() {}, fmt.Errorf("创建数据库导出快照目录失败: %w", err)
	}
	snapshotPath := filepath.Join(tmpDir, "app.db")
	if _, err := a.db.GetConn().Exec(`VACUUM INTO ?`, snapshotPath); err != nil {
		_ = os.RemoveAll(tmpDir)
		return func() {}, fmt.Errorf("生成 SQLite 导出快照失败: %w", err)
	}
	if scope != nil {
		filtered := make([]backup.ScopeEntry, 0, len(scope.Entries)+1)
		replacedMain := false
		for _, entry := range scope.Entries {
			switch entry.ID {
			case "database_sqlite_main":
				entry.SourcePath = snapshotPath
				entry.Exists = true
				filtered = append(filtered, entry)
				replacedMain = true
			case "database_sqlite_wal", "database_sqlite_shm":
				// VACUUM INTO 已生成独立完整库文件，无需携带 WAL/SHM。
				continue
			default:
				filtered = append(filtered, entry)
			}
		}
		if !replacedMain {
			// 默认 data/app.db 路径下 database_sqlite_main 会在 BuildScope 中因被 data/ 覆盖而去重，
			// 这里补回隔离快照条目并由归档阶段跳过活库文件，确保打包使用的是 VACUUM INTO 快照。
			filtered = append(filtered, backup.ScopeEntry{
				ID:          "database_sqlite_main",
				Category:    backup.CategoryAppData,
				EntryType:   backup.EntryTypeFile,
				Required:    true,
				SourcePath:  snapshotPath,
				ArchivePath: "payload/app/database/app.db",
				Exists:      true,
				Description: "SQLite 主数据库快照",
			})
		}
		scope.Entries = filtered
	}
	return func() {
		_ = os.RemoveAll(tmpDir)
	}, nil
}

func (a *App) backupReloadAfterMutation() error {
	cfg, err := LoadConfig(a.resolveAppPath("config.yaml"))
	if err != nil {
		a.backupResumeAllSchedulers()
		return fmt.Errorf(`备份变更后的配置加载失败: %w`, err)
	}
	a.config = cfg
	a.applyRuntimeConfig(cfg.Runtime)

	if a.browserMgr != nil {
		a.browserMgr.Config = a.config
		a.browserMgr.Mutex.Lock()
		a.browserMgr.Profiles = make(map[string]*browser.Profile)
		a.browserMgr.BrowserProcesses = make(map[string]*exec.Cmd)
		a.browserProcessMonitors = make(map[string]*browserProcessMonitor)
		a.runningBrowserBinaries = make(map[string]string)
		a.browserMgr.Mutex.Unlock()
	}
	if a.mihomoMgr != nil {
		a.mihomoMgr.Config = a.config
	}

	if err := a.migrateToSQLite(); err != nil {
		a.backupResumeAllSchedulers()
		return fmt.Errorf(`备份变更后的数据库迁移失败: %w`, err)
	}
	if a.browserMgr != nil {
		a.browserMgr.InitData()
	}
	a.autoDetectCores()
	if err := a.loadProxies(); err != nil {
		a.backupResumeAllSchedulers()
		return fmt.Errorf(`备份变更后的代理数据加载失败: %w`, err)
	}
	if a.browserMgr != nil {
		a.ReconcileProxyReferences()
	}

	a.restartSpeedScheduler()
	if a.proxySourceRefreshScheduler != nil {
		a.stopProxySourceRefreshScheduler()
		a.proxySourceRefreshScheduler = nil
	}
	a.startupInitProxySourceRefreshScheduler()
	a.resumeBackgroundTasks()
	return nil
}
