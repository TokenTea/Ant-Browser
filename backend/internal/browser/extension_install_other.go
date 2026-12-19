//go:build !windows
// +build !windows

package browser

func (m *Manager) cleanupManagedExternalExtensionRegistry() (bool, error) {
	return true, nil
}
