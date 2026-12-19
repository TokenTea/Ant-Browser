package backend

import (
	"ant-chrome/backend/internal/logger"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

func (a *App) startBrowserProfileWithPlan(input browserStartInput, plan *browserStartPlan) (*BrowserProfile, error) {
	log := logger.New("Browser")
	profile := plan.profile

	cmd := exec.Command(plan.chromeBinaryPath, plan.args...)
	cmd.Dir = filepath.Dir(plan.chromeBinaryPath)
	cmd.Env = buildSanitizedBrowserProcessEnv(os.Environ())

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
		if synced := a.syncBrowserStartErrorToLiveProfile(input.ProfileID, profile); synced != nil {
			profile = synced
		}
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
		if synced := a.syncBrowserStartErrorToLiveProfile(input.ProfileID, profile); synced != nil {
			profile = synced
		}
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
		if synced := a.syncBrowserStartErrorToLiveProfile(input.ProfileID, profile); synced != nil {
			profile = synced
		}
		return profile, startErr
	}
	defer func() {
		if memoryLimitCleanup != nil {
			memoryLimitCleanup()
		}
	}()
	monitor.Start()

	a.browserMgr.Mutex.Lock()
	if !a.browserInstanceStartAllowed() {
		a.browserMgr.Mutex.Unlock()
		_ = a.stopProcessCmd(cmd)
		return nil, errBrowserStartRuntimeStopped
	}
	liveProfile, exists := a.browserMgr.Profiles[input.ProfileID]
	if !exists || liveProfile == nil {
		a.browserMgr.Mutex.Unlock()
		_ = a.stopProcessCmd(cmd)
		return nil, fmt.Errorf("实例启动失败：实例在启动过程中已被移除（ID=%s）", input.ProfileID)
	}
	runtimeWarning := profile.RuntimeWarning
	copyBrowserProfileMetadataFields(liveProfile, profile)
	a.markProfileLastLaunchArgsLocked(liveProfile, plan.args)
	a.markProfileRunningLocked(input.ProfileID, liveProfile, cmd, cmd.Process.Pid, runtimeWarning)
	a.setBrowserProcessMonitorLocked(input.ProfileID, monitor)
	if plan.acquiredProxyBridge.valid() {
		a.bindProfileProxyBridge(input.ProfileID, plan.acquiredProxyBridge)
		plan.releaseProxyBridge = false
	}
	resultSnapshot := copyBrowserProfileSnapshot(liveProfile)
	a.browserMgr.Mutex.Unlock()

	log.Info("实例启动（零 CDP）",
		logger.F("profile_id", input.ProfileID),
		logger.F("pid", resultSnapshot.Pid),
		logger.F("proxy", plan.effectiveProxy),
		logger.F("memory_limit_mb", resultSnapshot.MemoryLimitMB),
		logger.F("args", strings.Join(plan.args, " ")),
	)
	a.emitBrowserInstanceStarted(resultSnapshot, false)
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
	return resultSnapshot, nil
}

func describeChromeProcessStartError(chromeBinaryPath string, err error) string {
	raw := strings.TrimSpace(err.Error())
	lower := strings.ToLower(raw)

	switch {
	case strings.Contains(lower, "access is denied"),
		strings.Contains(lower, "permission denied"),
		strings.Contains(raw, "拒绝访问"):
		return fmt.Sprintf("实例启动失败：系统拒绝启动浏览器进程。可执行文件：%s。请检查文件权限、杀毒软件拦截，或尝试以管理员身份运行。", chromeBinaryPath)
	case strings.Contains(lower, "not a valid win32 application"),
		strings.Contains(raw, "不是有效的 win32 应用程序"),
		strings.Contains(raw, "不是有效的 Win32 应用程序"),
		strings.Contains(raw, "bad exe format"),
		strings.Contains(lower, "exec format error"),
		strings.Contains(lower, "cannot execute binary file"):
		return fmt.Sprintf("实例启动失败：当前浏览器内核与系统/架构不兼容。可执行文件：%s。请确认 Linux 环境使用的是对应架构的 Chrome 内核，而不是 Windows 可执行文件。", chromeBinaryPath)
	case strings.Contains(raw, "系统找不到指定的文件"),
		strings.Contains(lower, "file not found"),
		strings.Contains(lower, "no such file"),
		strings.Contains(lower, "cannot find the file"):
		return fmt.Sprintf("实例启动失败：浏览器可执行文件不存在。可执行文件：%s。请检查内核路径是否正确，或重新下载内核。", chromeBinaryPath)
	case strings.Contains(raw, "目录名称无效"),
		strings.Contains(lower, "directory name is invalid"):
		return fmt.Sprintf("实例启动失败：浏览器工作目录无效。当前目录：%s。请检查内核路径配置是否正确。", chromeBinaryPath)
	default:
		return fmt.Sprintf("实例启动失败：浏览器进程拉起失败。可执行文件：%s。原因：%s。请检查内核文件是否完整、启动参数是否正确，或是否被安全软件拦截。", chromeBinaryPath, raw)
	}
}
