package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"os/exec"
	"testing"
	"time"
)

func TestBrowserInstanceStopDetachesMonitorBeforeKillNoFalseCrashError(t *testing.T) {
	oldTerminate := terminateBrowserProcessesForStopByDir
	terminateBrowserProcessesForStopByDir = func(string, time.Duration) (bool, error) { return false, nil }
	t.Cleanup(func() { terminateBrowserProcessesForStopByDir = oldTerminate })

	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.browserMgr = browser.NewManager(app.config, app.appRoot)

	cmd := exec.Command("powershell", "-NoProfile", "-Command", "Start-Sleep -Seconds 30")
	monitor, err := newBrowserProcessMonitor(cmd)
	if err != nil {
		t.Fatalf("newBrowserProcessMonitor: %v", err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatalf("cmd.Start: %v", err)
	}
	monitor.Start()

	profile := &browser.Profile{
		ProfileId:   "stop-no-crash",
		ProfileName: "Stop No Crash",
		UserDataDir: "stop-no-crash",
		Running:     true,
		Pid:         cmd.Process.Pid,
	}
	app.browserMgr.Profiles[profile.ProfileId] = profile
	app.browserMgr.BrowserProcesses[profile.ProfileId] = cmd
	app.browserProcessMonitors[profile.ProfileId] = monitor

	go app.waitBrowserProcess(profile.ProfileId, monitor)

	stopped, err := app.BrowserInstanceStop(profile.ProfileId)
	if err != nil {
		t.Fatalf("BrowserInstanceStop failed: %v", err)
	}
	<-monitor.Done()
	time.Sleep(50 * time.Millisecond)

	if stopped.Running || profile.Running {
		t.Fatalf("expected profile stopped")
	}
	if profile.LastError != "" {
		t.Fatalf("expected empty LastError on intentional stop, got %q", profile.LastError)
	}
}
