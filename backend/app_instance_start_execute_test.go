package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"testing"
	"time"
)

func TestBrowserInstanceStopTerminatesProcessesByUserDataDir(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.browserMgr = browser.NewManager(app.config, t.TempDir())
	profile := &BrowserProfile{
		ProfileId:   "profile-recovered-stop",
		ProfileName: "recovered-stop",
		UserDataDir: "recovered-stop",
		Running:     true,
		Pid:         4321,
	}
	app.browserMgr.Profiles[profile.ProfileId] = profile

	originalTerminate := terminateBrowserProcessesForStopByDir
	terminatedDir := ""
	terminateBrowserProcessesForStopByDir = func(userDataDir string, _ time.Duration) (bool, error) {
		terminatedDir = userDataDir
		return true, nil
	}
	t.Cleanup(func() {
		terminateBrowserProcessesForStopByDir = originalTerminate
	})

	stopped, err := app.BrowserInstanceStop(profile.ProfileId)
	if err != nil {
		t.Fatalf("BrowserInstanceStop() error = %v", err)
	}
	if terminatedDir == "" {
		t.Fatal("terminateBrowserProcessesForStopByDir was not called")
	}
	if stopped.Running || stopped.Pid != 0 {
		t.Fatalf("stopped profile runtime = %+v, want cleared", stopped)
	}
	if stopped.LastStopAt == "" {
		t.Fatal("stop did not record LastStopAt")
	}
}
