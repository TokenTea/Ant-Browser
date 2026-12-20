package browser

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

func parseFourPartVersion(name string) ([4]int, bool) {
	var parsed [4]int
	parts := strings.Split(name, ".")
	if len(parts) != 4 {
		return parsed, false
	}
	for i, part := range parts {
		if part == "" {
			return parsed, false
		}
		for _, r := range part {
			if r < '0' || r > '9' {
				return parsed, false
			}
		}
		n, err := strconv.Atoi(part)
		if err != nil {
			return parsed, false
		}
		parsed[i] = n
	}
	return parsed, true
}

func isVersionNewer(candidate, current [4]int) bool {
	for i := 0; i < 4; i++ {
		if candidate[i] != current[i] {
			return candidate[i] > current[i]
		}
	}
	return false
}

// GetChromeVersion 从 manifest.json、顶层 *.manifest 或 Windows 版本子目录读取 Chrome/Edge 版本号
func (m *Manager) GetChromeVersion(corePath string) string {
	corePath = strings.TrimSpace(corePath)
	if corePath == "" {
		return ""
	}

	baseDir := m.ResolveRelativePath(corePath)
	if info, err := os.Stat(baseDir); err == nil && !info.IsDir() {
		baseDir = filepath.Dir(baseDir)
	}

	// 尝试读取 manifest.json
	manifestPath := filepath.Join(baseDir, "manifest.json")
	if data, err := os.ReadFile(manifestPath); err == nil {
		var manifest struct {
			Version string `json:"version"`
		}
		if err := json.Unmarshal(data, &manifest); err == nil {
			return manifest.Version
		}
		return ""
	}

	// 尝试查找顶层 *.manifest 文件
	matches, _ := filepath.Glob(filepath.Join(baseDir, "*.manifest"))
	if len(matches) > 0 {
		// 从文件名提取版本号，如 "142.0.7444.175.manifest"
		baseName := filepath.Base(matches[0])
		version := strings.TrimSuffix(baseName, ".manifest")
		if version != "" {
			return version
		}
	}

	// Windows Chrome/Edge 会将版本文件放在 <Application>/<version>/ 子目录内
	entries, err := os.ReadDir(baseDir)
	if err != nil {
		return ""
	}

	var bestVersion string
	var bestParts [4]int
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		name := entry.Name()
		parts, ok := parseFourPartVersion(name)
		if !ok {
			continue
		}
		candidate := name
		nestedManifests, _ := filepath.Glob(filepath.Join(baseDir, name, "*.manifest"))
		for _, mPath := range nestedManifests {
			mVer := strings.TrimSuffix(filepath.Base(mPath), ".manifest")
			if mParts, mOk := parseFourPartVersion(mVer); mOk {
				candidate = mVer
				parts = mParts
				break
			}
		}
		if bestVersion == "" || isVersionNewer(parts, bestParts) {
			bestVersion = candidate
			bestParts = parts
		}
	}

	return bestVersion
}

func (m *Manager) snapshotProfileCoreIDs() []string {
	m.Mutex.Lock()
	defer m.Mutex.Unlock()

	if len(m.Profiles) > 0 {
		ids := make([]string, 0, len(m.Profiles))
		for _, profile := range m.Profiles {
			if profile == nil {
				continue
			}
			ids = append(ids, normalizeProfileCoreID(profile.CoreId))
		}
		return ids
	}

	if m.Config == nil {
		return nil
	}
	ids := make([]string, 0, len(m.Config.Browser.Profiles))
	for _, profile := range m.Config.Browser.Profiles {
		ids = append(ids, normalizeProfileCoreID(profile.CoreId))
	}
	return ids
}

// CountInstancesByCore 统计使用指定内核的实例数量
func (m *Manager) CountInstancesByCore(coreId string) int {
	coreId = strings.TrimSpace(coreId)
	defaultCore, hasDefaultCore := m.GetDefaultCore()
	defaultMatches := hasDefaultCore && strings.EqualFold(defaultCore.CoreId, coreId)

	count := 0
	for _, profileCoreId := range m.snapshotProfileCoreIDs() {
		// 如果实例的 CoreId 为空，则使用默认内核
		if profileCoreId == "" {
			if defaultMatches {
				count++
			}
			continue
		}
		if strings.EqualFold(profileCoreId, coreId) {
			count++
		}
	}
	return count
}

// GetCoresExtendedInfo 获取所有内核的扩展信息
func (m *Manager) GetCoresExtendedInfo() []CoreExtendedInfo {
	cores := m.ListCores()
	defaultCoreID := ""
	for _, core := range cores {
		if core.IsDefault {
			defaultCoreID = core.CoreId
			break
		}
	}
	if defaultCoreID == "" && len(cores) > 0 {
		defaultCoreID = cores[0].CoreId
	}

	counts := make(map[string]int, len(cores))
	for _, profileCoreId := range m.snapshotProfileCoreIDs() {
		resolved := profileCoreId
		if resolved == "" {
			resolved = defaultCoreID
		}
		if resolved != "" {
			counts[strings.ToLower(resolved)]++
		}
	}

	result := make([]CoreExtendedInfo, 0, len(cores))
	for _, core := range cores {
		effectiveEngine, engineSource := DetectCoreEngineType(core)
		info := CoreExtendedInfo{
			CoreId:              core.CoreId,
			ChromeVersion:       m.GetChromeVersion(core.CorePath),
			InstanceCount:       counts[strings.ToLower(strings.TrimSpace(core.CoreId))],
			EngineType:          NormalizeCoreEngineType(core.EngineType),
			EffectiveEngineType: effectiveEngine,
			EngineSource:        engineSource,
		}
		result = append(result, info)
	}
	return result
}
