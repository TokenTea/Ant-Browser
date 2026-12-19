//go:build windows
// +build windows

package backend

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/windows"
)

func killResidualRuntimeProcesses(appRoot string) error {
	appRoot = strings.TrimSpace(appRoot)
	if appRoot == "" {
		return nil
	}
	if _, err := os.Stat(appRoot); err != nil {
		return nil
	}

	absRoot, err := filepath.Abs(appRoot)
	if err != nil {
		absRoot = appRoot
	}
	rootPrefix := strings.ToLower(strings.TrimRight(filepath.Clean(absRoot), `\/`)) + `\`
	binPrefix := rootPrefix + `bin\`
	chromePrefix := rootPrefix + `chrome\`

	excludeLower := ""
	if exePath, exeErr := os.Executable(); exeErr == nil && strings.TrimSpace(exePath) != "" {
		if absExe, absErr := filepath.Abs(exePath); absErr == nil {
			excludeLower = strings.ToLower(filepath.Clean(absExe))
		} else {
			excludeLower = strings.ToLower(filepath.Clean(exePath))
		}
	}

	processes, err := snapshotWindowsProcesses(true)
	if err != nil {
		return fmt.Errorf("枚举残留进程失败: %w", err)
	}

	currentPID := uint32(os.Getpid())
	var targets []win32ProcessInfo
	for _, proc := range processes {
		if proc.PID == 0 || proc.PID == currentPID {
			continue
		}
		exeLower := strings.ToLower(filepath.Clean(strings.TrimSpace(proc.ExePath)))
		cmdLower := strings.ToLower(proc.CommandLine)

		// 若仍有属于当前安装根目录的浏览器实例在运行，不杀 bin\ 下的代理核心，以免断网。
		if exeLower != "" && strings.HasPrefix(exeLower, chromePrefix) {
			return nil
		}
		if cmdLower != "" && strings.Contains(cmdLower, "--user-data-dir") && strings.Contains(cmdLower, rootPrefix) {
			return nil
		}

		if exeLower != "" && strings.HasPrefix(exeLower, binPrefix) && (excludeLower == "" || exeLower != excludeLower) {
			targets = append(targets, proc)
		}
	}

	if len(targets) == 0 {
		return nil
	}

	var killed []win32ProcessInfo
	for _, target := range targets {
		handle, openErr := windows.OpenProcess(windows.PROCESS_TERMINATE|windows.SYNCHRONIZE, false, target.PID)
		if openErr != nil {
			continue
		}
		if termErr := windows.TerminateProcess(handle, 1); termErr == nil {
			killed = append(killed, target)
		}
		_ = windows.CloseHandle(handle)
	}

	if len(killed) == 0 {
		return nil
	}

	deadline := time.Now().Add(400 * time.Millisecond)
	for {
		allExited := true
		for _, proc := range killed {
			if !waitProcessExitWindows(int(proc.PID), 20*time.Millisecond) {
				allExited = false
				break
			}
		}
		if allExited || time.Now().After(deadline) {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	return nil
}
