package backend

import (
	"ant-chrome/backend/internal/logger"
	"fmt"
	"time"
)

func (a *App) waitBrowserProcess(profileId string, monitor *browserProcessMonitor) {
	err := monitor.Wait()
	if !a.browserProcessMonitorIsCurrent(profileId, monitor) {
		return
	}

	log := logger.New("Browser")
	profileName := profileId

	a.browserMgr.Mutex.Lock()
	if !a.browserProcessMonitorIsCurrentLocked(profileId, monitor) {
		a.browserMgr.Mutex.Unlock()
		return
	}
	profile, exists := a.browserMgr.Profiles[profileId]
	wasRunning := exists && profile.Running
	if exists {
		profileName = profile.ProfileName
		a.markProfileStoppedLocked(profileId, profile)
	}
	if wasRunning && err != nil && exists && profile != nil {
		profile.LastError = fmt.Sprintf("实例运行异常退出：%s", err.Error())
	}
	a.browserMgr.Mutex.Unlock()

	if wasRunning && err != nil {
		log.Error("浏览器进程异常退出", logger.F("profile_id", profileId), logger.F("profile_name", profileName), logger.F("error", err))
		a.emitRuntimeEvent("browser:instance:crashed", map[string]interface{}{
			"profileId":   profileId,
			"profileName": profileName,
			"error":       err.Error(),
		})
	} else {
		a.emitRuntimeEvent("browser:instance:stopped", profileId)
	}
}

func (a *App) waitDetachedBrowserByPID(profileId string, pid int, monitor *browserProcessMonitor) {
	const (
		pollInterval = 500 * time.Millisecond
		maxMisses    = 3
	)

	log := logger.New("Browser")
	misses := 0
	for {
		if !a.browserProcessMonitorIsCurrent(profileId, monitor) {
			return
		}
		if isProcessAlive(pid) {
			misses = 0
			time.Sleep(pollInterval)
			continue
		}

		misses++
		if misses < maxMisses {
			time.Sleep(pollInterval)
			continue
		}

		profileName := profileId
		a.browserMgr.Mutex.Lock()
		if !a.browserProcessMonitorIsCurrentLocked(profileId, monitor) {
			a.browserMgr.Mutex.Unlock()
			return
		}
		profile, exists := a.browserMgr.Profiles[profileId]
		if !exists || !profile.Running || profile.Pid != pid {
			a.browserMgr.Mutex.Unlock()
			return
		}
		profileName = profile.ProfileName
		a.markProfileStoppedLocked(profileId, profile)
		a.browserMgr.Mutex.Unlock()

		log.Info("检测到浏览器进程已退出，实例已停止",
			logger.F("profile_id", profileId),
			logger.F("profile_name", profileName),
			logger.F("pid", pid),
		)
		a.emitRuntimeEvent("browser:instance:stopped", profileId)
		return
	}
}
