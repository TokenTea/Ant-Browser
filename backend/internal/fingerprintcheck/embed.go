package fingerprintcheck

import _ "embed"

//go:embed dist/offline.html
var offlineHTML []byte

// OfflineHTML returns the embedded single-file offline privacy check HTML.
func OfflineHTML() []byte {
	return offlineHTML
}
