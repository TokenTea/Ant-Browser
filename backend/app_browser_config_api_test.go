package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func newBrowserSettingsTestApp(t *testing.T) *App {
	t.Helper()
	app := NewApp(t.TempDir())
	app.config = &config.Config{}
	app.config.Browser.UserDataRoot = "old-data"
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	return app
}

func TestSaveBrowserSettingsMigratesRelativeProfileDataRoot(t *testing.T) {
	app := newBrowserSettingsTestApp(t)
	profile := &browser.Profile{ProfileId: "profile-a", UserDataDir: "profile-a"}
	app.browserMgr.Profiles[profile.ProfileId] = profile

	oldDir := filepath.Join(app.appRoot, "old-data", profile.UserDataDir)
	newDir := filepath.Join(app.appRoot, "new-data", profile.UserDataDir)
	if err := os.MkdirAll(oldDir, 0o755); err != nil {
		t.Fatalf("create old profile directory: %v", err)
	}
	if err := os.WriteFile(filepath.Join(oldDir, "marker"), []byte("profile"), 0o644); err != nil {
		t.Fatalf("write profile marker: %v", err)
	}

	settings := app.GetBrowserSettings()
	settings.UserDataRoot = "new-data"
	if err := app.SaveBrowserSettings(settings); err != nil {
		t.Fatalf("SaveBrowserSettings() error = %v", err)
	}
	if app.config.Browser.UserDataRoot != "new-data" {
		t.Fatalf("user data root = %q, want new-data", app.config.Browser.UserDataRoot)
	}
	if _, err := os.Stat(oldDir); !os.IsNotExist(err) {
		t.Fatalf("old profile directory still exists, err = %v", err)
	}
	content, err := os.ReadFile(filepath.Join(newDir, "marker"))
	if err != nil || string(content) != "profile" {
		t.Fatalf("migrated marker = %q, err = %v", string(content), err)
	}
}

func TestSaveBrowserSettingsRejectsRunningProfileDataRootChange(t *testing.T) {
	app := newBrowserSettingsTestApp(t)
	profile := &browser.Profile{ProfileId: "profile-running", UserDataDir: "profile-running", Running: true}
	app.browserMgr.Profiles[profile.ProfileId] = profile

	settings := app.GetBrowserSettings()
	settings.UserDataRoot = "new-data"
	err := app.SaveBrowserSettings(settings)
	if err == nil || !strings.Contains(err.Error(), "正在运行") {
		t.Fatalf("SaveBrowserSettings() error = %v, want running-profile error", err)
	}
	if app.config.Browser.UserDataRoot != "old-data" {
		t.Fatalf("user data root changed after rejection: %q", app.config.Browser.UserDataRoot)
	}
}

func TestBrowserProfileDeleteStopsRunningProfileBeforeDelete(t *testing.T) {
	app := newBrowserSettingsTestApp(t)
	profile := &browser.Profile{ProfileId: "profile-running", ProfileName: "Running", UserDataDir: "profile-running", Running: true}
	app.browserMgr.Profiles[profile.ProfileId] = profile

	if err := app.BrowserProfileDelete(profile.ProfileId); err != nil {
		t.Fatalf("BrowserProfileDelete() error = %v", err)
	}
	if _, ok := app.browserMgr.Profiles[profile.ProfileId]; ok {
		t.Fatalf("profile remains after delete")
	}
	if profile.Running {
		t.Fatalf("profile was deleted while still marked running")
	}
}

func TestSaveBrowserSettingsValidatesDNSBeforeMigratingUserDataRoot(t *testing.T) {
	app := newBrowserSettingsTestApp(t)
	profile := &browser.Profile{ProfileId: "profile-a", UserDataDir: "profile-a"}
	app.browserMgr.Profiles[profile.ProfileId] = profile

	oldDir := filepath.Join(app.appRoot, "old-data", profile.UserDataDir)
	newDir := filepath.Join(app.appRoot, "new-data", profile.UserDataDir)
	if err := os.MkdirAll(oldDir, 0o755); err != nil {
		t.Fatalf("create old profile directory: %v", err)
	}
	if err := os.WriteFile(filepath.Join(oldDir, "marker"), []byte("profile"), 0o644); err != nil {
		t.Fatalf("write profile marker: %v", err)
	}

	settings := app.GetBrowserSettings()
	settings.UserDataRoot = "new-data"
	settings.BridgeCustomDNS = "invalid-dns-entry"
	err := app.SaveBrowserSettings(settings)
	if err == nil || !strings.Contains(err.Error(), "自定义桥接 DNS") {
		t.Fatalf("SaveBrowserSettings() error = %v, want DNS validation error", err)
	}
	if _, err := os.Stat(filepath.Join(oldDir, "marker")); err != nil {
		t.Fatalf("old profile marker should not be migrated when DNS is invalid: %v", err)
	}
	if _, err := os.Stat(newDir); !os.IsNotExist(err) {
		t.Fatalf("new profile directory should not exist when validation failed, err = %v", err)
	}
}

func TestSaveBrowserSettingsClampsNegativeConcurrencyAndRollsBackOnSaveError(t *testing.T) {
	app := newBrowserSettingsTestApp(t)
	initial := app.GetBrowserSettings()
	initial.MaxConcurrentInstances = -7
	initial.BridgeCustomDNS = "1.1.1.1"
	if err := app.SaveBrowserSettings(initial); err != nil {
		t.Fatalf("SaveBrowserSettings(clamped) error = %v", err)
	}
	got := app.GetBrowserSettings()
	if got.MaxConcurrentInstances != 0 {
		t.Fatalf("MaxConcurrentInstances = %d, want clamped 0", got.MaxConcurrentInstances)
	}
	if !got.AutoSyncDisplayScale {
		t.Fatalf("initial AutoSyncDisplayScale = false, want true")
	}

	// Make config.yaml path a directory so SaveLocked fails.
	cfgPath := app.resolveAppPath("config.yaml")
	_ = os.Remove(cfgPath)
	if err := os.MkdirAll(cfgPath, 0o755); err != nil {
		t.Fatalf("create blocking directory at config.yaml: %v", err)
	}

	failedUpdate := got
	failedUpdate.MaxConcurrentInstances = 9
	failedUpdate.BridgeCustomDNS = "8.8.8.8"
	failedUpdate.RestoreLastSession = true
	failedUpdate.AutoSyncDisplayScale = false
	failedUpdate.DefaultStartURLs = []string{"https://example.org"}
	if err := app.SaveBrowserSettings(failedUpdate); err == nil {
		t.Fatal("SaveBrowserSettings() unexpectedly succeeded when config.yaml is a directory")
	}

	afterFailure := app.GetBrowserSettings()
	if afterFailure.MaxConcurrentInstances != 0 || afterFailure.BridgeCustomDNS != "1.1.1.1" || afterFailure.RestoreLastSession || !afterFailure.AutoSyncDisplayScale {
		t.Fatalf("browser settings were not rolled back on SaveLocked failure: %+v", afterFailure)
	}
}

func TestBrowserSettingsConcurrentReadWriteRace(t *testing.T) {
	app := newBrowserSettingsTestApp(t)
	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			for iter := 0; iter < 15; iter++ {
				_ = app.GetBrowserSettings()
				_ = app.instanceLaunchLimit()
				s := app.GetBrowserSettings()
				if idx%2 == 0 {
					s.MaxConcurrentInstances = -1
				} else {
					s.MaxConcurrentInstances = 3
				}
				_ = app.SaveBrowserSettings(s)
			}
		}(i)
	}
	wg.Wait()
}

func TestCrossModuleConcurrentConfigAndCoreStoreRace(t *testing.T) {
	app := newBrowserSettingsTestApp(t)
	app.config.Browser.UserDataRoot = "data"
	app.config.Browser.Cores = []config.BrowserCore{
		{CoreId: "core-0", CoreName: "Core 0", CorePath: "chrome/core-0", IsDefault: true},
	}
	profile := &browser.Profile{ProfileId: "p-seed", ProfileName: "Seed", UserDataDir: "p-seed"}
	app.browserMgr.Profiles[profile.ProfileId] = profile

	var wg sync.WaitGroup
	for worker := 0; worker < 6; worker++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			for iter := 0; iter < 12; iter++ {
				switch (id + iter) % 5 {
				case 0:
					s := app.GetBrowserSettings()
					s.UserDataRoot = "data"
					s.MaxConcurrentInstances = iter % 3
					s.DefaultStartURLs = []string{"https://example.com"}
					_ = app.SaveBrowserSettings(s)
				case 1:
					if iter%2 == 0 {
						_ = app.SetLogLevel("debug")
					} else {
						_ = app.SetLogLevel("info")
					}
				case 2:
					coreID := fmt.Sprintf("core-%d-%d", id, iter%2)
					_ = app.BrowserCoreSave(BrowserCoreInput{
						CoreId:    coreID,
						CoreName:  "Core",
						CorePath:  "chrome/" + coreID,
						IsDefault: iter%4 == 0,
					})
					_ = app.BrowserCoreList()
					_ = app.BrowserCoreSetDefault("core-0")
				case 3:
					_, _ = app.browserMgr.Create(browser.ProfileInput{
						ProfileName: fmt.Sprintf("prof-%d-%d", id, iter),
					})
				case 4:
					_ = app.browserMgr.ResolveUserDataDir(profile)
				}
			}
		}(worker)
	}
	wg.Wait()
}

func TestSaveBrowserSettingsAutoSyncDisplayScaleDefaultAndRoundTrip(t *testing.T) {
	root := t.TempDir()
	cfgPath := filepath.Join(root, "config.yaml")
	if err := os.WriteFile(cfgPath, []byte("browser:\n  user_data_root: data\n"), 0o644); err != nil {
		t.Fatalf("write config.yaml: %v", err)
	}
	loaded, err := config.Load(cfgPath)
	if err != nil {
		t.Fatalf("config.Load(omitted auto_sync_display_scale) error = %v", err)
	}
	if !loaded.Browser.AutoSyncDisplayScaleEnabled() {
		t.Fatalf("omitted auto_sync_display_scale should default to enabled")
	}

	app := NewApp(root)
	app.config = loaded
	app.browserMgr = browser.NewManager(app.config, root)

	settings := app.GetBrowserSettings()
	if !settings.AutoSyncDisplayScale {
		t.Fatalf("GetBrowserSettings().AutoSyncDisplayScale = false, want true")
	}
	if !app.browserAutoSyncDisplayScale() {
		t.Fatalf("browserAutoSyncDisplayScale() = false, want true")
	}

	settings.AutoSyncDisplayScale = false
	if err := app.SaveBrowserSettings(settings); err != nil {
		t.Fatalf("SaveBrowserSettings(false) error = %v", err)
	}
	if app.browserAutoSyncDisplayScale() {
		t.Fatalf("browserAutoSyncDisplayScale() = true after saving false")
	}
	reloaded, err := config.Load(cfgPath)
	if err != nil {
		t.Fatalf("config.Load(after false) error = %v", err)
	}
	if reloaded.Browser.AutoSyncDisplayScale == nil || *reloaded.Browser.AutoSyncDisplayScale {
		t.Fatalf("reloaded AutoSyncDisplayScale = %#v, want *false", reloaded.Browser.AutoSyncDisplayScale)
	}

	settings.AutoSyncDisplayScale = true
	if err := app.SaveBrowserSettings(settings); err != nil {
		t.Fatalf("SaveBrowserSettings(true) error = %v", err)
	}
	reloadedTrue, err := config.Load(cfgPath)
	if err != nil {
		t.Fatalf("config.Load(after true) error = %v", err)
	}
	if !reloadedTrue.Browser.AutoSyncDisplayScaleEnabled() {
		t.Fatalf("reloaded AutoSyncDisplayScaleEnabled() = false after saving true")
	}
}
