package backend

import (
	"ant-chrome/backend/internal/logger"
	"path/filepath"
	"reflect"
	"strings"
)

var detectBrowserRuntimeForStartup = detectBrowserRuntimeByUserDataDir

func startupRecoveryPathKey(userDataDir string) string {
	trimmed := strings.TrimSpace(userDataDir)
	if trimmed == "" {
		return ""
	}
	if abs, err := filepath.Abs(trimmed); err == nil {
		trimmed = abs
	}
	trimmed = filepath.Clean(trimmed)
	trimmed = strings.TrimRight(trimmed, `\/`)
	return strings.ToLower(trimmed)
}

func (a *App) recoverBrowserRuntimeStates() {
	if a == nil || a.browserMgr == nil {
		return
	}

	useBatchSnapshot := reflect.ValueOf(detectBrowserRuntimeForStartup).Pointer() == reflect.ValueOf(detectBrowserRuntimeByUserDataDir).Pointer() &&
		reflect.ValueOf(findBrowserUserDataProcesses).Pointer() == reflect.ValueOf(findBrowserUserDataProcessesOS).Pointer()

	var snapshot map[string][]browserUserDataProcess
	if useBatchSnapshot {
		if loaded, err := snapshotBrowserUserDataProcesses(); err == nil && loaded != nil {
			snapshot = loaded
		}
	}

	recovered := 0
	a.browserMgr.Mutex.Lock()
	for profileId, profile := range a.browserMgr.Profiles {
		if profile == nil || profile.Running {
			continue
		}
		userDataDir := a.browserMgr.ResolveUserDataDir(profile)
		var detection browserRuntimeDetection
		var ok bool
		if snapshot != nil {
			key := startupRecoveryPathKey(userDataDir)
			if key != "" {
				detection, ok = pickBrowserRuntimePID(snapshot[key])
			}
		} else {
			detection, ok = detectBrowserRuntimeForStartup(userDataDir)
		}
		if !ok || detection.PID <= 0 {
			continue
		}
		a.markProfileRunningLocked(profileId, profile, nil, detection.PID, "")
		a.setRunningBrowserBinaryLocked(profileId, detection.ExecutablePath)
		recovered++
	}
	a.browserMgr.Mutex.Unlock()

	if recovered > 0 {
		logger.New("Browser").Info("已恢复保留中的浏览器实例状态", logger.F("count", recovered))
	}
}
