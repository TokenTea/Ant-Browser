package backend

import (
	"fmt"
	"strings"

	"ant-chrome/backend/internal/logger"
)

func (a *App) BrowserInstanceStatus(profileId string) (*BrowserProfile, error) {
	a.browserMgr.Mutex.Lock()
	defer a.browserMgr.Mutex.Unlock()
	profile, exists := a.browserMgr.Profiles[profileId]
	if !exists {
		return nil, fmt.Errorf("profile not found")
	}
	if !profile.Running {
		userDataDir := a.browserMgr.ResolveUserDataDir(profile)
		if detection, ok := detectBrowserRuntimeByUserDataDir(userDataDir); ok && detection.PID > 0 {
			a.markProfileRunningLocked(profileId, profile, nil, detection.PID, "")
			a.setRunningBrowserBinaryLocked(profileId, detection.ExecutablePath)
			logger.New("Browser").Warn("状态查询发现同一用户数据目录浏览器已运行，已同步实例状态",
				logger.F("profile_id", profileId),
				logger.F("user_data_dir", userDataDir),
				logger.F("pid", detection.PID),
			)
		}
	}
	return profile, nil
}

func (a *App) BrowserInstanceOpenUrl(profileId string, targetUrl string) (bool, error) {
	profileId = strings.TrimSpace(profileId)
	normalizedTargetURL := strings.TrimSpace(targetUrl)
	if normalizedTargetURL == "" {
		return false, fmt.Errorf("打开地址失败：目标地址不能为空")
	}

	log := logger.New("Browser")
	unlockProfile := a.lockProfileOp(profileId)
	defer unlockProfile()

	a.browserMgr.Mutex.Lock()
	profile, exists := a.browserMgr.Profiles[profileId]
	if !exists {
		a.browserMgr.Mutex.Unlock()
		return false, fmt.Errorf("打开地址失败：未找到实例配置（ID=%s）。请刷新列表后重试。", profileId)
	}
	trackedCmd := a.browserMgr.BrowserProcesses[profileId]
	if !profile.Running {
		userDataDir := a.browserMgr.ResolveUserDataDir(profile)
		if detection, ok := detectBrowserRuntimeByUserDataDir(userDataDir); ok && detection.PID > 0 {
			a.markProfileRunningLocked(profileId, profile, nil, detection.PID, "")
			a.setRunningBrowserBinaryLocked(profileId, detection.ExecutablePath)
			log.Warn("打开地址前发现同一用户数据目录浏览器已运行，已同步实例状态",
				logger.F("profile_id", profileId),
				logger.F("user_data_dir", userDataDir),
				logger.F("pid", detection.PID),
			)
		}
		if !profile.Running {
			a.browserMgr.Mutex.Unlock()
			return false, fmt.Errorf("打开地址失败：实例当前未运行，请先启动实例后再试。")
		}
	}
	if !isBrowserProfileLive(profile, trackedCmd) {
		stalePID := profile.Pid
		a.markProfileStoppedLocked(profileId, profile)
		profile.LastError = "打开地址失败：检测到实例运行状态已失效，请先重新启动实例。"
		a.browserMgr.Mutex.Unlock()

		log.Warn("检测到实例运行状态已失效，取消复用打开地址",
			logger.F("profile_id", profileId),
			logger.F("pid", stalePID),
		)
		a.emitRuntimeEvent("browser:instance:stopped", profileId)
		return false, fmt.Errorf("%s", profile.LastError)
	}

	snapshot := copyBrowserProfileSnapshot(profile)
	trackedBinaryPath := a.runningBrowserBinaryPathLocked(profile.ProfileId)
	a.browserMgr.Mutex.Unlock()
	fingerprintExpectedArgs := a.fingerprintCheckExpectedArgsFromProfile(snapshot)
	normalizedTargetURL = a.resolveFingerprintCheckStartURLForExpectedArgsAndProfileWithRuntime(snapshot.ProfileId, fingerprintExpectedArgs, snapshot, normalizedTargetURL, nil, fingerprintCheckRuntimeProxy{RunningBinaryPath: trackedBinaryPath})

	if err := a.openBrowserWindowForRunningProfile(snapshot, nil, []string{normalizedTargetURL}); err != nil {
		openErr := fmt.Errorf("打开地址失败：实例运行中，但复用现有会话打开页面失败：%w", err)
		log.Error("运行中实例打开地址失败",
			logger.F("profile_id", profileId),
			logger.F("target_url", normalizedTargetURL),
			logger.F("error", err.Error()),
			logger.F("reason", openErr.Error()),
		)
		return false, openErr
	}

	log.Info("复用运行中实例通过浏览器进程打开地址",
		logger.F("profile_id", profileId),
		logger.F("target_url", normalizedTargetURL),
	)
	_, _ = BringProfileWindowToFront(a, profileId)
	return true, nil
}

// BrowserInstanceBringToFront 将运行中实例的浏览器窗口恢复并切到前台（零 CDP Win32 HWND）。
func (a *App) BrowserInstanceBringToFront(profileId string) (bool, error) {
	return BringProfileWindowToFront(a, profileId)
}

// BringProfileWindowToFront 查找运行中实例的主窗口，恢复最小化并切到前台。
func BringProfileWindowToFront(a *App, profileId string) (bool, error) {
	if a == nil || a.browserMgr == nil {
		return false, fmt.Errorf("浏览器管理器未就绪")
	}
	trimmedID := strings.TrimSpace(profileId)
	if trimmedID == "" {
		return false, fmt.Errorf("实例 ID 不能为空")
	}

	a.browserMgr.Mutex.Lock()
	profile, exists := a.browserMgr.Profiles[trimmedID]
	if !exists || profile == nil {
		a.browserMgr.Mutex.Unlock()
		return false, fmt.Errorf("未找到浏览器实例（ID=%s）", trimmedID)
	}
	userDataDir := a.browserMgr.ResolveUserDataDir(profile)
	trackedCmd := a.browserMgr.BrowserProcesses[trimmedID]
	if !profile.Running {
		if detection, ok := detectBrowserRuntimeByUserDataDir(userDataDir); ok && detection.PID > 0 {
			a.markProfileRunningLocked(trimmedID, profile, nil, detection.PID, "")
			a.setRunningBrowserBinaryLocked(trimmedID, detection.ExecutablePath)
		}
		if !profile.Running {
			a.browserMgr.Mutex.Unlock()
			return false, nil
		}
	}
	if !isBrowserProfileLive(profile, trackedCmd) {
		a.markProfileStoppedLocked(trimmedID, profile)
		a.browserMgr.Mutex.Unlock()
		a.emitRuntimeEvent("browser:instance:stopped", trimmedID)
		return false, nil
	}
	target := profileWindowMarkerTarget{
		profileID:   trimmedID,
		profileName: profile.ProfileName,
		coreID:      profile.CoreId,
		pid:         profile.Pid,
		userDataDir: userDataDir,
	}
	a.browserMgr.Mutex.Unlock()

	return bringProfileWindowToFrontOS(target)
}
