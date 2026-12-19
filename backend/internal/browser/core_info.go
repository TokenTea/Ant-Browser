package browser

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

// GetChromeVersion 从 manifest.json 读取 Chrome 版本号
func (m *Manager) GetChromeVersion(corePath string) string {
	corePath = strings.TrimSpace(corePath)
	if corePath == "" {
		return ""
	}

	baseDir := m.ResolveRelativePath(corePath)

	// 尝试读取 manifest.json 或 *.manifest 文件
	manifestPath := filepath.Join(baseDir, "manifest.json")
	data, err := os.ReadFile(manifestPath)
	if err != nil {
		// 尝试查找 *.manifest 文件
		matches, _ := filepath.Glob(filepath.Join(baseDir, "*.manifest"))
		if len(matches) > 0 {
			// 从文件名提取版本号，如 "142.0.7444.175.manifest"
			baseName := filepath.Base(matches[0])
			version := strings.TrimSuffix(baseName, ".manifest")
			if version != "" {
				return version
			}
		}
		return ""
	}

	// 解析 JSON
	var manifest struct {
		Version string `json:"version"`
	}
	if err := json.Unmarshal(data, &manifest); err != nil {
		return ""
	}

	return manifest.Version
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
