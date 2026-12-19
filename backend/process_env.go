package backend

import "strings"

var sanitizedBrowserEnvKeys = map[string]struct{}{
	"HTTP_PROXY":  {},
	"HTTPS_PROXY": {},
	"ALL_PROXY":   {},
	"NO_PROXY":    {},
	"FTP_PROXY":   {},
	"TZ":          {},
	"LANG":        {},
	"LC_ALL":      {},
	"LC_CTYPE":    {},
	"LC_MESSAGES": {},
	"LANGUAGE":    {},
}

// buildSanitizedBrowserProcessEnv strips host proxy and locale/timezone variables so child
// Chromium processes cannot inherit host overrides.
func buildSanitizedBrowserProcessEnv(baseEnv []string) []string {
	if len(baseEnv) == 0 {
		return nil
	}
	filtered := make([]string, 0, len(baseEnv))
	for _, entry := range baseEnv {
		key, _, hasEq := strings.Cut(entry, "=")
		if hasEq {
			if _, drop := sanitizedBrowserEnvKeys[strings.ToUpper(strings.TrimSpace(key))]; drop {
				continue
			}
		}
		filtered = append(filtered, entry)
	}
	return filtered
}
