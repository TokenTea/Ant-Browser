//go:build windows
// +build windows

package backend

import (
	"fmt"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

func findBrowserUserDataProcessesOS(userDataDir string) ([]browserUserDataProcess, error) {
	targetKey := normalizeWindowsPathKey(userDataDir)
	if targetKey == "" {
		return nil, nil
	}

	processes, err := snapshotWindowsProcesses(true)
	if err != nil {
		return nil, err
	}

	var list []browserUserDataProcess
	for _, proc := range processes {
		if proc.PID == 0 || proc.CommandLine == "" {
			continue
		}
		dir := extractUserDataDirFromCommandLine(proc.CommandLine)
		if dir == "" || normalizeWindowsPathKey(dir) != targetKey {
			continue
		}
		list = append(list, browserUserDataProcess{
			PID:            int(proc.PID),
			CommandLine:    proc.CommandLine,
			ExecutablePath: strings.TrimSpace(proc.ExePath),
		})
	}
	return list, nil
}

func snapshotBrowserUserDataProcessesOS() (map[string][]browserUserDataProcess, error) {
	processes, err := snapshotWindowsProcesses(true)
	if err != nil {
		return nil, err
	}

	grouped := make(map[string][]browserUserDataProcess)
	for _, proc := range processes {
		if proc.PID == 0 || proc.CommandLine == "" {
			continue
		}
		dir := extractUserDataDirFromCommandLine(proc.CommandLine)
		key := normalizeWindowsPathKey(dir)
		if key == "" {
			continue
		}
		grouped[key] = append(grouped[key], browserUserDataProcess{
			PID:            int(proc.PID),
			CommandLine:    proc.CommandLine,
			ExecutablePath: strings.TrimSpace(proc.ExePath),
		})
	}
	return grouped, nil
}

func terminateBrowserUserDataProcessOS(pid int, timeout time.Duration) error {
	if pid <= 0 {
		return nil
	}
	if timeout <= 0 {
		timeout = 5 * time.Second
	}

	softKillCmd := exec.Command("taskkill", "/PID", strconv.Itoa(pid), "/T")
	hideWindow(softKillCmd)
	_ = softKillCmd.Run()
	if waitProcessExitWindows(pid, timeout) {
		return nil
	}

	forceKillCmd := exec.Command("taskkill", "/F", "/PID", strconv.Itoa(pid), "/T")
	hideWindow(forceKillCmd)
	if err := forceKillCmd.Run(); err != nil {
		return err
	}
	if !waitProcessExitWindows(pid, 2*time.Second) {
		return fmt.Errorf("process still running")
	}
	return nil
}

// Unused import guard for strings if future edits adjust helper imports.
var _ = strings.TrimSpace
