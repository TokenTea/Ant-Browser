//go:build windows
// +build windows

package main

import syswindows "golang.org/x/sys/windows"

// supportsWindowsMica 仅在 Windows 11 (22H2 / build >= 22621) 开启原生 Mica。
// 低版本传入 WindowIsTranslucent=true 会使 Wails 退化为旧版 SetTranslucentBackground 模糊。
func supportsWindowsMica() bool {
	ver := syswindows.RtlGetVersion()
	if ver == nil {
		return false
	}
	return isWindowsMicaBuild(ver.MajorVersion, ver.MinorVersion, ver.BuildNumber)
}

func isWindowsMicaBuild(major, minor, build uint32) bool {
	return major > 10 || (major == 10 && minor > 0) || (major == 10 && minor == 0 && build >= 22621)
}
