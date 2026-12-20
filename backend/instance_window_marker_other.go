//go:build !windows
// +build !windows

package backend

import "fmt"

func profileWindowMarkerSupported() bool {
	return false
}

func runProfileWindowMarker(_ *App, marker *profileWindowMarker) {
	<-marker.stop
}

func bringProfileWindowToFrontOS(_ profileWindowMarkerTarget) (bool, error) {
	return false, fmt.Errorf("当前平台不支持 Win32 窗口置顶")
}
