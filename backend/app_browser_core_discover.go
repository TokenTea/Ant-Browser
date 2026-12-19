package backend

import (
	"ant-chrome/backend/internal/browser"
	"fmt"
	"runtime"
	"strings"
	"sync"
)

// BrowserCoreSystemCandidate 描述在宿主机上发现的可导入原生系统浏览器内核。
type BrowserCoreSystemCandidate struct {
	Kind              string `json:"kind"`           // "chrome" | "edge"
	CoreName          string `json:"coreName"`       // "系统 Google Chrome" | "系统 Microsoft Edge"
	CorePath          string `json:"corePath"`       // parent directory of chrome.exe / msedge.exe
	ExecutablePath    string `json:"executablePath"` // full path to executable
	EngineType        string `json:"engineType"`     // "vanilla-chromium"
	AlreadyRegistered bool   `json:"alreadyRegistered"`
}

// BrowserCoreSystemImportResult 描述一键导入宿主机系统浏览器的执行结果。
type BrowserCoreSystemImportResult struct {
	Candidates      []BrowserCoreSystemCandidate `json:"candidates"`
	ImportedCores   []BrowserCore                `json:"importedCores"`
	SkippedCount    int                          `json:"skippedCount"`
	DiscoveredCount int                          `json:"discoveredCount"`
}

var (
	discoverSystemBrowsers = platformDiscoverSystemBrowsers
	systemCoreImportMu     sync.Mutex
)

// BrowserCoreDiscoverSystem 扫描宿主机已安装的系统 Chrome / Edge 并标注是否已注册。
func (a *App) BrowserCoreDiscoverSystem() []BrowserCoreSystemCandidate {
	raw := discoverSystemBrowsers()
	candidates := make([]BrowserCoreSystemCandidate, 0, len(raw))

	var existing []BrowserCore
	if a != nil && a.browserMgr != nil {
		existing = a.browserMgr.ListCores()
	}
	knownPaths, knownExes, _ := a.buildRegisteredCoreIndex(existing)

	for _, candidate := range raw {
		candidate.EngineType = browser.CoreEngineVanillaChromium
		candidate.AlreadyRegistered = isSystemCandidateRegistered(candidate, knownPaths, knownExes)
		candidates = append(candidates, candidate)
	}
	return candidates
}

// BrowserCoreImportSystem 自动发现并一键注册宿主机系统 Chrome / Edge（幂等去重）。
func (a *App) BrowserCoreImportSystem() (*BrowserCoreSystemImportResult, error) {
	if a == nil || a.browserMgr == nil {
		return nil, fmt.Errorf("browser manager is nil")
	}

	systemCoreImportMu.Lock()
	defer systemCoreImportMu.Unlock()

	raw := discoverSystemBrowsers()
	existing := a.browserMgr.ListCores()
	knownPaths, knownExes, usedNames := a.buildRegisteredCoreIndex(existing)

	result := &BrowserCoreSystemImportResult{
		Candidates:      make([]BrowserCoreSystemCandidate, 0, len(raw)),
		ImportedCores:   make([]BrowserCore, 0),
		DiscoveredCount: len(raw),
	}

	for _, candidate := range raw {
		candidate.EngineType = browser.CoreEngineVanillaChromium
		candidate.AlreadyRegistered = isSystemCandidateRegistered(candidate, knownPaths, knownExes)
		if candidate.AlreadyRegistered {
			result.SkippedCount++
			result.Candidates = append(result.Candidates, candidate)
			continue
		}

		coreName := resolveUniqueCoreName(candidate.CoreName, usedNames)
		isDefault := len(existing) == 0 && len(result.ImportedCores) == 0
		if err := a.browserMgr.SaveCore(browser.CoreInput{
			CoreName:   coreName,
			CorePath:   candidate.CorePath,
			EngineType: browser.CoreEngineVanillaChromium,
			IsDefault:  isDefault,
		}); err != nil {
			return nil, fmt.Errorf("注册系统浏览器 %s 失败: %w", coreName, err)
		}

		usedNames[strings.ToLower(strings.TrimSpace(coreName))] = struct{}{}
		if key := systemCorePathKey(candidate.CorePath); key != "" {
			knownPaths[key] = struct{}{}
		}
		if key := systemCorePathKey(candidate.ExecutablePath); key != "" {
			knownExes[key] = struct{}{}
		}

		savedCore, found := findSavedCoreByPath(a.browserMgr.ListCores(), candidate.CorePath)
		if !found {
			savedCore = BrowserCore{
				CoreName:   coreName,
				CorePath:   candidate.CorePath,
				EngineType: browser.CoreEngineVanillaChromium,
				IsDefault:  isDefault,
			}
		}
		result.ImportedCores = append(result.ImportedCores, savedCore)
		candidate.AlreadyRegistered = true
		result.Candidates = append(result.Candidates, candidate)
	}

	return result, nil
}

func (a *App) buildRegisteredCoreIndex(existing []BrowserCore) (knownPaths map[string]struct{}, knownExes map[string]struct{}, usedNames map[string]struct{}) {
	knownPaths = make(map[string]struct{}, len(existing)*2)
	knownExes = make(map[string]struct{}, len(existing))
	usedNames = make(map[string]struct{}, len(existing))

	for _, core := range existing {
		if nameKey := strings.ToLower(strings.TrimSpace(core.CoreName)); nameKey != "" {
			usedNames[nameKey] = struct{}{}
		}
		if pathKey := systemCorePathKey(core.CorePath); pathKey != "" {
			knownPaths[pathKey] = struct{}{}
		}
		if a != nil && a.browserMgr != nil {
			if absPath := a.browserMgr.ResolveRelativePath(core.CorePath); absPath != "" {
				if absKey := systemCorePathKey(absPath); absKey != "" {
					knownPaths[absKey] = struct{}{}
				}
			}
			if exePath, err := a.browserMgr.ResolveCoreExecutable(core); err == nil && exePath != "" {
				if exeKey := systemCorePathKey(exePath); exeKey != "" {
					knownExes[exeKey] = struct{}{}
				}
			}
		}
	}
	return knownPaths, knownExes, usedNames
}

func isSystemCandidateRegistered(candidate BrowserCoreSystemCandidate, knownPaths map[string]struct{}, knownExes map[string]struct{}) bool {
	if pathKey := systemCorePathKey(candidate.CorePath); pathKey != "" {
		if _, ok := knownPaths[pathKey]; ok {
			return true
		}
	}
	if exeKey := systemCorePathKey(candidate.ExecutablePath); exeKey != "" {
		if _, ok := knownPaths[exeKey]; ok {
			return true
		}
		if _, ok := knownExes[exeKey]; ok {
			return true
		}
	}
	return false
}

func systemCorePathKey(path string) string {
	normalized := normalizeCorePathForCompare(path)
	if normalized == "" {
		return ""
	}
	if runtime.GOOS == "windows" {
		return strings.ToLower(normalized)
	}
	return normalized
}

func resolveUniqueCoreName(baseName string, usedNames map[string]struct{}) string {
	name := strings.TrimSpace(baseName)
	if name == "" {
		name = "系统浏览器"
	}
	if _, exists := usedNames[strings.ToLower(name)]; !exists {
		return name
	}
	for idx := 2; ; idx++ {
		candidate := fmt.Sprintf("%s (%d)", name, idx)
		if _, exists := usedNames[strings.ToLower(candidate)]; !exists {
			return candidate
		}
	}
}

func findSavedCoreByPath(cores []BrowserCore, targetPath string) (BrowserCore, bool) {
	targetKey := systemCorePathKey(targetPath)
	for i := len(cores) - 1; i >= 0; i-- {
		if systemCorePathKey(cores[i].CorePath) == targetKey {
			return cores[i], true
		}
	}
	return BrowserCore{}, false
}
