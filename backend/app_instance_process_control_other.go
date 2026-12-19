//go:build !windows

package backend

func isProcessAliveWindows(pid int) (bool, error) {
	return false, nil
}
