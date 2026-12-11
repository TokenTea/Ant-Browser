package backend

import (
	"ant-chrome/backend/internal/logger"
	"fmt"
	"time"
)

var (
	detectBrowserRuntimeForStop              = detectBrowserRuntimeByUserDataDir
	terminateBrowserProcessesForStopByDir    = terminateBrowserProcessesByUserDataDir
)

func (a *App) BrowserInstanceStop(profileId string) (*BrowserProfile, error) {
	log := logger.New("Browser")
	a.browserMgr.Mutex.Lock()
	defer a.browserMgr.Mutex.Unlock()

	profile, exists := a.browserMgr.Profiles[profileId]
	if !exists {
		return nil, fmt.Errorf("profile not found")
	}

	cmd := a.browserMgr.BrowserProcesses[profileId]
	if cmd != nil && cmd.Process != nil {
		if err := a.stopBrowserProcess(cmd); err != nil {
			log.Error("实例停止失败", logger.F("profile_id", profileId), logger.F("error", err))
			profile.LastError = err.Error()
			return profile, err
		}
	}

	userDataDir := a.browserMgr.ResolveUserDataDir(profile)
	if userDataDir != "" {
		if terminated, err := terminateBrowserProcessesForStopByDir(userDataDir, 5*time.Second); err != nil {
			log.Error("停止实例关联浏览器进程失败", logger.F("profile_id", profileId), logger.F("user_data_dir", userDataDir), logger.F("error", err))
			profile.LastError = err.Error()
			return profile, err
		} else if terminated {
			log.Info("已按用户数据目录终止实例进程", logger.F("profile_id", profileId), logger.F("user_data_dir", userDataDir))
		}
	}

	a.markProfileStoppedLocked(profileId, profile)
	log.Info("实例停止", logger.F("profile_id", profileId))
	return profile, nil
}

func (a *App) BrowserInstanceRestart(profileId string) (*BrowserProfile, error) {
	if _, err := a.BrowserInstanceStop(profileId); err != nil {
		return nil, err
	}
	return a.BrowserInstanceStart(profileId)
}
