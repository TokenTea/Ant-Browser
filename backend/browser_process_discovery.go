package backend

import (
	"errors"
	"fmt"
	"os"
	"strings"
	"time"
)

type browserUserDataProcess struct {
	PID            int    `json:"pid"`
	CommandLine    string `json:"commandLine"`
	ExecutablePath string `json:"executablePath,omitempty"`
}

type browserRuntimeDetection struct {
	PID            int
	ExecutablePath string
}

var findBrowserUserDataProcesses = findBrowserUserDataProcessesOS
var snapshotBrowserUserDataProcesses = snapshotBrowserUserDataProcessesOS
var terminateBrowserUserDataProcess = terminateBrowserUserDataProcessOS

func pickBrowserRuntimePID(processes []browserUserDataProcess) (browserRuntimeDetection, bool) {
	fallbackExecutablePath := ""
	for _, process := range processes {
		if exe := strings.TrimSpace(process.ExecutablePath); exe != "" {
			fallbackExecutablePath = exe
			break
		}
	}
	for _, process := range processes {
		if process.PID > 0 && !isBrowserChildProcessCommandLine(process.CommandLine) {
			exe := strings.TrimSpace(process.ExecutablePath)
			if exe == "" {
				exe = fallbackExecutablePath
			}
			return browserRuntimeDetection{PID: process.PID, ExecutablePath: exe}, true
		}
	}
	for _, process := range processes {
		if process.PID > 0 {
			exe := strings.TrimSpace(process.ExecutablePath)
			if exe == "" {
				exe = fallbackExecutablePath
			}
			return browserRuntimeDetection{PID: process.PID, ExecutablePath: exe}, true
		}
	}
	return browserRuntimeDetection{}, false
}

func detectBrowserRuntimeByUserDataDir(userDataDir string) (browserRuntimeDetection, bool) {
	userDataDir = strings.TrimSpace(userDataDir)
	if userDataDir == "" {
		return browserRuntimeDetection{}, false
	}

	processes, err := findBrowserUserDataProcesses(userDataDir)
	if err != nil || len(processes) == 0 {
		return browserRuntimeDetection{}, false
	}
	return pickBrowserRuntimePID(processes)
}

// terminateBrowserUserDataOrphans 结束同一用户数据目录下残留的主浏览器进程，
// 避免启动新实例时被 Chromium 单实例机制静默交接。
func terminateBrowserUserDataOrphans(userDataDir string, timeout time.Duration) (bool, error) {
	processes, err := findBrowserUserDataProcesses(userDataDir)
	if err != nil {
		return false, err
	}
	mainPID := 0
	for _, process := range processes {
		if process.PID <= 0 || isBrowserChildProcessCommandLine(process.CommandLine) {
			continue
		}
		mainPID = process.PID
		break
	}
	if mainPID <= 0 {
		return false, nil
	}
	if err := terminateBrowserUserDataProcess(mainPID, timeout); err != nil {
		return false, err
	}
	return true, nil
}

func isBrowserChildProcessCommandLine(commandLine string) bool {
	return strings.Contains(commandLine, "--type=")
}

func terminateBrowserProcessesByUserDataDir(userDataDir string, timeout time.Duration) (bool, error) {
	processes, err := findBrowserUserDataProcesses(userDataDir)
	if err != nil {
		return false, err
	}
	if len(processes) == 0 {
		return false, nil
	}

	var errs []error
	terminated := false
	for _, process := range processes {
		if process.PID <= 0 || process.PID == os.Getpid() {
			continue
		}
		terminated = true
		if err := terminateBrowserUserDataProcess(process.PID, timeout); err != nil {
			errs = append(errs, fmt.Errorf("pid %d: %w", process.PID, err))
		}
	}
	return terminated, errors.Join(errs...)
}
