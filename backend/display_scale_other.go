//go:build !windows
// +build !windows

package backend

func hostDisplayScaleFactor() float64 {
	return 1.0
}
