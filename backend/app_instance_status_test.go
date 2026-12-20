//go:build windows
// +build windows

package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"os"
	"testing"
)

func TestBringProfileWindowToFrontStubsWin32Flow(t *testing.T) {
	origFind := findProfileWindowsForBringToFrontFn
	origIconic := isWindowIconicMarkerFn
	origShow := showWindowMarkerFn
	origGetFg := getForegroundWindowMarkerFn
	origWinThread := getWindowThreadIDMarkerFn
	origCurThread := getCurrentThreadIDMarkerFn
	origAttach := attachThreadInputMarkerFn
	origBringTop := bringWindowToTopMarkerFn
	origSetFg := setForegroundWindowMarkerFn
	origSwitch := switchToThisWindowMarkerFn
	t.Cleanup(func() {
		findProfileWindowsForBringToFrontFn = origFind
		isWindowIconicMarkerFn = origIconic
		showWindowMarkerFn = origShow
		getForegroundWindowMarkerFn = origGetFg
		getWindowThreadIDMarkerFn = origWinThread
		getCurrentThreadIDMarkerFn = origCurThread
		attachThreadInputMarkerFn = origAttach
		bringWindowToTopMarkerFn = origBringTop
		setForegroundWindowMarkerFn = origSetFg
		switchToThisWindowMarkerFn = origSwitch
	})

	var (
		shownCmd       int32
		attachCalls    []bool
		broughtTopHWND uintptr
		setFgHWND      uintptr
		switchedHWND   uintptr
	)

	findProfileWindowsForBringToFrontFn = func(target profileWindowMarkerTarget) []profileWindowMarkerWindow {
		return []profileWindowMarkerWindow{{hwnd: 0x1234, processID: uint32(target.pid), visible: true, titled: true}}
	}
	isWindowIconicMarkerFn = func(hwnd uintptr) bool { return true }
	showWindowMarkerFn = func(hwnd uintptr, cmdShow int32) bool {
		shownCmd = cmdShow
		return true
	}
	getForegroundWindowMarkerFn = func() uintptr { return 0x9999 }
	getWindowThreadIDMarkerFn = func(hwnd uintptr) uint32 { return 200 }
	getCurrentThreadIDMarkerFn = func() uint32 { return 100 }
	attachThreadInputMarkerFn = func(idAttach uint32, idAttachTo uint32, attach bool) bool {
		attachCalls = append(attachCalls, attach)
		return true
	}
	bringWindowToTopMarkerFn = func(hwnd uintptr) bool {
		broughtTopHWND = hwnd
		return true
	}
	setForegroundWindowMarkerFn = func(hwnd uintptr) bool {
		setFgHWND = hwnd
		return false // 触发 SwitchToThisWindow 回退
	}
	switchToThisWindowMarkerFn = func(hwnd uintptr, altTab bool) {
		switchedHWND = hwnd
	}

	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	app.browserMgr.Profiles["p1"] = &BrowserProfile{
		ProfileId:   "p1",
		ProfileName: "P1",
		Running:     true,
		Pid:         os.Getpid(),
	}

	ok, err := app.BrowserInstanceBringToFront("p1")
	if err != nil {
		t.Fatalf("BrowserInstanceBringToFront returned error: %v", err)
	}
	if !ok {
		t.Fatal("BrowserInstanceBringToFront = false, want true")
	}
	if shownCmd != swRestore {
		t.Fatalf("ShowWindow cmd = %d, want swRestore (%d)", shownCmd, swRestore)
	}
	if len(attachCalls) != 2 || !attachCalls[0] || attachCalls[1] {
		t.Fatalf("AttachThreadInput calls = %v, want [true false]", attachCalls)
	}
	if broughtTopHWND != 0x1234 || setFgHWND != 0x1234 || switchedHWND != 0x1234 {
		t.Fatalf("unexpected HWND calls: bringTop=%#x setFg=%#x switch=%#x", broughtTopHWND, setFgHWND, switchedHWND)
	}

	// 未运行实例应返回 (false, nil)
	app.browserMgr.Profiles["p2"] = &BrowserProfile{ProfileId: "p2", ProfileName: "P2", Running: false}
	ok2, err2 := app.BrowserInstanceBringToFront("p2")
	if err2 != nil || ok2 {
		t.Fatalf("stopped profile BrowserInstanceBringToFront = (%v, %v), want (false, nil)", ok2, err2)
	}
}

func TestBringProfileWindowToFrontNonIconicAndDeadPIDCases(t *testing.T) {
	origFind := findProfileWindowsForBringToFrontFn
	origIconic := isWindowIconicMarkerFn
	origShow := showWindowMarkerFn
	origGetFg := getForegroundWindowMarkerFn
	origWinThread := getWindowThreadIDMarkerFn
	origCurThread := getCurrentThreadIDMarkerFn
	origAttach := attachThreadInputMarkerFn
	origBringTop := bringWindowToTopMarkerFn
	origSetFg := setForegroundWindowMarkerFn
	origSwitch := switchToThisWindowMarkerFn
	t.Cleanup(func() {
		findProfileWindowsForBringToFrontFn = origFind
		isWindowIconicMarkerFn = origIconic
		showWindowMarkerFn = origShow
		getForegroundWindowMarkerFn = origGetFg
		getWindowThreadIDMarkerFn = origWinThread
		getCurrentThreadIDMarkerFn = origCurThread
		attachThreadInputMarkerFn = origAttach
		bringWindowToTopMarkerFn = origBringTop
		setForegroundWindowMarkerFn = origSetFg
		switchToThisWindowMarkerFn = origSwitch
	})

	var (
		shownCmd     int32
		attachCount  int
		switchCalled bool
	)
	findProfileWindowsForBringToFrontFn = func(target profileWindowMarkerTarget) []profileWindowMarkerWindow {
		return []profileWindowMarkerWindow{{hwnd: 0x5678, processID: uint32(target.pid), visible: true, titled: true}}
	}
	isWindowIconicMarkerFn = func(hwnd uintptr) bool { return false }
	showWindowMarkerFn = func(hwnd uintptr, cmdShow int32) bool {
		shownCmd = cmdShow
		return true
	}
	getForegroundWindowMarkerFn = func() uintptr { return 0x9999 }
	getWindowThreadIDMarkerFn = func(hwnd uintptr) uint32 { return 100 }
	getCurrentThreadIDMarkerFn = func() uint32 { return 100 }
	attachThreadInputMarkerFn = func(uint32, uint32, bool) bool {
		attachCount++
		return true
	}
	bringWindowToTopMarkerFn = func(hwnd uintptr) bool { return true }
	setForegroundWindowMarkerFn = func(hwnd uintptr) bool { return true }
	switchToThisWindowMarkerFn = func(hwnd uintptr, altTab bool) { switchCalled = true }

	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	app.browserMgr.Profiles["p-live"] = &BrowserProfile{
		ProfileId:   "p-live",
		ProfileName: "Live",
		Running:     true,
		Pid:         os.Getpid(),
	}

	ok, err := app.BrowserInstanceBringToFront("p-live")
	if err != nil || !ok {
		t.Fatalf("BrowserInstanceBringToFront(p-live) = (%v, %v), want (true, nil)", ok, err)
	}
	if shownCmd != swShow {
		t.Fatalf("ShowWindow cmd = %d, want swShow (%d)", shownCmd, swShow)
	}
	if attachCount != 0 {
		t.Fatalf("AttachThreadInput called %d times on same thread, want 0", attachCount)
	}
	if switchCalled {
		t.Fatal("SwitchToThisWindow fallback called even though SetForegroundWindow succeeded")
	}

	// Dead PID should be detected as stale and return (false, nil)
	app.browserMgr.Profiles["p-dead"] = &BrowserProfile{
		ProfileId:   "p-dead",
		ProfileName: "Dead",
		Running:     true,
		Pid:         99999999,
	}
	okDead, errDead := app.BrowserInstanceBringToFront("p-dead")
	if errDead != nil || okDead {
		t.Fatalf("BrowserInstanceBringToFront(p-dead) = (%v, %v), want (false, nil)", okDead, errDead)
	}
	if app.browserMgr.Profiles["p-dead"].Running {
		t.Fatal("stale running flag was not cleared for dead PID")
	}
}
