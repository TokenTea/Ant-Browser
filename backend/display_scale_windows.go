//go:build windows
// +build windows

package backend

import "golang.org/x/sys/windows"

var (
	displayScaleUser32DLL      = windows.NewLazySystemDLL("user32.dll")
	procGetDpiForWindowDisplay = displayScaleUser32DLL.NewProc("GetDpiForWindow")
	procGetDpiForSystemDisplay = displayScaleUser32DLL.NewProc("GetDpiForSystem")
)

func hostDisplayScaleFactor() float64 {
	var dpi uintptr
	if hwnd := currentMainApplicationWindowHWND(); hwnd != 0 && procGetDpiForWindowDisplay.Find() == nil {
		r1, _, _ := procGetDpiForWindowDisplay.Call(hwnd)
		dpi = r1
	}
	if dpi == 0 && procGetDpiForSystemDisplay.Find() == nil {
		r1, _, _ := procGetDpiForSystemDisplay.Call()
		dpi = r1
	}
	if dpi == 0 {
		return 1.0
	}
	return float64(dpi) / 96.0
}
