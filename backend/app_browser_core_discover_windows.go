//go:build windows

package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/fsutil"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"golang.org/x/sys/windows/registry"
)

func platformDiscoverSystemBrowsers() []BrowserCoreSystemCandidate {
	currentExe, _ := currentExecutablePath()
	seen := make(map[string]struct{})
	candidates := make([]BrowserCoreSystemCandidate, 0, 4)

	tryAdd := func(rawExe string) {
		candidate, canonicalKey, ok := buildWindowsSystemBrowserCandidate(rawExe, currentExe)
		if !ok {
			return
		}
		if _, exists := seen[canonicalKey]; exists {
			return
		}
		seen[canonicalKey] = struct{}{}
		candidates = append(candidates, candidate)
	}

	roots := []registry.Key{registry.LOCAL_MACHINE, registry.CURRENT_USER}

	// 1) Registry HKLM & HKCU Software\Clients\StartMenuInternet
	for _, root := range roots {
		parent, err := registry.OpenKey(root, `Software\Clients\StartMenuInternet`, registry.ENUMERATE_SUB_KEYS|registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		names, readErr := parent.ReadSubKeyNames(-1)
		_ = parent.Close()
		if readErr != nil {
			continue
		}
		for _, keyName := range names {
			if strings.EqualFold(strings.TrimSpace(keyName), defaultBrowserAppKey) {
				continue
			}
			cmdLine, ok := readRegistryStringValue(root, filepath.Join(`Software\Clients\StartMenuInternet`, keyName, `shell\open\command`), "")
			if !ok {
				continue
			}
			expanded := expandWindowsPercentEnvVars(cmdLine)
			tryAdd(extractExecutableFromShellCommand(expanded))
		}
	}

	// 2) Registry HKLM & HKCU Software\Microsoft\Windows\CurrentVersion\App Paths
	for _, root := range roots {
		for _, exeName := range []string{"chrome.exe", "msedge.exe"} {
			appPathKey := filepath.Join(`Software\Microsoft\Windows\CurrentVersion\App Paths`, exeName)
			if val, ok := readRegistryStringValue(root, appPathKey, ""); ok {
				tryAdd(extractExecutableFromShellCommand(expandWindowsPercentEnvVars(val)))
			}
			if dirVal, ok := readRegistryStringValue(root, appPathKey, "Path"); ok {
				expandedDir := strings.Trim(strings.TrimSpace(expandWindowsPercentEnvVars(dirVal)), `"`)
				if expandedDir != "" {
					tryAdd(filepath.Join(expandedDir, exeName))
				}
			}
		}
	}

	// 3) Standard Windows install directories
	baseDirs := []string{
		os.Getenv("ProgramFiles"),
		os.Getenv("ProgramFiles(x86)"),
		os.Getenv("LocalAppData"),
		os.Getenv("PROGRAMW6432"),
	}
	relativeTargets := []string{
		filepath.Join("Google", "Chrome", "Application", "chrome.exe"),
		filepath.Join("Microsoft", "Edge", "Application", "msedge.exe"),
	}
	for _, base := range baseDirs {
		trimmedBase := strings.TrimSpace(base)
		if trimmedBase == "" {
			continue
		}
		for _, rel := range relativeTargets {
			tryAdd(filepath.Join(trimmedBase, rel))
		}
	}

	sort.Slice(candidates, func(i, j int) bool {
		if candidates[i].Kind != candidates[j].Kind {
			return candidates[i].Kind < candidates[j].Kind
		}
		return strings.ToLower(candidates[i].ExecutablePath) < strings.ToLower(candidates[j].ExecutablePath)
	})
	return candidates
}

func buildWindowsSystemBrowserCandidate(rawExe string, currentExe string) (BrowserCoreSystemCandidate, string, bool) {
	cleaned := normalizeWindowsSystemExePath(rawExe)
	if cleaned == "" {
		return BrowserCoreSystemCandidate{}, "", false
	}
	if currentExe != "" && strings.EqualFold(cleaned, filepath.Clean(currentExe)) {
		return BrowserCoreSystemCandidate{}, "", false
	}

	kind, coreName, allowed := classifyWindowsSystemBrowserExe(cleaned)
	if !allowed {
		return BrowserCoreSystemCandidate{}, "", false
	}

	info, err := os.Stat(cleaned)
	if err != nil || info.IsDir() {
		return BrowserCoreSystemCandidate{}, "", false
	}
	if err := fsutil.ValidateExecutable(cleaned); err != nil {
		return BrowserCoreSystemCandidate{}, "", false
	}

	return BrowserCoreSystemCandidate{
		Kind:           kind,
		CoreName:       coreName,
		CorePath:       filepath.Dir(cleaned),
		ExecutablePath: cleaned,
		EngineType:     browser.CoreEngineVanillaChromium,
	}, strings.ToLower(cleaned), true
}

func classifyWindowsSystemBrowserExe(exePath string) (kind string, coreName string, allowed bool) {
	switch strings.ToLower(filepath.Base(strings.TrimSpace(exePath))) {
	case "chrome.exe":
		return "chrome", "系统 Google Chrome", true
	case "msedge.exe":
		return "edge", "系统 Microsoft Edge", true
	default:
		return "", "", false
	}
}

func normalizeWindowsSystemExePath(raw string) string {
	expanded := strings.TrimSpace(expandWindowsPercentEnvVars(raw))
	expanded = strings.Trim(expanded, `"`)
	expanded = strings.TrimSpace(expanded)
	if expanded == "" {
		return ""
	}
	return filepath.Clean(expanded)
}

func expandWindowsPercentEnvVars(raw string) string {
	if !strings.Contains(raw, "%") {
		return raw
	}
	var envMap map[string]string
	lookupEnv := func(name string) (string, bool) {
		if val, ok := os.LookupEnv(name); ok {
			return val, true
		}
		if envMap == nil {
			all := os.Environ()
			envMap = make(map[string]string, len(all))
			for _, entry := range all {
				if idx := strings.Index(entry, "="); idx > 0 {
					envMap[strings.ToLower(entry[:idx])] = entry[idx+1:]
				}
			}
		}
		val, ok := envMap[strings.ToLower(name)]
		return val, ok
	}

	var b strings.Builder
	b.Grow(len(raw))
	for i := 0; i < len(raw); {
		if raw[i] == '%' {
			if end := strings.IndexByte(raw[i+1:], '%'); end > 0 {
				varName := raw[i+1 : i+1+end]
				if val, ok := lookupEnv(varName); ok {
					b.WriteString(val)
					i += end + 2
					continue
				}
			}
		}
		b.WriteByte(raw[i])
		i++
	}
	return b.String()
}
