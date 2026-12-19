//go:build windows
// +build windows

package backend

import (
	"path/filepath"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	processCommandLineInformation = 60

	ntStatusInfoLengthMismatch = uint32(0xC0000004)
	ntStatusBufferOverflow     = uint32(0x80000005)
	ntStatusBufferTooSmall     = uint32(0xC0000023)
	maxProcessCommandLineBytes = uint32(256 * 1024)
)

var (
	modNtdll                      = windows.NewLazySystemDLL("ntdll.dll")
	procNtQueryInformationProcess = modNtdll.NewProc("NtQueryInformationProcess")
)

type win32ProcessInfo struct {
	PID         uint32
	ExeName     string
	ExePath     string
	CommandLine string
}

type ntUnicodeString struct {
	Length        uint16
	MaximumLength uint16
	Buffer        *uint16
}

func snapshotWindowsProcesses(needCommandLine bool) ([]win32ProcessInfo, error) {
	snapshot, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil, err
	}
	defer windows.CloseHandle(snapshot)

	var entry windows.ProcessEntry32
	entry.Size = uint32(unsafe.Sizeof(entry))
	if err := windows.Process32First(snapshot, &entry); err != nil {
		return nil, err
	}

	result := make([]win32ProcessInfo, 0, 128)
	for {
		pid := entry.ProcessID
		if pid != 0 && pid != 4 {
			exeName := windows.UTF16ToString(entry.ExeFile[:])
			info := win32ProcessInfo{
				PID:     pid,
				ExeName: exeName,
			}
			handle, openErr := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
			if openErr == nil {
				info.ExePath = queryProcessImagePathWindows(handle)
				if needCommandLine {
					if cmdLine, ok := queryProcessCommandLineWindows(handle); ok {
						info.CommandLine = cmdLine
					}
				}
				_ = windows.CloseHandle(handle)
			}
			result = append(result, info)
		}

		if err := windows.Process32Next(snapshot, &entry); err != nil {
			break
		}
	}
	return result, nil
}

func queryProcessImagePathWindows(handle windows.Handle) string {
	buf := make([]uint16, 1024)
	size := uint32(len(buf))
	if err := windows.QueryFullProcessImageName(handle, 0, &buf[0], &size); err != nil {
		return ""
	}
	if size == 0 || int(size) > len(buf) {
		return ""
	}
	return windows.UTF16ToString(buf[:size])
}

func queryProcessCommandLineWindows(handle windows.Handle) (string, bool) {
	buf := make([]byte, 4096)
	var retLen uint32
	r1, _, _ := procNtQueryInformationProcess.Call(
		uintptr(handle),
		uintptr(processCommandLineInformation),
		uintptr(unsafe.Pointer(&buf[0])),
		uintptr(len(buf)),
		uintptr(unsafe.Pointer(&retLen)),
	)
	status := uint32(r1)
	if (status == ntStatusInfoLengthMismatch || status == ntStatusBufferTooSmall || status == ntStatusBufferOverflow) &&
		retLen > uint32(len(buf)) && retLen <= maxProcessCommandLineBytes {
		buf = make([]byte, retLen)
		retLen = 0
		r1, _, _ = procNtQueryInformationProcess.Call(
			uintptr(handle),
			uintptr(processCommandLineInformation),
			uintptr(unsafe.Pointer(&buf[0])),
			uintptr(len(buf)),
			uintptr(unsafe.Pointer(&retLen)),
		)
		status = uint32(r1)
	}
	if status != 0 || len(buf) < int(unsafe.Sizeof(ntUnicodeString{})) {
		return "", false
	}

	us := (*ntUnicodeString)(unsafe.Pointer(&buf[0]))
	if us.Buffer == nil || us.Length == 0 || us.Length%2 != 0 {
		return "", false
	}
	bufStart := uintptr(unsafe.Pointer(&buf[0]))
	bufEnd := bufStart + uintptr(len(buf))
	strPtr := uintptr(unsafe.Pointer(us.Buffer))
	byteLen := uintptr(us.Length)
	if strPtr < bufStart || strPtr > bufEnd || byteLen > bufEnd-strPtr {
		return "", false
	}
	chars := unsafe.Slice(us.Buffer, int(us.Length/2))
	return windows.UTF16ToString(chars), true
}

func extractUserDataDirFromCommandLine(cmd string) string {
	lower := strings.ToLower(cmd)
	searchFrom := 0
	for {
		idx := strings.Index(lower[searchFrom:], "--user-data-dir")
		if idx < 0 {
			return ""
		}
		pos := searchFrom + idx
		// Ensure flag boundary (start of string or whitespace/quote before `--`)
		if pos > 0 {
			prev := cmd[pos-1]
			if prev != ' ' && prev != '\t' && prev != '"' {
				searchFrom = pos + len("--user-data-dir")
				continue
			}
		}
		rest := cmd[pos+len("--user-data-dir"):]
		if len(rest) == 0 {
			return ""
		}
		var value string
		switch rest[0] {
		case '=':
			value = rest[1:]
		case ' ', '\t':
			value = strings.TrimLeft(rest, " \t")
		default:
			searchFrom = pos + len("--user-data-dir")
			continue
		}
		if len(value) == 0 {
			return ""
		}
		if value[0] == '"' {
			end := strings.IndexByte(value[1:], '"')
			if end < 0 {
				return strings.TrimSpace(value[1:])
			}
			return strings.TrimSpace(value[1 : 1+end])
		}
		end := strings.IndexAny(value, " \t\r\n")
		if end < 0 {
			return strings.TrimSpace(value)
		}
		return strings.TrimSpace(value[:end])
	}
}

func normalizeWindowsPathKey(path string) string {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return ""
	}
	if abs, err := filepath.Abs(trimmed); err == nil {
		trimmed = abs
	}
	trimmed = filepath.Clean(trimmed)
	trimmed = strings.TrimRight(trimmed, `\/`)
	return strings.ToLower(trimmed)
}
