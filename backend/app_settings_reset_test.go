package backend

import (
	"ant-chrome/backend/internal/config"
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestResetManagedSettingsResetsManagedConfigAndPreservesBackup(t *testing.T) {
	root := t.TempDir()
	app := NewApp(root)
	cfg := config.DefaultConfig()
	cfg.App.Name = "custom app"
	cfg.App.Window.Width = 1600
	cfg.Logging.Level = "debug"
	cfg.Browser.UserDataRoot = filepath.Join(root, "browser-data")
	cfg.Browser.MaxConcurrentInstances = 7
	cfg.Browser.BridgeCustomDNS = "1.1.1.1"
	cfg.Browser.DefaultBookmarks = []config.BrowserBookmark{{Name: "Custom", URL: "https://example.com"}}
	cfg.Backup.LocalDirectory = filepath.Join(root, "local-backups")
	cfg.Backup.Channels.OpenList.BaseURL = "https://openlist.example.com/dav"
	cfg.Backup.Channels.OpenList.Token = "openlist-token"
	cfg.Backup.Channels.S3.Endpoint = "https://s3.example.com"
	cfg.Backup.Channels.S3.Bucket = "backup-bucket"
	cfg.Backup.Channels.S3.AccessKeyID = "access-key"
	cfg.Backup.Channels.S3.SecretAccessKey = "secret-key"
	cfg.Backup.Schedule.Enabled = true
	cfg.Backup.Schedule.DailyTime = "03:15"
	cfg.Backup.Schedule.Targets = []string{"local", "openlist", "s3"}
	cfg.Backup.Schedule.RetentionCount = 5
	app.config = cfg

	if err := cfg.Save(filepath.Join(root, "config.yaml")); err != nil {
		t.Fatalf("save config: %v", err)
	}
	if err := saveBackupLocalConfig(filepath.Join(root, backupLocalConfigFileName), cfg.Backup); err != nil {
		t.Fatalf("save local backup config: %v", err)
	}

	scheduler := newBackupScheduler(app)
	scheduler.settings = cfg.Backup
	scheduler.configurationError = "old configuration error"
	scheduler.state = backupScheduleState{
		Status:         backupScheduleStatusSuccess,
		LastRunAt:      "2026-09-02T01:00:00Z",
		LastSuccessAt:  "2026-09-02T01:01:00Z",
		LastRemoteName: "backup.zip",
	}
	scheduler.lastDate = "2026-09-02"
	app.backupScheduler = scheduler

	if err := app.ResetManagedSettings(); err != nil {
		t.Fatalf("reset managed settings: %v", err)
	}

	defaults := config.DefaultConfig()
	if app.config.Logging.Level != defaults.Logging.Level {
		t.Fatalf("logging level = %q, want %q", app.config.Logging.Level, defaults.Logging.Level)
	}
	if app.config.App.Window != defaults.App.Window {
		t.Fatalf("window config = %+v, want %+v", app.config.App.Window, defaults.App.Window)
	}
	if app.config.Browser.MaxConcurrentInstances != defaults.Browser.MaxConcurrentInstances ||
		app.config.Browser.BridgeCustomDNS != defaults.Browser.BridgeCustomDNS ||
		len(app.config.Browser.DefaultBookmarks) != len(defaults.Browser.DefaultBookmarks) {
		t.Fatalf("browser global settings were not reset: %+v", app.config.Browser)
	}
	if app.config.App.Name != "custom app" {
		t.Fatalf("unmanaged app settings changed: %q", app.config.App.Name)
	}
	if app.config.Browser.UserDataRoot != filepath.Join(root, "browser-data") {
		t.Fatalf("unmanaged browser userDataRoot changed: %q", app.config.Browser.UserDataRoot)
	}

	// 严禁清空或覆盖 Backup 配置与 backup.local.yaml
	if app.config.Backup.LocalDirectory != filepath.Join(root, "local-backups") ||
		app.config.Backup.Channels.OpenList.BaseURL != "https://openlist.example.com/dav" ||
		app.config.Backup.Channels.OpenList.Token != "openlist-token" ||
		app.config.Backup.Channels.S3.Endpoint != "https://s3.example.com" ||
		app.config.Backup.Channels.S3.Bucket != "backup-bucket" ||
		!app.config.Backup.Schedule.Enabled ||
		app.config.Backup.Schedule.DailyTime != "03:15" ||
		app.config.Backup.Schedule.RetentionCount != 5 {
		t.Fatalf("backup config was unexpectedly modified by ResetManagedSettings: %+v", app.config.Backup)
	}

	if _, err := os.Stat(filepath.Join(root, backupLocalConfigFileName)); err != nil {
		t.Fatalf("backup local config should be preserved, stat error: %v", err)
	}
	if scheduler.state.Status != backupScheduleStatusSuccess || scheduler.lastDate != "2026-09-02" {
		t.Fatalf("scheduler state was unexpectedly cleared: state=%+v lastDate=%q", scheduler.state, scheduler.lastDate)
	}

	persisted, err := config.Load(filepath.Join(root, "config.yaml"))
	if err != nil {
		t.Fatalf("load persisted config: %v", err)
	}
	if persisted.Backup.LocalDirectory != filepath.Join(root, "local-backups") ||
		persisted.Backup.Channels.OpenList.BaseURL != "https://openlist.example.com/dav" ||
		!persisted.Backup.Schedule.Enabled ||
		persisted.Backup.Schedule.DailyTime != "03:15" {
		t.Fatalf("persisted backup settings were unexpectedly cleared: %+v", persisted.Backup)
	}
	if persisted.App.Name != "custom app" || persisted.Browser.UserDataRoot != filepath.Join(root, "browser-data") {
		t.Fatalf("persisted unmanaged settings changed: app=%+v browser.userDataRoot=%q", persisted.App, persisted.Browser.UserDataRoot)
	}
}

func TestResetManagedSettingsRequiresInitializedConfig(t *testing.T) {
	app := NewApp(t.TempDir())
	if err := app.ResetManagedSettings(); err == nil {
		t.Fatal("reset should fail when config is not initialized")
	}
}

func TestResetManagedSettingsPreservesExactBackupLocalYAMLBytes(t *testing.T) {
	root := t.TempDir()
	app := NewApp(root)
	cfg := config.DefaultConfig()
	cfg.Backup.LocalDirectory = filepath.Join(root, "local-backups")
	cfg.Backup.Channels.OpenList.Token = "openlist-secret"
	cfg.Backup.Channels.S3.SecretAccessKey = "s3-secret"
	app.config = cfg

	localPath := filepath.Join(root, backupLocalConfigFileName)
	if err := saveBackupLocalConfig(localPath, cfg.Backup); err != nil {
		t.Fatalf("save local backup config: %v", err)
	}
	beforeBytes, err := os.ReadFile(localPath)
	if err != nil {
		t.Fatalf("read backup.local.yaml before reset: %v", err)
	}

	if err := app.ResetManagedSettings(); err != nil {
		t.Fatalf("ResetManagedSettings failed: %v", err)
	}

	afterBytes, err := os.ReadFile(localPath)
	if err != nil {
		t.Fatalf("read backup.local.yaml after reset: %v", err)
	}
	if !bytes.Equal(beforeBytes, afterBytes) {
		t.Fatalf("backup.local.yaml modified by ResetManagedSettings:\nbefore=%s\nafter=%s", beforeBytes, afterBytes)
	}
}
