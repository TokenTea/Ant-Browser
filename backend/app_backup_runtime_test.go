package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/database"
	"ant-chrome/backend/internal/proxy"
	"archive/zip"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestBackupDetectsRuntimeWhenProfileStateIsStale(t *testing.T) {
	oldFind := findBrowserUserDataProcesses
	t.Cleanup(func() { findBrowserUserDataProcesses = oldFind })

	root := t.TempDir()
	userDataDir := filepath.Join(root, "user-data")
	manager := browser.NewManager(config.DefaultConfig(), root)
	profile := &browser.Profile{ProfileId: "profile-1", ProfileName: "实例 1", UserDataDir: userDataDir}
	manager.Profiles[profile.ProfileId] = profile
	app := NewApp(root)
	app.browserMgr = manager
	findBrowserUserDataProcesses = func(detectedDir string) ([]browserUserDataProcess, error) {
		if detectedDir != userDataDir {
			return nil, nil
		}
		return []browserUserDataProcess{{PID: 1234, CommandLine: `"C:\\chrome.exe" --user-data-dir="` + detectedDir + `"`}}, nil
	}

	names := app.backupRunningProfileNames()
	if len(names) != 1 || names[0] != "实例 1" {
		t.Fatalf("stale runtime names = %#v, want [实例 1]", names)
	}
	if !profilePackageProfileIsRunning(app, *profile) {
		t.Fatal("profile package overwrite should reject the detected runtime")
	}
}

func TestBackupStopRuntimeForMaintenanceClearsProfileRuntimeState(t *testing.T) {
	oldTerminate := backupTerminateBrowserProcessesByUserDataDir
	backupTerminateBrowserProcessesByUserDataDir = func(string, time.Duration) (bool, error) { return false, nil }
	t.Cleanup(func() {
		backupTerminateBrowserProcessesByUserDataDir = oldTerminate
	})

	root := t.TempDir()
	manager := browser.NewManager(config.DefaultConfig(), root)
	profile := &browser.Profile{
		ProfileId:        "profile-1",
		ProfileName:      "实例 1",
		Running:          true,
		Pid:              1234,
		WindowMarkerCode: "7",
	}
	manager.Profiles[profile.ProfileId] = profile
	app := NewApp(root)
	app.browserMgr = manager
	app.browserProcessMonitors[profile.ProfileId] = &browserProcessMonitor{}

	app.backupStopRuntimeForMaintenance()

	if profile.Running || profile.Pid != 0 || profile.WindowMarkerCode != "" {
		t.Fatalf("profile runtime state was not cleared: %+v", profile)
	}
	if len(manager.BrowserProcesses) != 0 {
		t.Fatalf("tracked browser processes = %d, want 0", len(manager.BrowserProcesses))
	}
	if len(app.browserProcessMonitors) != 0 {
		t.Fatalf("browser process monitors = %d, want 0", len(app.browserProcessMonitors))
	}
}

func TestBackupStopRuntimeForMaintenanceStopsSpeedScheduler(t *testing.T) {
	oldTerminate := backupTerminateBrowserProcessesByUserDataDir
	backupTerminateBrowserProcessesByUserDataDir = func(string, time.Duration) (bool, error) { return false, nil }
	t.Cleanup(func() {
		backupTerminateBrowserProcessesByUserDataDir = oldTerminate
	})

	root := t.TempDir()
	app := NewApp(root)
	scheduler := browser.NewProxySpeedScheduler(nil, nil, 0, 0)
	scheduler.Start()
	app.speedScheduler = scheduler
	t.Cleanup(scheduler.Stop)

	app.backupStopRuntimeForMaintenance()

	if app.speedScheduler != nil {
		t.Fatal("维护流程应停止并清空测速调度器")
	}
}

func TestBackupStopRuntimeForMaintenanceCancelsBackgroundTasks(t *testing.T) {
	app := NewApp(t.TempDir())
	app.setRuntimeContext(context.Background())
	taskStopped := make(chan struct{})
	if err := app.startBackgroundTask(func(ctx context.Context) {
		<-ctx.Done()
		close(taskStopped)
	}); err != nil {
		t.Fatalf("startBackgroundTask returned error: %v", err)
	}

	if err := app.backupStopRuntimeForMaintenance(); err != nil {
		t.Fatalf("backupStopRuntimeForMaintenance returned error: %v", err)
	}
	select {
	case <-taskStopped:
	case <-time.After(time.Second):
		t.Fatal("background task was not cancelled")
	}
	if err := app.startBackgroundTask(func(context.Context) {}); err == nil {
		t.Fatal("maintenance should block new background tasks")
	}
	app.resumeBackgroundTasks()
	if err := app.startBackgroundTask(func(context.Context) {}); err != nil {
		t.Fatalf("background tasks did not resume after maintenance: %v", err)
	}
}

func TestBackupStopRuntimeForMaintenanceKeepsStateWhenTerminationFails(t *testing.T) {
	oldTerminate := backupTerminateBrowserProcessesByUserDataDir
	backupTerminateBrowserProcessesByUserDataDir = func(string, time.Duration) (bool, error) {
		return false, errors.New("termination blocked")
	}
	t.Cleanup(func() {
		backupTerminateBrowserProcessesByUserDataDir = oldTerminate
	})

	root := t.TempDir()
	manager := browser.NewManager(config.DefaultConfig(), root)
	profile := &browser.Profile{
		ProfileId:   "profile-1",
		UserDataDir: "profile-1",
		Running:     true,
		Pid:         1234,
	}
	manager.Profiles[profile.ProfileId] = profile
	app := NewApp(root)
	app.browserMgr = manager

	if err := app.backupStopRuntimeForMaintenance(); err == nil {
		t.Fatal("runtime stop returned nil despite process termination failure")
	}
	if !profile.Running || profile.Pid != 1234 {
		t.Fatalf("runtime state was cleared after stop failure: %+v", profile)
	}
}

func TestStaleBrowserMonitorCannotStopReusedProfileID(t *testing.T) {
	root := t.TempDir()
	manager := browser.NewManager(config.DefaultConfig(), root)
	oldProfile := &browser.Profile{ProfileId: "profile-1", Running: true}
	manager.Profiles[oldProfile.ProfileId] = oldProfile
	app := NewApp(root)
	app.browserMgr = manager

	monitor := &browserProcessMonitor{waitDone: make(chan struct{})}
	close(monitor.waitDone)
	app.browserProcessMonitors[oldProfile.ProfileId] = monitor
	manager.Mutex.Lock()
	app.markProfileStoppedLocked(oldProfile.ProfileId, oldProfile)
	manager.Mutex.Unlock()

	newProfile := &browser.Profile{ProfileId: oldProfile.ProfileId, Running: true}
	manager.Profiles[newProfile.ProfileId] = newProfile
	app.waitBrowserProcess(newProfile.ProfileId, monitor)

	if !newProfile.Running {
		t.Fatal("stale browser monitor changed the reused profile state")
	}
}

func TestBackupScopePreviewUsesUnifiedStateRoot(t *testing.T) {
	root := filepath.Clean(t.TempDir())
	app := NewApp(root)
	app.config = config.DefaultConfig()

	preview, err := app.BackupGetScopeDefinition()
	if err != nil {
		t.Fatalf("BackupGetScopeDefinition returned error: %v", err)
	}
	exportScope, err := app.backupBuildScope()
	if err != nil {
		t.Fatalf("backupBuildScope returned error: %v", err)
	}
	if preview.AppRoot != app.appStateRootAbs() || exportScope.AppRoot != preview.AppRoot {
		t.Fatalf("scope roots differ: preview=%q export=%q state=%q", preview.AppRoot, exportScope.AppRoot, app.appStateRootAbs())
	}
}

func TestBackupStopRuntimeForMaintenanceStopsProxySourceRefreshScheduler(t *testing.T) {
	oldTerminate := backupTerminateBrowserProcessesByUserDataDir
	backupTerminateBrowserProcessesByUserDataDir = func(string, time.Duration) (bool, error) { return false, nil }
	t.Cleanup(func() {
		backupTerminateBrowserProcessesByUserDataDir = oldTerminate
	})

	app := NewApp(t.TempDir())
	app.startupInitProxySourceRefreshScheduler()
	t.Cleanup(func() {
		app.stopProxySourceRefreshScheduler()
	})
	if app.proxySourceRefreshScheduler == nil {
		t.Fatal("proxySourceRefreshScheduler was not started")
	}

	if err := app.backupStopRuntimeForMaintenance(); err != nil {
		t.Fatalf("backupStopRuntimeForMaintenance returned error: %v", err)
	}
	if app.proxySourceRefreshScheduler != nil {
		t.Fatal("maintenance stop should stop and clear proxySourceRefreshScheduler")
	}
}

func TestBackupReloadAfterMutationRestartsBothSchedulersAndConfigOrder(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "data"), 0o755); err != nil {
		t.Fatal(err)
	}
	cfg := config.DefaultConfig()
	cfg.App.Name = "Reloaded App"
	if err := cfg.Save(filepath.Join(root, "config.yaml")); err != nil {
		t.Fatal(err)
	}
	db, err := database.NewDB(filepath.Join(root, "data", "app.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.Migrate(); err != nil {
		t.Fatal(err)
	}

	app := NewApp(root)
	app.config = config.DefaultConfig()
	app.db = db
	app.browserMgr = browser.NewManager(app.config, root)
	app.browserMgr.ProfileDAO = browser.NewSQLiteProfileDAO(db.GetConn())
	app.browserMgr.ProxyDAO = browser.NewSQLiteProxyDAO(db.GetConn())
	app.browserMgr.CoreDAO = browser.NewSQLiteCoreDAO(db.GetConn())
	app.browserMgr.BookmarkDAO = browser.NewSQLiteBookmarkDAO(db.GetConn())
	app.browserMgr.GroupDAO = browser.NewSQLiteGroupDAO(db.GetConn())
	app.browserMgr.ExtensionDAO = browser.NewSQLiteExtensionDAO(db.GetConn())
	app.mihomoMgr = proxy.NewMihomoManager(app.config, root)
	app.startupInitSpeedScheduler()
	app.startupInitProxySourceRefreshScheduler()
	t.Cleanup(func() {
		app.stopSpeedScheduler()
		app.stopProxySourceRefreshScheduler()
	})

	if err := app.backupStopRuntimeForMaintenance(); err != nil {
		t.Fatalf("backupStopRuntimeForMaintenance returned error: %v", err)
	}
	if !app.backgroundTasksBlocked {
		t.Fatal("maintenance stop did not block background tasks")
	}
	if err := app.backupReloadAfterMutation(); err != nil {
		t.Fatalf("backupReloadAfterMutation returned error: %v", err)
	}
	if app.config == nil || app.config.App.Name != "Reloaded App" {
		t.Fatalf("config was not reloaded: %+v", app.config)
	}
	if app.browserMgr.Config != app.config || app.mihomoMgr.Config != app.config {
		t.Fatal("manager configs were not updated to reloaded config")
	}
	if app.speedScheduler == nil || app.proxySourceRefreshScheduler == nil {
		t.Fatalf("schedulers were not restarted: speed=%v refresh=%v", app.speedScheduler != nil, app.proxySourceRefreshScheduler != nil)
	}
	if app.backgroundTasksBlocked {
		t.Fatal("background tasks were not resumed")
	}
}

type failingTestProxyDAO struct {
	browser.ProxyDAO
	err error
}

func (f failingTestProxyDAO) List() ([]browser.Proxy, error) {
	return nil, f.err
}

func TestBackupReloadAfterMutationFailureRestartsBothSchedulers(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "data"), 0o755); err != nil {
		t.Fatal(err)
	}
	cfg := config.DefaultConfig()
	if err := cfg.Save(filepath.Join(root, "config.yaml")); err != nil {
		t.Fatal(err)
	}
	db, err := database.NewDB(filepath.Join(root, "data", "app.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.Migrate(); err != nil {
		t.Fatal(err)
	}

	app := NewApp(root)
	app.config = cfg
	app.db = db
	app.browserMgr = browser.NewManager(cfg, root)
	app.browserMgr.CoreDAO = browser.NewSQLiteCoreDAO(db.GetConn())
	app.browserMgr.ProxyDAO = failingTestProxyDAO{err: errors.New("proxy list failed")}
	app.backgroundTasksBlocked = true
	t.Cleanup(func() {
		app.stopSpeedScheduler()
		app.stopProxySourceRefreshScheduler()
	})

	if err := app.backupReloadAfterMutation(); err == nil {
		t.Fatal("expected backupReloadAfterMutation to fail when ProxyDAO.List fails")
	}
	if app.speedScheduler == nil || app.proxySourceRefreshScheduler == nil {
		t.Fatalf("failure path did not restart both schedulers: speed=%v refresh=%v", app.speedScheduler != nil, app.proxySourceRefreshScheduler != nil)
	}
	if app.backgroundTasksBlocked {
		t.Fatal("failure path did not resume background tasks")
	}
}

func TestBackupExportPackageToPathQuiescesAndSnapshotsSQLite(t *testing.T) {
	root := t.TempDir()
	for _, relDir := range []string{
		"data",
		"data/_mihomo",
		"data/snapshots",
		"data/updates",
		"data/trash",
		"data/db-backups",
		"data/cache",
		"data/profile-kept/Default/Cache",
		"data/profile-kept/Crashpad",
		"chrome/aliasmode-chromium-160",
	} {
		if err := os.MkdirAll(filepath.Join(root, relDir), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for _, relFile := range []string{
		"data/_mihomo/config.yaml",
		"data/snapshots/old.zip",
		"data/updates/setup.exe",
		"data/trash/deleted.txt",
		"data/db-backups/app.db.bak",
		"data/cache/cache.bin",
		"data/profile-kept/Default/Preferences",
		"data/profile-kept/Default/Cache/data_0",
		"data/profile-kept/Crashpad/dump.dmp",
		"chrome/aliasmode-chromium-160/chrome.exe",
	} {
		if err := os.WriteFile(filepath.Join(root, relFile), []byte(relFile), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	dbPath := filepath.Join(root, "data", "app.db")
	db, err := database.NewDB(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.Migrate(); err != nil {
		t.Fatal(err)
	}
	if _, err := db.GetConn().Exec(`INSERT INTO browser_groups (group_id, group_name) VALUES ('grp-wal', 'WAL Group')`); err != nil {
		t.Fatal(err)
	}

	cfg := config.DefaultConfig()
	if err := cfg.Save(filepath.Join(root, "config.yaml")); err != nil {
		t.Fatal(err)
	}
	app := NewApp(root)
	app.config = cfg
	app.db = db
	app.browserMgr = browser.NewManager(cfg, root)
	app.browserMgr.ProxyDAO = browser.NewSQLiteProxyDAO(db.GetConn())
	app.startupInitSpeedScheduler()
	app.startupInitProxySourceRefreshScheduler()
	t.Cleanup(func() {
		app.stopSpeedScheduler()
		app.stopProxySourceRefreshScheduler()
	})

	zipPath := filepath.Join(t.TempDir(), "export.zip")
	if _, err := app.backupExportPackageToPath(zipPath); err != nil {
		t.Fatalf("backupExportPackageToPath failed: %v", err)
	}
	if app.speedScheduler == nil || app.proxySourceRefreshScheduler == nil {
		t.Fatalf("schedulers were not resumed after export: speed=%v refresh=%v", app.speedScheduler != nil, app.proxySourceRefreshScheduler != nil)
	}
	if app.backgroundTasksBlocked {
		t.Fatal("background tasks were not resumed after export")
	}

	reader, err := zip.OpenReader(zipPath)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	entries := make(map[string]*zip.File, len(reader.File))
	for _, f := range reader.File {
		entries[filepath.ToSlash(f.Name)] = f
	}
	snapshotEntry, ok := entries["payload/app/database/app.db"]
	if !ok {
		t.Fatal("exported backup zip missing payload/app/database/app.db snapshot")
	}
	rc, err := snapshotEntry.Open()
	if err != nil {
		t.Fatal(err)
	}
	extractedDBPath := filepath.Join(t.TempDir(), "snapshot.db")
	outFile, err := os.Create(extractedDBPath)
	if err != nil {
		_ = rc.Close()
		t.Fatal(err)
	}
	_, copyErr := io.Copy(outFile, rc)
	_ = outFile.Close()
	_ = rc.Close()
	if copyErr != nil {
		t.Fatal(copyErr)
	}
	snapshotDB, err := database.NewDB(extractedDBPath)
	if err != nil {
		t.Fatal(err)
	}
	var groupName string
	if err := snapshotDB.GetConn().QueryRow(`SELECT group_name FROM browser_groups WHERE group_id = 'grp-wal'`).Scan(&groupName); err != nil {
		_ = snapshotDB.Close()
		t.Fatalf("snapshot db missing grp-wal row: %v", err)
	}
	_ = snapshotDB.Close()
	if groupName != "WAL Group" {
		t.Fatalf("snapshot group_name = %q, want WAL Group", groupName)
	}
	if _, exists := entries["payload/app/data/profile-kept/Default/Preferences"]; !exists {
		t.Fatal("exported backup zip missing non-cache profile Preferences")
	}
	for _, forbidden := range []string{
		"payload/app/data/app.db",
		"payload/app/data/app.db-wal",
		"payload/app/data/app.db-shm",
		"payload/app/data/_mihomo/",
		"payload/app/data/snapshots/",
		"payload/app/data/updates/",
		"payload/app/data/trash/",
		"payload/app/data/db-backups/",
		"payload/app/data/cache/",
		"payload/app/data/profile-kept/Default/Cache/",
		"payload/app/data/profile-kept/Crashpad/",
		"payload/browser/cores/chrome/",
	} {
		for name := range entries {
			if name == forbidden || strings.HasPrefix(name, forbidden) {
				t.Fatalf("exported backup zip unexpectedly included %q (matched rule %q)", name, forbidden)
			}
		}
	}
}

func TestBackupExportPackageAllowSkipRunningExcludesRunningProfileDir(t *testing.T) {
	oldFind := findBrowserUserDataProcesses
	t.Cleanup(func() { findBrowserUserDataProcesses = oldFind })

	root := t.TempDir()
	for _, relDir := range []string{"data/profile-running/Default", "data/profile-stopped/Default"} {
		if err := os.MkdirAll(filepath.Join(root, relDir), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(root, "data/profile-running/Default/Preferences"), []byte("run"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "data/profile-stopped/Default/Preferences"), []byte("stop"), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg := config.DefaultConfig()
	if err := cfg.Save(filepath.Join(root, "config.yaml")); err != nil {
		t.Fatal(err)
	}
	app := NewApp(root)
	app.config = cfg
	app.browserMgr = browser.NewManager(cfg, root)
	runningProfile := &browser.Profile{ProfileId: "p-run", ProfileName: "运行实例", UserDataDir: "profile-running", Running: true}
	app.browserMgr.Profiles["p-run"] = runningProfile
	app.browserMgr.Profiles["p-stop"] = &browser.Profile{ProfileId: "p-stop", ProfileName: "停止实例", UserDataDir: "profile-stopped", Running: false}
	runningUserDataDir := app.browserMgr.ResolveUserDataDir(runningProfile)
	findBrowserUserDataProcesses = func(detectedDir string) ([]browserUserDataProcess, error) {
		if backupSamePath(detectedDir, runningUserDataDir) {
			return []browserUserDataProcess{{PID: 2345, CommandLine: `"C:\chrome.exe" --user-data-dir="` + detectedDir + `"`}}, nil
		}
		return nil, nil
	}

	zipPath := filepath.Join(t.TempDir(), "scheduled.zip")
	if _, err := app.backupExportPackageToPath(zipPath); err == nil {
		t.Fatal("manual export should reject running profiles")
	}
	result, err := app.backupExportPackageToPathWithOptions(zipPath, backupExportOptions{allowSkipRunning: true})
	if err != nil {
		t.Fatalf("allowSkipRunning export failed: %v", err)
	}
	skipped, _ := result["skippedProfiles"].([]string)
	if len(skipped) != 1 || skipped[0] != "运行实例" {
		t.Fatalf("skippedProfiles = %#v, want [运行实例]", result["skippedProfiles"])
	}

	reader, err := zip.OpenReader(zipPath)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	hasStopped := false
	for _, f := range reader.File {
		name := filepath.ToSlash(f.Name)
		if strings.HasPrefix(name, "payload/app/data/profile-running") {
			t.Fatalf("running profile directory was not skipped: %s", name)
		}
		if name == "payload/app/data/profile-stopped/Default/Preferences" {
			hasStopped = true
		}
	}
	if !hasStopped {
		t.Fatal("stopped profile Preferences missing from archive")
	}
}
