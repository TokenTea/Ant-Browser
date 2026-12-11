package backend

import (
	"ant-chrome/backend/internal/logger"
	"fmt"
	"os/exec"
	"path/filepath"
	"strings"
)

func (a *App) startBrowserProfileWithPlan(input browserStartInput, plan *browserStartPlan) (*BrowserProfile, error) {
	log := logger.New("Browser")
	profile := plan.profile
	a.markProfileLastLaunchArgsLocked(profile, plan.args)

	cmd := exec.Command(plan.chromeBinaryPath, plan.args...)
	cmd.Dir = filepath.Dir(plan.chromeBinaryPath)

	monitor, err := newBrowserProcessMonitor(cmd)
	if err != nil {
		startErr := fmt.Errorf("实例启动失败：无法建立浏览器错误输出捕获。可执行文件：%s。原因：%v。", plan.chromeBinaryPath, err)
		log.Error("浏览器错误输出捕获初始化失败",
			logger.F("profile_id", input.ProfileID),
			logger.F("chrome", plan.chromeBinaryPath),
			logger.F("error", err.Error()),
			logger.F("reason", startErr.Error()),
		)
		profile.LastError = startErr.Error()
		return profile, startErr
	}
	if err := cmd.Start(); err != nil {
		startErr := fmt.Errorf("%s", describeChromeProcessStartError(plan.chromeBinaryPath, err))
		log.Error("浏览器进程启动失败",
			logger.F("profile_id", input.ProfileID),
			logger.F("chrome", plan.chromeBinaryPath),
			logger.F("error", err.Error()),
			logger.F("reason", startErr.Error()),
		)
		profile.LastError = startErr.Error()
		return profile, startErr
	}
	memoryLimitCleanup, err := applyBrowserProcessMemoryLimit(cmd, profile.MemoryLimitMB)
	if err != nil {
		_ = a.stopProcessCmd(cmd)
		startErr := fmt.Errorf("实例启动失败：无法应用实例内存限制 %d MB。原因：%v。", profile.MemoryLimitMB, err)
		log.Error("浏览器进程内存限制应用失败",
			logger.F("profile_id", input.ProfileID),
			logger.F("chrome", plan.chromeBinaryPath),
			logger.F("memory_limit_mb", profile.MemoryLimitMB),
			logger.F("error", err.Error()),
			logger.F("reason", startErr.Error()),
		)
		profile.LastError = startErr.Error()
		return profile, startErr
	}
	defer func() {
		if memoryLimitCleanup != nil {
			memoryLimitCleanup()
		}
	}()
	monitor.Start()

	a.markProfileRunningLocked(input.ProfileID, profile, cmd, cmd.Process.Pid, "")
	a.setBrowserProcessMonitorLocked(input.ProfileID, monitor)
	if plan.acquiredProxyBridge.valid() {
		a.bindProfileProxyBridge(input.ProfileID, plan.acquiredProxyBridge)
		plan.releaseProxyBridge = false
	}
	log.Info("实例启动（零 CDP）",
		logger.F("profile_id", input.ProfileID),
		logger.F("pid", profile.Pid),
		logger.F("proxy", plan.effectiveProxy),
		logger.F("memory_limit_mb", profile.MemoryLimitMB),
		logger.F("args", strings.Join(plan.args, " ")),
	)
	a.emitBrowserInstanceStarted(profile, false)
	cleanup := memoryLimitCleanup
	memoryLimitCleanup = nil
	go func() {
		defer func() {
			if cleanup != nil {
				cleanup()
			}
		}()
		a.waitBrowserProcess(input.ProfileID, monitor)
	}()
	return profile, nil
}
