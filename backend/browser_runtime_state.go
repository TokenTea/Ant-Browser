package backend

import (
	"os"
	"os/exec"
	"path/filepath"
	stdruntime "runtime"
	"strings"
	"syscall"
	"time"
)

func copyBrowserProfileSnapshot(profile *BrowserProfile) *BrowserProfile {
	if profile == nil {
		return nil
	}
	snapshot := *profile
	snapshot.FingerprintArgs = append([]string{}, profile.FingerprintArgs...)
	snapshot.LaunchArgs = append([]string{}, profile.LaunchArgs...)
	snapshot.LastLaunchArgs = append([]string{}, profile.LastLaunchArgs...)
	snapshot.Tags = append([]string{}, profile.Tags...)
	snapshot.Keywords = append([]string{}, profile.Keywords...)
	return &snapshot
}

func browserInstanceEventPayload(profile *BrowserProfile, reused bool) map[string]interface{} {
	if profile == nil {
		return map[string]interface{}{}
	}
	return map[string]interface{}{
		"profileId":        profile.ProfileId,
		"profileName":      profile.ProfileName,
		"pid":              profile.Pid,
		"reused":           reused,
		"running":          profile.Running,
		"runtimeWarning":   profile.RuntimeWarning,
		"windowMarkerCode": profile.WindowMarkerCode,
	}
}

func (a *App) emitBrowserInstanceStarted(profile *BrowserProfile, reused bool) {
	if a == nil || profile == nil {
		return
	}
	a.emitRuntimeEvent("browser:instance:started", browserInstanceEventPayload(profile, reused))
}

func (a *App) runningBrowserBinaryPathLocked(profileId string) string {
	if a == nil {
		return ""
	}
	trimmed := strings.TrimSpace(a.runningBrowserBinaries[profileId])
	if trimmed != "" {
		return filepath.Clean(trimmed)
	}
	if a.browserMgr != nil {
		if trackedCmd := a.browserMgr.BrowserProcesses[profileId]; trackedCmd != nil {
			if cmdPath := strings.TrimSpace(trackedCmd.Path); cmdPath != "" {
				return filepath.Clean(cmdPath)
			}
		}
	}
	return ""
}

func (a *App) setRunningBrowserBinaryLocked(profileId string, exePath string) {
	if a == nil {
		return
	}
	trimmed := strings.TrimSpace(exePath)
	if trimmed == "" {
		return
	}
	if a.runningBrowserBinaries == nil {
		a.runningBrowserBinaries = make(map[string]string)
	}
	a.runningBrowserBinaries[profileId] = filepath.Clean(trimmed)
}

func (a *App) markProfileRunningLocked(profileId string, profile *BrowserProfile, cmd *exec.Cmd, pid int, runtimeWarning string) {
	if profile == nil {
		return
	}
	if a.browserProcessMonitors == nil {
		a.browserProcessMonitors = make(map[string]*browserProcessMonitor)
	}
	delete(a.browserProcessMonitors, profileId)
	delete(a.runningBrowserBinaries, profileId)
	profile.Running = true
	profile.Pid = pid
	profile.LastStartAt = time.Now().Format(time.RFC3339)
	profile.RuntimeWarning = runtimeWarning
	profile.LastError = ""
	if cmd != nil {
		a.browserMgr.BrowserProcesses[profileId] = cmd
		a.setRunningBrowserBinaryLocked(profileId, cmd.Path)
	}
	a.retainInstanceLaunchSlot(profileId)
	a.startProfileWindowMarkerLocked(profileId, profile)
	if cmd == nil && pid > 0 {
		monitor := newDetachedBrowserProcessMonitor()
		a.setBrowserProcessMonitorLocked(profileId, monitor)
		go a.waitDetachedBrowserByPID(profileId, pid, monitor)
	}
}

func (a *App) setBrowserProcessMonitorLocked(profileId string, monitor *browserProcessMonitor) {
	if a.browserProcessMonitors == nil {
		a.browserProcessMonitors = make(map[string]*browserProcessMonitor)
	}
	if monitor == nil {
		delete(a.browserProcessMonitors, profileId)
		return
	}
	a.browserProcessMonitors[profileId] = monitor
}

func (a *App) browserProcessMonitorIsCurrentLocked(profileId string, monitor *browserProcessMonitor) bool {
	if monitor == nil {
		return true
	}
	return a.browserProcessMonitors != nil && a.browserProcessMonitors[profileId] == monitor
}

func (a *App) browserProcessMonitorIsCurrent(profileId string, monitor *browserProcessMonitor) bool {
	if a == nil || a.browserMgr == nil || monitor == nil {
		return monitor == nil
	}
	a.browserMgr.Mutex.Lock()
	current := a.browserProcessMonitorIsCurrentLocked(profileId, monitor)
	a.browserMgr.Mutex.Unlock()
	return current
}

func (a *App) markProfileLastLaunchArgsLocked(profile *BrowserProfile, args []string) {
	if profile == nil {
		return
	}
	profile.LastLaunchArgs = append([]string{}, args...)
}

func isBrowserProfileLive(profile *BrowserProfile, trackedCmd *exec.Cmd) bool {
	if profile == nil || !profile.Running {
		return false
	}
	if profile.Pid > 0 && isProcessAlive(profile.Pid) {
		return true
	}
	if trackedCmd != nil && trackedCmd.Process != nil && trackedCmd.Process.Pid > 0 {
		return isProcessAlive(trackedCmd.Process.Pid)
	}
	return false
}

func browserProfileHasRuntime(a *App, profile *BrowserProfile, trackedCmd *exec.Cmd) bool {
	if profile == nil {
		return false
	}
	if isBrowserProfileLive(profile, trackedCmd) {
		return true
	}
	if trackedCmd != nil && trackedCmd.Process != nil && trackedCmd.Process.Pid > 0 && isProcessAlive(trackedCmd.Process.Pid) {
		return true
	}
	if a == nil || a.browserMgr == nil {
		return false
	}
	_, detected := detectBrowserRuntimeByUserDataDir(a.browserMgr.ResolveUserDataDir(profile))
	return detected
}

func isProcessAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	if stdruntime.GOOS == "windows" {
		alive, err := isProcessAliveWindows(pid)
		return err == nil && alive
	}

	process, err := os.FindProcess(pid)
	if err != nil || process == nil {
		return false
	}
	return process.Signal(syscall.Signal(0)) == nil
}
