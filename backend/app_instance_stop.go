package backend

import (
	"ant-chrome/backend/internal/logger"
	"fmt"
	"time"
)

var (
	detectBrowserRuntimeForStop           = detectBrowserRuntimeByUserDataDir
	terminateBrowserProcessesForStopByDir = terminateBrowserProcessesByUserDataDir
)

func (a *App) BrowserInstanceStop(profileId string) (*BrowserProfile, error) {
	log := logger.New("Browser")
	unlockProfile := a.lockProfileOp(profileId)
	defer unlockProfile()

	a.browserMgr.Mutex.Lock()
	profile, exists := a.browserMgr.Profiles[profileId]
	if !exists || profile == nil {
		a.browserMgr.Mutex.Unlock()
		return nil, fmt.Errorf("profile not found")
	}
	cmd := a.browserMgr.BrowserProcesses[profileId]
	monitor := a.browserProcessMonitors[profileId]
	// 先摘除当前监控句柄，避免主动停止杀死子进程时 waitBrowserProcess 误判为异常崩溃并覆写 LastError。
	delete(a.browserProcessMonitors, profileId)
	userDataDir := a.browserMgr.ResolveUserDataDir(profile)
	a.browserMgr.Mutex.Unlock()

	if cmd != nil && cmd.Process != nil {
		if err := a.stopBrowserProcess(cmd); err != nil {
			log.Error("实例停止失败", logger.F("profile_id", profileId), logger.F("error", err))
			a.browserMgr.Mutex.Lock()
			if monitor != nil && a.browserProcessMonitors[profileId] == nil {
				a.browserProcessMonitors[profileId] = monitor
			}
			if liveProfile, ok := a.browserMgr.Profiles[profileId]; ok && liveProfile != nil {
				liveProfile.LastError = err.Error()
				snapshot := copyBrowserProfileSnapshot(liveProfile)
				a.browserMgr.Mutex.Unlock()
				return snapshot, err
			}
			a.browserMgr.Mutex.Unlock()
			return nil, err
		}
	}

	var dirTerminated bool
	if userDataDir != "" {
		terminated, err := terminateBrowserProcessesForStopByDir(userDataDir, 5*time.Second)
		if err != nil {
			log.Error("停止实例关联浏览器进程失败", logger.F("profile_id", profileId), logger.F("user_data_dir", userDataDir), logger.F("error", err))
			a.browserMgr.Mutex.Lock()
			if monitor != nil && a.browserProcessMonitors[profileId] == nil {
				a.browserProcessMonitors[profileId] = monitor
			}
			if liveProfile, ok := a.browserMgr.Profiles[profileId]; ok && liveProfile != nil {
				liveProfile.LastError = err.Error()
				snapshot := copyBrowserProfileSnapshot(liveProfile)
				a.browserMgr.Mutex.Unlock()
				return snapshot, err
			}
			a.browserMgr.Mutex.Unlock()
			return nil, err
		}
		dirTerminated = terminated
	}

	a.browserMgr.Mutex.Lock()
	liveProfile, exists := a.browserMgr.Profiles[profileId]
	if !exists || liveProfile == nil {
		a.browserMgr.Mutex.Unlock()
		return nil, fmt.Errorf("profile not found")
	}
	a.markProfileStoppedLocked(profileId, liveProfile)
	snapshot := copyBrowserProfileSnapshot(liveProfile)
	a.browserMgr.Mutex.Unlock()

	if dirTerminated {
		log.Info("已按用户数据目录终止实例进程", logger.F("profile_id", profileId), logger.F("user_data_dir", userDataDir))
	}
	log.Info("实例停止", logger.F("profile_id", profileId))
	return snapshot, nil
}

func (a *App) BrowserInstanceRestart(profileId string) (*BrowserProfile, error) {
	if _, err := a.BrowserInstanceStop(profileId); err != nil {
		return nil, err
	}
	return a.BrowserInstanceStart(profileId)
}
