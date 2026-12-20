package backend

import (
	"ant-chrome/backend/internal/backup/channels"
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/database"
	"archive/zip"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestBackupScheduleMatchesTime(t *testing.T) {
	now := time.Date(2026, time.August, 26, 2, 3, 0, 0, time.Local)
	if !backupScheduleMatchesTime("02:03", now) {
		t.Fatal("schedule should match the configured minute")
	}
	if backupScheduleMatchesTime("02:04", now) {
		t.Fatal("schedule should not match a different minute")
	}
	if backupScheduleMatchesTime("2:03", now) {
		t.Fatal("schedule should require HH:MM format")
	}
}

func TestBackupScheduleDueRunsAfterConfiguredMinute(t *testing.T) {
	now := time.Date(2026, time.August, 26, 2, 3, 30, 0, time.Local)
	if !backupScheduleDue("02:03", now) {
		t.Fatal("schedule should be due after the configured minute")
	}
	if backupScheduleDue("02:04", now) {
		t.Fatal("schedule should not be due before the configured minute")
	}
}

func TestBackupScheduleDateForTimestampUsesLocalDate(t *testing.T) {
	if got := backupScheduleDateForTimestamp("2026-08-26T16:03:00Z"); got == "" {
		t.Fatal("valid timestamp should produce a schedule date")
	}
	if got := backupScheduleDateForTimestamp("invalid"); got != "" {
		t.Fatalf("invalid timestamp date = %q, want empty", got)
	}
}

func TestBackupSchedulerFailureSchedulesRetryWithoutMarkingDayComplete(t *testing.T) {
	scheduler := newBackupScheduler(NewApp(t.TempDir()))
	scheduler.recordFailure("OpenList unavailable")
	if scheduler.lastDate != "" {
		t.Fatalf("failed backup lastDate = %q, want empty", scheduler.lastDate)
	}
	if scheduler.nextAttemptAt.IsZero() {
		t.Fatal("failed backup did not schedule a retry")
	}
	scheduler.recordSuccessAt("2026-08-26T02:03:00Z", "backup.zip")
	if scheduler.lastDate == "" {
		t.Fatal("successful backup did not mark the completed date")
	}
	if !scheduler.nextAttemptAt.IsZero() {
		t.Fatalf("successful backup nextAttemptAt = %v, want zero", scheduler.nextAttemptAt)
	}
}

func TestBackupScheduledSaveSettingsStoresTokenLocally(t *testing.T) {
	appRoot := t.TempDir()
	app := NewApp(appRoot)
	app.config = config.DefaultConfig()
	scheduler := newBackupScheduler(app)

	result, err := scheduler.saveOpenList(map[string]string{
		"baseURL":    "http://127.0.0.1:5244/dav",
		"remotePath": "ant-chrome/backups",
		"token":      "secret-token",
	})
	if err != nil {
		t.Fatalf("save returned error: %v", err)
	}
	if configured, ok := result["tokenConfigured"].(bool); !ok || !configured {
		t.Fatalf("tokenConfigured = %#v, want true", result["tokenConfigured"])
	}
	if _, ok := result["token"]; ok {
		t.Fatal("scheduled settings response must not include token")
	}
	result, err = scheduler.saveSchedule(map[string]string{
		"enabled":   "true",
		"dailyTime": "03:15",
	})
	if err != nil {
		t.Fatalf("schedule save returned error: %v", err)
	}

	localData, err := os.ReadFile(filepath.Join(appRoot, backupLocalConfigFileName))
	if err != nil {
		t.Fatalf("read local backup config: %v", err)
	}
	if string(localData) == "" || !containsString(string(localData), "secret-token") {
		t.Fatal("OpenList token must be written to the local backup config")
	}
	if containsString(string(localData), "127.0.0.1:5244") || containsString(string(localData), "03:15") {
		t.Fatal("local backup config must only contain the OpenList token")
	}

	configData, err := os.ReadFile(filepath.Join(appRoot, "config.yaml"))
	if err == nil {
		if !containsString(string(configData), "127.0.0.1:5244") {
			t.Fatal("OpenList address must be written to config.yaml")
		}
		if containsString(string(configData), "secret-token") {
			t.Fatal("OpenList token must not be written to config.yaml")
		}
	}

	persistedConfig, err := config.Load(filepath.Join(appRoot, "config.yaml"))
	if err != nil {
		t.Fatalf("reload config: %v", err)
	}
	reloadedScheduler := newBackupScheduler(&App{appRoot: appRoot, config: persistedConfig})
	if err := reloadedScheduler.loadLocalConfig(); err != nil {
		t.Fatalf("reload local backup config: %v", err)
	}
	if reloadedScheduler.settings.Channels.OpenList.Token != "secret-token" {
		t.Fatalf("reloaded token = %q, want persisted token", reloadedScheduler.settings.Channels.OpenList.Token)
	}

	if _, err := scheduler.saveSchedule(map[string]string{
		"enabled":   "true",
		"dailyTime": "03:15",
	}); err != nil {
		t.Fatalf("saving with an empty token should reuse the stored token: %v", err)
	}
}

func TestBackupScheduledSaveSettingsStoresBasicCredentialsLocally(t *testing.T) {
	appRoot := t.TempDir()
	app := NewApp(appRoot)
	app.config = config.DefaultConfig()
	scheduler := newBackupScheduler(app)

	result, err := scheduler.saveOpenList(map[string]string{
		"baseURL":  "http" + "://127.0.0.1:5244/dav",
		"authMode": "basic",
		"username": "webdav-user",
		"password": "webdav-password",
	})
	if err != nil {
		t.Fatalf("save returned error: %v", err)
	}
	if result["authMode"] != "basic" || result["authConfigured"] != true {
		t.Fatalf("saved auth result = %#v, want configured basic auth", result)
	}
	if result["tokenConfigured"] != false {
		t.Fatalf("tokenConfigured = %#v, want false", result["tokenConfigured"])
	}
	if _, ok := result["passwordConfigured"]; !ok {
		t.Fatal("saved settings must expose passwordConfigured")
	}
	if _, ok := result["password"]; ok {
		t.Fatal("saved settings response must not include password")
	}

	if _, err := scheduler.saveSchedule(map[string]string{
		"enabled":   "true",
		"dailyTime": "03:15",
	}); err != nil {
		t.Fatalf("basic-auth schedule save returned error: %v", err)
	}

	localData, err := os.ReadFile(filepath.Join(appRoot, backupLocalConfigFileName))
	if err != nil {
		t.Fatalf("read local backup config: %v", err)
	}
	if !containsString(string(localData), "webdav-user") || !containsString(string(localData), "webdav-password") {
		t.Fatalf("basic credentials must be written to local backup config: %s", localData)
	}
	configData, err := os.ReadFile(filepath.Join(appRoot, "config.yaml"))
	if err == nil && (containsString(string(configData), "webdav-user") || containsString(string(configData), "webdav-password")) {
		t.Fatal("basic credentials must not be written to config.yaml")
	}

	persistedConfig, err := config.Load(filepath.Join(appRoot, "config.yaml"))
	if err != nil {
		t.Fatalf("reload config: %v", err)
	}
	reloadedScheduler := newBackupScheduler(&App{appRoot: appRoot, config: persistedConfig})
	if err := reloadedScheduler.loadLocalConfig(); err != nil {
		t.Fatalf("reload local backup config: %v", err)
	}
	openList := reloadedScheduler.settings.Channels.OpenList
	if openList.AuthMode != "basic" || openList.Username != "webdav-user" || openList.Password != "webdav-password" {
		t.Fatalf("reloaded OpenList basic settings = %+v", openList)
	}
}

func TestBackupScheduledSettingsDefaults(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	settings := backupScheduledSettingsSnapshot(app, nil)
	if settings["dailyTime"] != "02:00" {
		t.Fatalf("dailyTime = %#v, want 02:00", settings["dailyTime"])
	}
	if settings["tokenConfigured"] != false {
		t.Fatalf("tokenConfigured = %#v, want false", settings["tokenConfigured"])
	}
	if _, ok := settings["baseURL"]; ok {
		t.Fatal("scheduled settings must not include OpenList base URL")
	}
	if _, ok := settings["remotePath"]; ok {
		t.Fatal("scheduled settings must not include OpenList remote path")
	}
}

func TestBackupScheduledSettingsExposeRecentBackupTimes(t *testing.T) {
	root := t.TempDir()
	app := NewApp(root)
	app.config = config.DefaultConfig()
	scheduler := newBackupScheduler(app)
	scheduler.settings = app.config.Backup

	for _, timestamp := range []string{
		"2026-09-02T01:00:00Z",
		"2026-09-03T01:00:00Z",
		"2026-09-04T01:00:00Z",
		"2026-09-05T01:00:00Z",
	} {
		scheduler.recordSuccessAt(timestamp, "backup.zip")
	}

	want := []string{
		"2026-09-05T01:00:00Z",
		"2026-09-04T01:00:00Z",
		"2026-09-03T01:00:00Z",
	}
	settings := scheduler.snapshot()
	got, ok := settings["recentBackupTimes"].([]string)
	if !ok {
		t.Fatalf("recentBackupTimes = %#v, want []string", settings["recentBackupTimes"])
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("recentBackupTimes = %#v, want %#v", got, want)
	}

	persisted, err := config.Load(filepath.Join(root, "config.yaml"))
	if err != nil {
		t.Fatalf("reload config: %v", err)
	}
	if !reflect.DeepEqual(persisted.Backup.Schedule.RecentBackupTimes, want) {
		t.Fatalf("persisted recentBackupTimes = %#v, want %#v", persisted.Backup.Schedule.RecentBackupTimes, want)
	}

	reloadedScheduler := newBackupScheduler(&App{appRoot: root, config: persisted})
	if err := reloadedScheduler.loadLocalConfig(); err != nil {
		t.Fatalf("reload scheduler settings: %v", err)
	}
	if reloadedScheduler.state.Status != backupScheduleStatusSuccess || reloadedScheduler.state.LastSuccessAt != want[0] {
		t.Fatalf("reloaded scheduler state = %+v, want successful state at %s", reloadedScheduler.state, want[0])
	}
}

func TestBackupLocalDirectoryStaysInSyncWithSchedulerSettings(t *testing.T) {
	appRoot := t.TempDir()
	backupDirectory := filepath.Join(appRoot, "backups")
	if err := os.MkdirAll(backupDirectory, 0o755); err != nil {
		t.Fatalf("create backup directory: %v", err)
	}

	app := NewApp(appRoot)
	app.config = config.DefaultConfig()
	scheduler := newBackupScheduler(app)
	app.backupScheduler = scheduler

	if err := app.backupSetLocalDirectoryLocked(backupDirectory); err != nil {
		t.Fatalf("save local backup directory: %v", err)
	}
	if scheduler.settings.LocalDirectory != backupDirectory {
		t.Fatalf("scheduler local directory = %q, want %q", scheduler.settings.LocalDirectory, backupDirectory)
	}

	if _, err := scheduler.saveOpenList(map[string]string{
		"baseURL": "http://127.0.0.1:5244/dav",
		"token":   "secret-token",
	}); err != nil {
		t.Fatalf("save OpenList settings: %v", err)
	}

	persisted, err := config.Load(filepath.Join(appRoot, "config.yaml"))
	if err != nil {
		t.Fatalf("reload config: %v", err)
	}
	if persisted.Backup.LocalDirectory != backupDirectory {
		t.Fatalf("persisted local directory = %q, want %q", persisted.Backup.LocalDirectory, backupDirectory)
	}
}

func TestOpenListRemotePathCanBeClearedToUseRoot(t *testing.T) {
	next := config.DefaultConfig().Backup
	next.Channels.OpenList.RemotePath = "ant-chrome/backups"

	if err := applyOpenListInput(&next, map[string]string{"remotePath": ""}); err != nil {
		t.Fatalf("apply OpenList input: %v", err)
	}
	if next.Channels.OpenList.RemotePath != "" {
		t.Fatalf("remote path = %q, want empty root path", next.Channels.OpenList.RemotePath)
	}

	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.config.Backup.Channels.OpenList.BaseURL = "http://127.0.0.1:5244/dav"
	app.config.Backup.Channels.OpenList.Token = "secret-token"
	resolved, err := app.backupResolvedOpenListConfig(map[string]string{"remotePath": ""})
	if err != nil {
		t.Fatalf("resolve OpenList config: %v", err)
	}
	if resolved.RemotePath != "" {
		t.Fatalf("resolved remote path = %q, want empty root path", resolved.RemotePath)
	}
}

func TestBackupSchedulerRecordSuccessWithNotePreservesNote(t *testing.T) {
	scheduler := newBackupScheduler(NewApp(t.TempDir()))
	scheduler.recordSuccessWithNote("backup.zip", "已跳过运行中实例：测试实例")
	snap := scheduler.snapshot()
	if snap["status"] != backupScheduleStatusSuccess {
		t.Fatalf("status = %#v, want %q", snap["status"], backupScheduleStatusSuccess)
	}
	if snap["lastError"] != "已跳过运行中实例：测试实例" {
		t.Fatalf("lastError = %#v, want skip note", snap["lastError"])
	}
}

func containsString(value, target string) bool {
	for index := 0; index+len(target) <= len(value); index++ {
		if value[index:index+len(target)] == target {
			return true
		}
	}
	return false
}

type mockBackupRemoteClient struct {
	id         channels.ID
	mu         sync.Mutex
	files      map[string][]byte
	metadata   map[string][]byte
	modifiedAt map[string]string
	uploadErr  error
	deleteErr  error
	deleted    []string
}

func newMockBackupRemoteClient(id channels.ID) *mockBackupRemoteClient {
	return &mockBackupRemoteClient{
		id:         id,
		files:      make(map[string][]byte),
		metadata:   make(map[string][]byte),
		modifiedAt: make(map[string]string),
	}
}

func (m *mockBackupRemoteClient) ID() channels.ID { return m.id }

func (m *mockBackupRemoteClient) Test(context.Context) error { return nil }

func (m *mockBackupRemoteClient) List(context.Context) ([]channels.File, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]channels.File, 0, len(m.files))
	for name, data := range m.files {
		out = append(out, channels.File{
			Name:       name,
			Size:       int64(len(data)),
			ModifiedAt: m.modifiedAt[name],
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name > out[j].Name })
	return out, nil
}

func (m *mockBackupRemoteClient) Upload(_ context.Context, localPath, fileName string) (channels.File, error) {
	if m.uploadErr != nil {
		return channels.File{}, m.uploadErr
	}
	data, err := os.ReadFile(localPath)
	if err != nil {
		return channels.File{}, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.files[fileName] = data
	if m.modifiedAt[fileName] == "" {
		m.modifiedAt[fileName] = time.Now().UTC().Format(time.RFC3339)
	}
	return channels.File{
		Name:       fileName,
		Size:       int64(len(data)),
		ModifiedAt: m.modifiedAt[fileName],
	}, nil
}

func (m *mockBackupRemoteClient) UploadMetadata(_ context.Context, localPath, fileName string) (channels.File, error) {
	data, err := os.ReadFile(localPath)
	if err != nil {
		return channels.File{}, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.metadata[fileName] = data
	return channels.File{Name: fileName, Size: int64(len(data))}, nil
}

func (m *mockBackupRemoteClient) Download(context.Context, string, string) error {
	return fmt.Errorf("not implemented")
}

func (m *mockBackupRemoteClient) DownloadMetadata(context.Context, string, string) error {
	return fmt.Errorf("not implemented")
}

func (m *mockBackupRemoteClient) Delete(_ context.Context, fileName string) error {
	if m.deleteErr != nil {
		return m.deleteErr
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.deleted = append(m.deleted, fileName)
	delete(m.files, fileName)
	stem := strings.TrimSuffix(fileName, filepath.Ext(fileName))
	delete(m.metadata, stem+".json")
	delete(m.metadata, stem+".meta.json")
	delete(m.metadata, fileName+".meta.json")
	return nil
}

func setupBackupTestAppWithRunningAndStoppedProfiles(t *testing.T, allRunning bool) (*App, string) {
	t.Helper()
	oldFind := findBrowserUserDataProcesses
	t.Cleanup(func() { findBrowserUserDataProcesses = oldFind })

	root := t.TempDir()
	localBackupDir := filepath.Join(root, "local-backups")
	for _, relDir := range []string{
		"data/profile-running/Default",
		"data/profile-stopped/Default",
	} {
		if err := os.MkdirAll(filepath.Join(root, relDir), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.MkdirAll(localBackupDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "data/profile-running/Default/Preferences"), []byte("run"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "data/profile-stopped/Default/Preferences"), []byte("stop"), 0o644); err != nil {
		t.Fatal(err)
	}

	dbPath := filepath.Join(root, "data", "app.db")
	db, err := database.NewDB(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(); err != nil {
		t.Fatal(err)
	}
	if _, err := db.GetConn().Exec(`INSERT INTO browser_groups (group_id, group_name) VALUES ('grp-1', 'Backup Group')`); err != nil {
		t.Fatal(err)
	}

	cfg := config.DefaultConfig()
	cfg.Backup.LocalDirectory = localBackupDir
	if err := cfg.Save(filepath.Join(root, "config.yaml")); err != nil {
		t.Fatal(err)
	}

	app := NewApp(root)
	app.config = cfg
	app.db = db
	app.browserMgr = browser.NewManager(cfg, root)

	runningProfile := &browser.Profile{
		ProfileId:   "p-run",
		ProfileName: "运行中实例",
		UserDataDir: "profile-running",
		Running:     true,
	}
	stoppedProfile := &browser.Profile{
		ProfileId:   "p-stop",
		ProfileName: "停止实例",
		UserDataDir: "profile-stopped",
		Running:     allRunning,
	}
	app.browserMgr.Profiles["p-run"] = runningProfile
	app.browserMgr.Profiles["p-stop"] = stoppedProfile

	runningDir := app.browserMgr.ResolveUserDataDir(runningProfile)
	stoppedDir := app.browserMgr.ResolveUserDataDir(stoppedProfile)
	findBrowserUserDataProcesses = func(detectedDir string) ([]browserUserDataProcess, error) {
		if backupSamePath(detectedDir, runningDir) || (allRunning && backupSamePath(detectedDir, stoppedDir)) {
			return []browserUserDataProcess{{PID: 3456, CommandLine: `"C:\chrome.exe" --user-data-dir="` + detectedDir + `"`}}, nil
		}
		return nil, nil
	}
	return app, localBackupDir
}

func TestBackupCreatePackageAllowSkipRunning(t *testing.T) {
	app, localBackupDir := setupBackupTestAppWithRunningAndStoppedProfiles(t, false)

	// Without allowSkipRunning, BackupCreatePackage must reject running profiles.
	if _, err := app.BackupCreatePackage(map[string]string{
		"local": "true",
	}); err == nil || !strings.Contains(err.Error(), "stop running profiles before export") {
		t.Fatalf("BackupCreatePackage without allowSkipRunning err = %v, want stop running profiles error", err)
	}

	// With allowSkipRunning=true, BackupCreatePackage skips running profiles and returns details.
	res, err := app.BackupCreatePackage(map[string]string{
		"local":            "true",
		"allowSkipRunning": "true",
	})
	if err != nil {
		t.Fatalf("BackupCreatePackage with allowSkipRunning failed: %v", err)
	}
	skipped, ok := res["skippedProfiles"].([]string)
	if !ok || len(skipped) != 1 || skipped[0] != "运行中实例" {
		t.Fatalf("skippedProfiles = %#v, want [运行中实例]", res["skippedProfiles"])
	}
	skippedIDs, ok := res["skippedProfileIds"].([]string)
	if !ok || len(skippedIDs) != 1 || skippedIDs[0] != "p-run" {
		t.Fatalf("skippedProfileIds = %#v, want [p-run]", res["skippedProfileIds"])
	}
	warnings, ok := res["warnings"].([]string)
	if !ok || len(warnings) == 0 || !strings.Contains(warnings[0], "运行中实例") {
		t.Fatalf("warnings = %#v, want skip warning", res["warnings"])
	}
	msg, _ := res["message"].(string)
	if !strings.Contains(msg, "运行中实例") {
		t.Fatalf("message = %q, want skipped profile mention", msg)
	}
	zipPath, _ := res["zipPath"].(string)
	if !strings.HasPrefix(zipPath, localBackupDir) {
		t.Fatalf("zipPath = %q, want inside %q", zipPath, localBackupDir)
	}

	reader, err := zip.OpenReader(zipPath)
	if err != nil {
		t.Fatalf("open zip: %v", err)
	}
	defer reader.Close()
	var hasDB, hasStopped, hasRunning bool
	for _, f := range reader.File {
		name := filepath.ToSlash(f.Name)
		if name == "payload/app/database/app.db" {
			hasDB = true
		}
		if name == "payload/app/data/profile-stopped/Default/Preferences" {
			hasStopped = true
		}
		if strings.HasPrefix(name, "payload/app/data/profile-running") {
			hasRunning = true
		}
	}
	if !hasDB || !hasStopped || hasRunning {
		t.Fatalf("zip contents mismatch: hasDB=%v hasStopped=%v hasRunning=%v", hasDB, hasStopped, hasRunning)
	}
}

func TestBackupCreatePackageAllowSkipRunningWhenAllProfilesRunning(t *testing.T) {
	app, _ := setupBackupTestAppWithRunningAndStoppedProfiles(t, true)

	res, err := app.BackupCreatePackage(map[string]string{
		"local":            "true",
		"allowSkipRunning": "true",
	})
	if err != nil {
		t.Fatalf("BackupCreatePackage when all running failed: %v", err)
	}
	skipped, _ := res["skippedProfiles"].([]string)
	if len(skipped) != 2 {
		t.Fatalf("skippedProfiles = %#v, want 2 skipped profiles", res["skippedProfiles"])
	}
	zipPath, _ := res["zipPath"].(string)
	reader, err := zip.OpenReader(zipPath)
	if err != nil {
		t.Fatalf("open zip: %v", err)
	}
	defer reader.Close()
	hasDB := false
	for _, f := range reader.File {
		name := filepath.ToSlash(f.Name)
		if name == "payload/app/database/app.db" {
			hasDB = true
		}
		if strings.HasPrefix(name, "payload/app/data/profile-") {
			t.Fatalf("running profile directory should have been skipped: %s", name)
		}
	}
	if !hasDB {
		t.Fatal("SQLite snapshot missing when all profiles running")
	}
}

func TestBackupScheduledSettingsExtendedTargetsAndRetention(t *testing.T) {
	root := t.TempDir()
	localDir := filepath.Join(root, "backups")
	if err := os.MkdirAll(localDir, 0o755); err != nil {
		t.Fatal(err)
	}

	app := NewApp(root)
	app.config = config.DefaultConfig()
	app.config.Backup.LocalDirectory = localDir
	app.config.Backup.Channels.S3 = config.S3ChannelConfig{
		Endpoint:        "https://s3.example.com",
		Region:          "us-east-1",
		Bucket:          "backup-bucket",
		AccessKeyID:     "access-key",
		SecretAccessKey: "secret-key",
		ForcePathStyle:  true,
	}
	defer app.stopBackupScheduler()

	initial := app.BackupScheduledGetSettings()
	if initial["localConfigured"] != true || initial["s3Configured"] != true || initial["openlistConfigured"] != false {
		t.Fatalf("initial configured flags = %#v", initial)
	}
	if initial["retentionCount"] != 0 {
		t.Fatalf("initial retentionCount = %#v, want 0", initial["retentionCount"])
	}
	if targets, ok := initial["targets"].([]string); !ok || len(targets) != 0 {
		t.Fatalf("initial targets = %#v, want empty []string", initial["targets"])
	}

	// Reject negative retentionCount and invalid targets.
	if _, err := app.BackupScheduledSaveSettings(map[string]string{
		"retentionCount": "-2",
	}); err == nil {
		t.Fatal("expected error for negative retentionCount")
	}
	if _, err := app.BackupScheduledSaveSettings(map[string]string{
		"targets": `["local","ftp"]`,
	}); err == nil {
		t.Fatal("expected error for unsupported target")
	}

	saved, err := app.BackupScheduledSaveSettings(map[string]string{
		"enabled":        "true",
		"dailyTime":      "04:30",
		"targets":        `["local","s3","local"]`,
		"retentionCount": "5",
	})
	if err != nil {
		t.Fatalf("BackupScheduledSaveSettings failed: %v", err)
	}
	wantTargets := []string{"local", "s3"}
	if gotTargets, ok := saved["targets"].([]string); !ok || !reflect.DeepEqual(gotTargets, wantTargets) {
		t.Fatalf("saved targets = %#v, want %#v", saved["targets"], wantTargets)
	}
	if saved["retentionCount"] != 5 {
		t.Fatalf("saved retentionCount = %#v, want 5", saved["retentionCount"])
	}

	// Reload from disk and verify persistence.
	reloadedCfg, err := config.Load(filepath.Join(root, "config.yaml"))
	if err != nil {
		t.Fatalf("reload config: %v", err)
	}
	if !reflect.DeepEqual(reloadedCfg.Backup.Schedule.Targets, wantTargets) || reloadedCfg.Backup.Schedule.RetentionCount != 5 {
		t.Fatalf("reloaded schedule = %+v, want targets=%v retention=5", reloadedCfg.Backup.Schedule, wantTargets)
	}

	// Comma-separated targets parsing.
	savedComma, err := app.BackupScheduledSaveSettings(map[string]string{
		"enabled":        "true",
		"dailyTime":      "04:30",
		"targets":        "s3, local",
		"retentionCount": "3",
	})
	if err != nil {
		t.Fatalf("comma-separated targets save failed: %v", err)
	}
	if got, ok := savedComma["targets"].([]string); !ok || !reflect.DeepEqual(got, []string{"s3", "local"}) {
		t.Fatalf("comma-separated targets = %#v, want [s3 local]", savedComma["targets"])
	}
	if savedComma["retentionCount"] != 3 {
		t.Fatalf("retentionCount = %#v, want 3", savedComma["retentionCount"])
	}
}

func TestBackupSchedulerExecuteMultiTargetAndRetentionCleanup(t *testing.T) {
	app, localDir := setupBackupTestAppWithRunningAndStoppedProfiles(t, false)
	app.config.Backup.Channels.OpenList = config.OpenListChannelConfig{
		BaseURL: "https://openlist.example.test/dav",
		Token:   "secret-token",
	}
	app.config.Backup.Channels.S3 = config.S3ChannelConfig{
		Endpoint:        "https://s3.example.test",
		Bucket:          "backup-bucket",
		AccessKeyID:     "ak",
		SecretAccessKey: "sk",
		ForcePathStyle:  true,
	}
	app.config.Backup.Schedule = config.BackupScheduleConfig{
		Enabled:        true,
		DailyTime:      "02:00",
		Targets:        []string{"local", "openlist", "s3"},
		RetentionCount: 2,
	}

	// Seed older local files: 2 older scheduled backups + non-scheduled backups that MUST NOT be deleted.
	oldLocalScheduled := []string{
		"ant-chrome-backup-20260820-020000.zip",
		"ant-chrome-backup-20260820-020000.json",
		"ant-chrome-backup-20260820-020000.meta.json",
		"ant-chrome-backup-20260821-020000.zip",
		"ant-chrome-backup-20260821-020000.json",
	}
	keptLocalScheduled := []string{
		"ant-chrome-backup-20260824-020000.zip",
		"ant-chrome-backup-20260824-020000.json",
	}
	protectedNonScheduled := []string{
		"ant-chrome-profile-backup-single--Work--20260819-020000.zip",
		"ant-chrome-profile-backup-single--Work--20260819-020000.json",
		"custom-manual-backup.zip",
		"custom-manual-backup.json",
		"ant-chrome-backup-20260818-020000-1.zip",
	}
	for _, name := range append(append(append([]string(nil), oldLocalScheduled...), keptLocalScheduled...), protectedNonScheduled...) {
		if err := os.WriteFile(filepath.Join(localDir, name), []byte("data"), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	openListMock := newMockBackupRemoteClient(channels.OpenList)
	openListMock.files["ant-chrome-backup-20260820-020000.zip"] = []byte("old-ol-1")
	openListMock.metadata["ant-chrome-backup-20260820-020000.json"] = []byte("meta")
	openListMock.files["ant-chrome-backup-20260821-020000.zip"] = []byte("old-ol-2")
	openListMock.files["ant-chrome-backup-20260824-020000.zip"] = []byte("keep-ol")
	openListMock.files["ant-chrome-profile-backup-single--Work--20260819-020000.zip"] = []byte("profile-ol")

	s3Mock := newMockBackupRemoteClient(channels.S3)
	s3Mock.files["ant-chrome-backup-20260820-020000.zip"] = []byte("old-s3-1")
	s3Mock.metadata["ant-chrome-backup-20260820-020000.meta.json"] = []byte("meta")
	s3Mock.files["ant-chrome-backup-20260824-020000.zip"] = []byte("keep-s3")
	s3Mock.files["user-custom.zip"] = []byte("custom-s3")

	fixedNow := time.Date(2026, 8, 25, 2, 0, 0, 0, time.Local)
	scheduler := newBackupScheduler(app)
	scheduler.settings = app.config.Backup
	scheduler.nowFunc = func() time.Time { return fixedNow }
	scheduler.newOpenListClient = func(config.OpenListChannelConfig) (backupRemoteClient, error) {
		return openListMock, nil
	}
	scheduler.newS3Client = func(config.S3ChannelConfig) (backupRemoteClient, error) {
		return s3Mock, nil
	}

	scheduler.executeConfig(scheduler.settings)

	snap := scheduler.snapshot()
	if snap["status"] != backupScheduleStatusSuccess {
		t.Fatalf("status = %#v, lastError = %#v, want success", snap["status"], snap["lastError"])
	}
	lastError, _ := snap["lastError"].(string)
	if !strings.Contains(lastError, "已跳过运行中实例") || !strings.Contains(lastError, "运行中实例") {
		t.Fatalf("lastError = %q, want skipped running profile note", lastError)
	}

	newZipName := "ant-chrome-backup-20260825-020000.zip"
	if _, err := os.Stat(filepath.Join(localDir, newZipName)); err != nil {
		t.Fatalf("expected new local backup %s: %v", newZipName, err)
	}
	for _, deleted := range oldLocalScheduled {
		if _, err := os.Stat(filepath.Join(localDir, deleted)); !os.IsNotExist(err) {
			t.Fatalf("expected old local file %s to be deleted", deleted)
		}
	}
	for _, kept := range append(keptLocalScheduled, protectedNonScheduled...) {
		if _, err := os.Stat(filepath.Join(localDir, kept)); err != nil {
			t.Fatalf("expected protected/recent local file %s to remain: %v", kept, err)
		}
	}

	if _, exists := openListMock.files[newZipName]; !exists {
		t.Fatalf("openlist missing new upload %s", newZipName)
	}
	if _, exists := openListMock.files["ant-chrome-backup-20260820-020000.zip"]; exists {
		t.Fatal("openlist did not clean oldest scheduled backup 20260820")
	}
	if _, exists := openListMock.files["ant-chrome-backup-20260821-020000.zip"]; exists {
		t.Fatal("openlist did not clean second oldest scheduled backup 20260821")
	}
	if _, exists := openListMock.files["ant-chrome-backup-20260824-020000.zip"]; !exists {
		t.Fatal("openlist unexpectedly deleted recent scheduled backup 20260824")
	}
	if _, exists := openListMock.files["ant-chrome-profile-backup-single--Work--20260819-020000.zip"]; !exists {
		t.Fatal("openlist unexpectedly deleted single-profile backup")
	}

	if _, exists := s3Mock.files[newZipName]; !exists {
		t.Fatalf("s3 missing new upload %s", newZipName)
	}
	if _, exists := s3Mock.files["ant-chrome-backup-20260820-020000.zip"]; exists {
		t.Fatal("s3 did not clean oldest scheduled backup 20260820")
	}
	if _, exists := s3Mock.metadata["ant-chrome-backup-20260820-020000.meta.json"]; exists {
		t.Fatal("s3 did not clean oldest metadata")
	}
	if _, exists := s3Mock.files["ant-chrome-backup-20260824-020000.zip"]; !exists {
		t.Fatal("s3 unexpectedly deleted recent scheduled backup 20260824")
	}
	if _, exists := s3Mock.files["user-custom.zip"]; !exists {
		t.Fatal("s3 unexpectedly deleted custom backup")
	}
}

func TestBackupSchedulerPartialFailureAndTotalFailurePreserveRawErrors(t *testing.T) {
	app, localDir := setupBackupTestAppWithRunningAndStoppedProfiles(t, false)
	app.config.Backup.Channels.OpenList = config.OpenListChannelConfig{
		BaseURL: "https://openlist.example.test/dav",
		Token:   "secret-token",
	}
	app.config.Backup.Channels.S3 = config.S3ChannelConfig{
		Endpoint:        "https://s3.example.test",
		Bucket:          "backup-bucket",
		AccessKeyID:     "ak",
		SecretAccessKey: "sk",
		ForcePathStyle:  true,
	}

	// Case 1: Partial failure (local + s3 succeed, openlist fails with raw English error).
	openListFail := newMockBackupRemoteClient(channels.OpenList)
	openListFail.uploadErr = fmt.Errorf("dial tcp 10.0.0.1:5244: i/o timeout")
	s3OK := newMockBackupRemoteClient(channels.S3)

	scheduler := newBackupScheduler(app)
	scheduler.settings = app.config.Backup
	scheduler.settings.Schedule = config.BackupScheduleConfig{
		Enabled:   true,
		DailyTime: "02:00",
		Targets:   []string{"local", "openlist", "s3"},
	}
	scheduler.nowFunc = func() time.Time { return time.Date(2026, 8, 26, 2, 0, 0, 0, time.Local) }
	scheduler.newOpenListClient = func(config.OpenListChannelConfig) (backupRemoteClient, error) {
		return openListFail, nil
	}
	scheduler.newS3Client = func(config.S3ChannelConfig) (backupRemoteClient, error) {
		return s3OK, nil
	}

	scheduler.executeConfig(scheduler.settings)
	snap := scheduler.snapshot()
	if snap["status"] != backupScheduleStatusSuccess {
		t.Fatalf("partial failure status = %#v, want success (with partial error note)", snap["status"])
	}
	lastError, _ := snap["lastError"].(string)
	if !strings.Contains(lastError, "dial tcp 10.0.0.1:5244: i/o timeout") || !strings.Contains(lastError, "部分目标备份失败") {
		t.Fatalf("partial failure lastError = %q, want raw OpenList error preserved", lastError)
	}
	if _, err := os.Stat(filepath.Join(localDir, "ant-chrome-backup-20260826-020000.zip")); err != nil {
		t.Fatalf("local backup missing on partial failure: %v", err)
	}
	if _, exists := s3OK.files["ant-chrome-backup-20260826-020000.zip"]; !exists {
		t.Fatal("s3 backup missing on partial failure")
	}

	// Case 2: Total failure (all targets fail, raw errors preserved, status failed).
	s3Fail := newMockBackupRemoteClient(channels.S3)
	s3Fail.uploadErr = fmt.Errorf("S3 upload returned HTTP 403 Forbidden: AccessDenied")

	scheduler2 := newBackupScheduler(app)
	scheduler2.settings = app.config.Backup
	scheduler2.settings.Schedule = config.BackupScheduleConfig{
		Enabled:   true,
		DailyTime: "02:00",
		Targets:   []string{"openlist", "s3"},
	}
	scheduler2.nowFunc = func() time.Time { return time.Date(2026, 8, 27, 2, 0, 0, 0, time.Local) }
	scheduler2.newOpenListClient = func(config.OpenListChannelConfig) (backupRemoteClient, error) {
		return openListFail, nil
	}
	scheduler2.newS3Client = func(config.S3ChannelConfig) (backupRemoteClient, error) {
		return s3Fail, nil
	}

	scheduler2.executeConfig(scheduler2.settings)
	snap2 := scheduler2.snapshot()
	if snap2["status"] != backupScheduleStatusFailed {
		t.Fatalf("total failure status = %#v, want failed", snap2["status"])
	}
	lastError2, _ := snap2["lastError"].(string)
	if !strings.Contains(lastError2, "dial tcp 10.0.0.1:5244: i/o timeout") || !strings.Contains(lastError2, "AccessDenied") {
		t.Fatalf("total failure lastError = %q, want both raw errors preserved", lastError2)
	}
	if scheduler2.lastDate != "" {
		t.Fatalf("total failure lastDate = %q, want empty", scheduler2.lastDate)
	}
	if scheduler2.nextAttemptAt.IsZero() {
		t.Fatal("total failure should schedule retry")
	}
}

func TestBackupSchedulerInvalidLocalTargetPartialFailureAndRetentionRegexEdgeCases(t *testing.T) {
	app, localDir := setupBackupTestAppWithRunningAndStoppedProfiles(t, false)
	// Case 1: invalid local directory + failing OpenList + succeeding S3 -> status=success, both raw errors preserved.
	missingDir := filepath.Join(app.appRoot, "nonexistent-backup-dir")
	app.config.Backup.LocalDirectory = missingDir
	app.config.Backup.Channels.OpenList = config.OpenListChannelConfig{
		BaseURL: "https://openlist.example.test/dav",
		Token:   "secret-token",
	}
	app.config.Backup.Channels.S3 = config.S3ChannelConfig{
		Endpoint:        "https://s3.example.test",
		Bucket:          "backup-bucket",
		AccessKeyID:     "ak",
		SecretAccessKey: "sk",
		ForcePathStyle:  true,
	}

	openListFail := newMockBackupRemoteClient(channels.OpenList)
	openListFail.uploadErr = fmt.Errorf("connect: connection refused")
	s3OK := newMockBackupRemoteClient(channels.S3)

	scheduler := newBackupScheduler(app)
	scheduler.settings = app.config.Backup
	scheduler.settings.Schedule = config.BackupScheduleConfig{
		Enabled:   true,
		DailyTime: "02:00",
		Targets:   []string{"local", "openlist", "s3"},
	}
	scheduler.nowFunc = func() time.Time { return time.Date(2026, 8, 28, 2, 0, 0, 0, time.Local) }
	scheduler.newOpenListClient = func(config.OpenListChannelConfig) (backupRemoteClient, error) {
		return openListFail, nil
	}
	scheduler.newS3Client = func(config.S3ChannelConfig) (backupRemoteClient, error) {
		return s3OK, nil
	}

	scheduler.executeConfig(scheduler.settings)
	snap := scheduler.snapshot()
	if snap["status"] != backupScheduleStatusSuccess {
		t.Fatalf("status = %#v, want success when s3 succeeded", snap["status"])
	}
	lastErr, _ := snap["lastError"].(string)
	if !strings.Contains(lastErr, "local:") || !strings.Contains(lastErr, "connect: connection refused") {
		t.Fatalf("lastError = %q, want both local and openlist raw errors", lastErr)
	}

	// Case 2: retention regex boundary checks on localDir
	protected := []string{
		"ant-chrome-profile-20260801-020000.zip",
		"ant-chrome-profile-backup-single--A--20260801-020000.zip",
		"ant-chrome-backup-20260801-020000.zip.bak",
		"ant-chrome-backup-20260801-020000-custom.zip",
		"my-backup.zip",
	}
	scheduled := []string{
		"ant-chrome-backup-20260801-020000.zip",
		"ant-chrome-backup-20260802-020000.123456789.zip",
		"ant-chrome-backup-20260803-020000.zip",
	}
	for _, name := range append(protected, scheduled...) {
		if err := os.WriteFile(filepath.Join(localDir, name), []byte("zip"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := cleanupLocalScheduledBackups(localDir, 1); err != nil {
		t.Fatalf("cleanupLocalScheduledBackups failed: %v", err)
	}
	for _, name := range protected {
		if _, err := os.Stat(filepath.Join(localDir, name)); err != nil {
			t.Fatalf("protected file %s was unexpectedly deleted: %v", name, err)
		}
	}
	if _, err := os.Stat(filepath.Join(localDir, "ant-chrome-backup-20260803-020000.zip")); err != nil {
		t.Fatalf("newest scheduled backup was deleted: %v", err)
	}
	for _, oldName := range scheduled[:2] {
		if _, err := os.Stat(filepath.Join(localDir, oldName)); !os.IsNotExist(err) {
			t.Fatalf("old scheduled backup %s should have been deleted", oldName)
		}
	}
}
