//go:build windows
// +build windows

package backend

import (
	"os"
	"strings"
	"testing"
	"time"
)

func TestSnapshotWindowsProcessesFindsCurrentProcess(t *testing.T) {
	startedAt := time.Now()
	processes, err := snapshotWindowsProcesses(true)
	elapsed := time.Since(startedAt)
	if err != nil {
		t.Fatalf("snapshotWindowsProcesses error = %v", err)
	}
	currentPID := uint32(os.Getpid())
	var matched *win32ProcessInfo
	for i := range processes {
		if processes[i].PID == currentPID {
			matched = &processes[i]
			break
		}
	}
	if matched == nil {
		t.Fatalf("current pid %d not found in %d processes", currentPID, len(processes))
	}
	if strings.TrimSpace(matched.ExePath) == "" {
		t.Fatalf("matched process ExePath is empty: %+v", *matched)
	}
	if strings.TrimSpace(matched.CommandLine) == "" {
		t.Fatalf("matched process CommandLine is empty: %+v", *matched)
	}
	t.Logf("scanned %d processes in %s (pid=%d exe=%s)", len(processes), elapsed, matched.PID, matched.ExePath)
}

func TestExtractUserDataDirFromCommandLine(t *testing.T) {
	tests := []struct {
		name string
		cmd  string
		want string
	}{
		{
			name: "quoted with spaces",
			cmd:  `"C:\Program Files\Chrome\chrome.exe" --flag=1 --user-data-dir="D:\My Profiles\Test 01\" --no-first-run`,
			want: `D:\My Profiles\Test 01\`,
		},
		{
			name: "unquoted",
			cmd:  `chrome.exe --user-data-dir=D:\data\p1 --type=renderer`,
			want: `D:\data\p1`,
		},
		{
			name: "space separated quoted",
			cmd:  `chrome.exe --user-data-dir "D:\data\space dir" --lang=en-US`,
			want: `D:\data\space dir`,
		},
		{
			name: "missing flag",
			cmd:  `chrome.exe --no-first-run`,
			want: ``,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := extractUserDataDirFromCommandLine(tc.cmd); got != tc.want {
				t.Fatalf("extractUserDataDirFromCommandLine() = %q, want %q", got, tc.want)
			}
		})
	}
}
