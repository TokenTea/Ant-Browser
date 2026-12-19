//go:build windows
// +build windows

package backend

import (
	"bytes"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

var mainApplicationWindowIconState struct {
	sync.Mutex
	resourcePath string
	appliedHWND  uintptr
	bigIcon      uintptr
	smallIcon    uintptr
}

func ApplyMainApplicationWindowIcon(appRoot, expectedTitle string, fallbackIcon []byte) {
	resourcePath := resolveMainApplicationWindowIconPath(appRoot, fallbackIcon)
	if strings.TrimSpace(resourcePath) == "" {
		return
	}

	windowsForApp := findTopLevelWindowsForProfileMarker(uint32(os.Getpid()))
	window, ok := selectMainApplicationWindow(windowsForApp, expectedTitle)
	if !ok {
		return
	}

	mainApplicationWindowIconState.Lock()
	defer mainApplicationWindowIconState.Unlock()

	if mainApplicationWindowIconState.appliedHWND == window.hwnd &&
		mainApplicationWindowIconState.resourcePath == resourcePath &&
		mainApplicationWindowIconState.bigIcon != 0 &&
		mainApplicationWindowIconState.smallIcon != 0 {
		return
	}

	if mainApplicationWindowIconState.resourcePath != resourcePath ||
		mainApplicationWindowIconState.bigIcon == 0 ||
		mainApplicationWindowIconState.smallIcon == 0 {
		bigIcon, smallIcon := extractProfileWindowMarkerExecutableIcons(resourcePath)
		if bigIcon == 0 && smallIcon == 0 {
			return
		}
		if bigIcon == 0 {
			bigIcon = smallIcon
		}
		if smallIcon == 0 {
			smallIcon = bigIcon
		}
		mainApplicationWindowIconState.resourcePath = resourcePath
		mainApplicationWindowIconState.bigIcon = bigIcon
		mainApplicationWindowIconState.smallIcon = smallIcon
		mainApplicationWindowIconState.appliedHWND = 0
	}

	setProfileWindowMarkerIcon(window.hwnd, iconBig, mainApplicationWindowIconState.bigIcon)
	setProfileWindowMarkerIcon(window.hwnd, iconSmall, mainApplicationWindowIconState.smallIcon)
	clearProfileWindowMarkerTaskbarOverlay(window.hwnd)
	applyProfileWindowMarkerRelaunchIconResource(
		window.hwnd,
		resourcePath,
		&profileWindowMarkerWindowState{},
	)
	refreshProfileWindowMarkerIcon(window.hwnd)
	mainApplicationWindowIconState.appliedHWND = window.hwnd
}

func currentMainApplicationWindowHWND() uintptr {
	mainApplicationWindowIconState.Lock()
	defer mainApplicationWindowIconState.Unlock()
	return mainApplicationWindowIconState.appliedHWND
}

func resolveMainApplicationWindowIconPath(appRoot string, fallbackIcon []byte) string {
	if existingPath := profileWindowMarkerIconResourcePath(appRoot); strings.TrimSpace(existingPath) != "" {
		return existingPath
	}
	if len(fallbackIcon) == 0 {
		return ""
	}

	candidates := make([]string, 0, 2)
	if trimmedRoot := strings.TrimSpace(appRoot); trimmedRoot != "" {
		candidates = append(candidates, filepath.Join(trimmedRoot, "data", "cache", "app-icon.ico"))
	}
	candidates = append(candidates, filepath.Join(os.TempDir(), "ant-browser-app-icon.ico"))

	for _, candidate := range candidates {
		if existing, err := os.ReadFile(candidate); err == nil && bytes.Equal(existing, fallbackIcon) {
			return candidate
		}
		if err := os.MkdirAll(filepath.Dir(candidate), 0o755); err != nil {
			log.Printf("main window icon fallback mkdir failed (%s): %v", candidate, err)
			continue
		}
		if err := os.WriteFile(candidate, fallbackIcon, 0o600); err != nil {
			log.Printf("main window icon fallback write failed (%s): %v", candidate, err)
			continue
		}
		return candidate
	}
	return ""
}

func selectMainApplicationWindow(candidates []profileWindowMarkerWindow, expectedTitle string) (profileWindowMarkerWindow, bool) {
	return selectMainApplicationWindowWithTitles(candidates, expectedTitle, getProfileWindowMarkerTitle)
}

func selectMainApplicationWindowWithTitles(
	candidates []profileWindowMarkerWindow,
	expectedTitle string,
	titleOf func(uintptr) string,
) (profileWindowMarkerWindow, bool) {
	expectedTitle = strings.TrimSpace(expectedTitle)
	if expectedTitle != "" && titleOf != nil {
		for _, candidate := range candidates {
			if candidate.visible && !candidate.owned && candidate.titled &&
				strings.TrimSpace(titleOf(candidate.hwnd)) == expectedTitle {
				return candidate, true
			}
		}
		// OnStartup 执行早于 Wails ShowWindow，需要允许匹配尚处于隐藏态的同名主窗口。
		for _, candidate := range candidates {
			if !candidate.owned && candidate.titled &&
				strings.TrimSpace(titleOf(candidate.hwnd)) == expectedTitle {
				return candidate, true
			}
		}
	}
	for _, candidate := range candidates {
		if candidate.visible && !candidate.owned && candidate.titled {
			return candidate, true
		}
	}
	return profileWindowMarkerWindow{}, false
}
