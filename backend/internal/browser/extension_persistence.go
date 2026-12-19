package browser

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type extensionLegacySetting struct {
	Location int    `json:"location"`
	Path     string `json:"path"`
}

type extensionLegacyPreferences struct {
	Extensions struct {
		Settings map[string]extensionLegacySetting `json:"settings"`
	} `json:"extensions"`
}

type profileExtensionJSON = map[string]any

func (m *Manager) cleanupManagedExternalExtensionRegistryOnce() error {
	if m == nil {
		return nil
	}
	return m.cleanupManagedExternalExtensionRegistryWith(m.cleanupManagedExternalExtensionRegistry)
}

func (m *Manager) cleanupManagedExternalExtensionRegistryWith(run func() (bool, error)) error {
	if m == nil {
		return nil
	}
	m.externalExtensionRegistryMigrationMu.Lock()
	defer m.externalExtensionRegistryMigrationMu.Unlock()

	if m.externalExtensionRegistryMigrationDone {
		return nil
	}
	completed, err := run()
	if err != nil {
		return err
	}
	if completed {
		m.externalExtensionRegistryMigrationDone = true
	}
	return nil
}

func (m *Manager) MigrateLegacyExternalExtensionRegistry() error {
	return m.cleanupManagedExternalExtensionRegistryOnce()
}

func (m *Manager) profileHasRuntime(profile *Profile) bool {
	if profile == nil {
		return false
	}
	if profile.Running {
		return true
	}
	return m != nil && m.ProfileRuntimeDetector != nil && m.ProfileRuntimeDetector(profile)
}

// EnsureExtensionUnusedByRunningProfiles 只查配置，不扫文件系统：
// 删除插件前确认没有运行中的实例正在使用它。
func (m *Manager) EnsureExtensionUnusedByRunningProfiles(extensionID string) error {
	if m == nil || m.ExtensionDAO == nil {
		return nil
	}
	extensionID = strings.TrimSpace(extensionID)
	if extensionID == "" {
		return nil
	}
	m.InitData()
	m.Mutex.Lock()
	defer m.Mutex.Unlock()
	for _, profile := range m.Profiles {
		if profile == nil || !m.profileHasRuntime(profile) {
			continue
		}
		if m.profileUsesExtension(profile.ProfileId, extensionID) {
			return fmt.Errorf("插件正在被运行中的实例使用：%s。请先停止该实例后再重试", profile.ProfileName)
		}
	}
	return nil
}

func (m *Manager) SaveProfileExtensionSettings(profileID string, extensionIDs []string, configured bool) (ProfileExtensionSettings, error) {
	if m == nil || m.ExtensionDAO == nil {
		return ProfileExtensionSettings{}, fmt.Errorf("插件管理器未初始化")
	}
	profileID = strings.TrimSpace(profileID)
	if profileID == "" {
		return ProfileExtensionSettings{}, fmt.Errorf("实例 ID 不能为空")
	}
	m.InitData()
	m.Mutex.Lock()
	defer m.Mutex.Unlock()
	profile := m.Profiles[profileID]
	if profile != nil && m.profileHasRuntime(profile) {
		return ProfileExtensionSettings{}, fmt.Errorf(`实例仍在运行，不能修改插件配置：%s。请先停止实例后重试`, profile.ProfileName)
	}

	previousSettings, err := m.ExtensionDAO.GetProfileSettings(profileID)
	if err != nil {
		return ProfileExtensionSettings{}, err
	}
	previousIDs, err := m.effectiveProfileExtensionIDs(previousSettings)
	if err != nil {
		return ProfileExtensionSettings{}, err
	}
	nextSettings, err := m.ExtensionDAO.SetProfileSettings(profileID, extensionIDs, configured)
	if err != nil {
		return ProfileExtensionSettings{}, err
	}
	nextIDs, err := m.effectiveProfileExtensionIDs(nextSettings)
	if err != nil {
		return nextSettings, err
	}

	removedIDs := make(map[string]struct{})
	nextIDSet := make(map[string]struct{}, len(nextIDs))
	for _, extensionID := range nextIDs {
		nextIDSet[extensionID] = struct{}{}
	}
	for _, extensionID := range previousIDs {
		if _, exists := nextIDSet[extensionID]; !exists {
			removedIDs[extensionID] = struct{}{}
		}
	}
	if profile == nil {
		return nextSettings, nil
	}
	for extensionID := range removedIDs {
		extension, extensionErr := m.ExtensionDAO.Get(extensionID)
		if extensionErr == sql.ErrNoRows {
			continue
		}
		if extensionErr != nil {
			return nextSettings, extensionErr
		}
		if err := m.removeExtensionFromStoppedProfile(profile, extensionID, extension, nil); err != nil {
			return nextSettings, fmt.Errorf("清理实例插件失败（%s）：%w", extensionID, err)
		}
	}
	return nextSettings, nil
}

func (m *Manager) effectiveProfileExtensionIDs(settings ProfileExtensionSettings) ([]string, error) {
	// 与启动加载（ProfileExtensionLoadPaths）保持同一套语义：
	// 只要实例被手动配置过，就严格按配置执行；configured=true 且列表为空
	// 表示用户主动选择了"零插件"，不能再回落到默认安装集合。
	if settings.Configured {
		return dedupeExtensionIDs(settings.ExtensionIDs), nil
	}
	extensions, err := m.ExtensionDAO.ListDefaultInstall()
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(extensions))
	for _, extension := range extensions {
		ids = append(ids, extension.ExtensionID)
	}
	return dedupeExtensionIDs(ids), nil
}

// dedupeExtensionIDs 仅去空白、去重并保持顺序，不做 Chrome ID 格式校验。
// 实例绑定里会出现内置插件的非 32 位逻辑 ID，用格式过滤会把它们静默丢弃，
// 导致运行中实例占用判断、保存时的差异清理都漏掉内置插件。
func dedupeExtensionIDs(extensionIDs []string) []string {
	seen := make(map[string]struct{}, len(extensionIDs))
	result := make([]string, 0, len(extensionIDs))
	for _, extensionID := range extensionIDs {
		extensionID = strings.TrimSpace(extensionID)
		if extensionID == "" {
			continue
		}
		if _, exists := seen[extensionID]; exists {
			continue
		}
		seen[extensionID] = struct{}{}
		result = append(result, extensionID)
	}
	return result
}

// profileUsesExtension 该实例当前是否会加载这个插件（手动绑定优先，否则看默认安装）。
func (m *Manager) profileUsesExtension(profileID string, extensionID string) bool {
	settings, err := m.ExtensionDAO.GetProfileSettings(profileID)
	if err != nil {
		return false
	}
	extensionID = strings.TrimSpace(extensionID)
	if extensionID == "" {
		return false
	}
	ids, err := m.effectiveProfileExtensionIDs(settings)
	if err != nil {
		return false
	}
	for _, id := range ids {
		if id == extensionID {
			return true
		}
	}
	return false
}

func (m *Manager) removeExtensionFromStoppedProfile(profile *Profile, extensionID string, extension Extension, extensionErr error) error {
	if m.profileHasRuntime(profile) {
		return fmt.Errorf(`实例仍在运行，不能清理插件文件：%s。请先停止实例后重试`, profile.ProfileName)
	}
	runtimeState, runtimeErr := m.ExtensionDAO.GetProfileExtensionRuntime(profile.ProfileId, extensionID)
	if runtimeErr != nil && runtimeErr != sql.ErrNoRows {
		return runtimeErr
	}
	legacyRuntimeIDs := []string{}
	if extensionErr == nil {
		var legacyErr error
		installDir := strings.TrimSpace(extension.InstallDir)
		if installDir != "" && !filepath.IsAbs(installDir) {
			installDir = m.ResolveRelativePath(installDir)
		}
		legacyRuntimeIDs, legacyErr = findLegacyRuntimeExtensionIDs(m.ResolveUserDataDir(profile), installDir)
		if legacyErr != nil {
			return legacyErr
		}
	}
	runtimeIDs := uniqueExtensionIDs(append(legacyRuntimeIDs, runtimeState.RuntimeExtensionID))
	if extensionErr == nil && normalizeExtensionInstallMode(extension.InstallMode) == ExtensionInstallModePersistent && len(runtimeIDs) == 0 {
		if persistentRuntimeID := persistentExtensionCodeID(m.ResolveUserDataDir(profile), extension.ExtensionID); persistentRuntimeID != "" {
			runtimeIDs = []string{persistentRuntimeID}
		}
	}
	for _, runtimeID := range runtimeIDs {
		if err := cleanupProfileExtensionRuntime(m.ResolveUserDataDir(profile), runtimeID); err != nil {
			return err
		}
	}
	if runtimeErr == sql.ErrNoRows && len(runtimeIDs) == 0 {
		return nil
	}
	if runtimeErr == sql.ErrNoRows {
		runtimeState = ProfileExtensionRuntime{
			ProfileID:        profile.ProfileId,
			ExtensionID:      extensionID,
			InstallMode:      ExtensionInstallModePersistent,
			InstalledVersion: extension.Version,
			PackageHash:      extension.PackageHash,
		}
	}
	runtimeState.Status = ExtensionRuntimeStatusDisabled
	runtimeState.LastVerifiedAt = time.Now().Format(time.RFC3339)
	runtimeState.LastError = ""
	if len(runtimeIDs) > 0 {
		runtimeState.RuntimeExtensionID = runtimeIDs[0]
	}
	return m.ExtensionDAO.UpsertProfileExtensionRuntime(runtimeState)
}

func (m *Manager) ExtensionPackagePaths(extension Extension) ([]string, error) {
	paths := make([]string, 0, 2)
	packagePath := strings.TrimSpace(extension.PackagePath)
	if packagePath != "" {
		if !filepath.IsAbs(packagePath) {
			packagePath = m.ResolveRelativePath(packagePath)
		}
		paths = append(paths, packagePath)
		paths = append(paths, strings.TrimSuffix(packagePath, filepath.Ext(packagePath))+".pem")
	}
	root, err := filepath.Abs(m.ResolveRelativePath(filepath.Join("data", extensionsRootDir, "packages")))
	if err != nil {
		return nil, err
	}
	root = filepath.Clean(root)
	validated := make([]string, 0, len(paths))
	for _, targetPath := range paths {
		if strings.TrimSpace(targetPath) == "" {
			continue
		}
		absolutePath, err := filepath.Abs(targetPath)
		if err != nil {
			return nil, err
		}
		relativePath, err := filepath.Rel(root, filepath.Clean(absolutePath))
		if err != nil || relativePath == "." || relativePath == ".." || strings.HasPrefix(relativePath, ".."+string(filepath.Separator)) {
			return nil, fmt.Errorf("拒绝删除插件包根目录外的路径: %s", targetPath)
		}
		duplicate := false
		for _, existingPath := range validated {
			if strings.EqualFold(existingPath, filepath.Clean(absolutePath)) {
				duplicate = true
				break
			}
		}
		if !duplicate {
			validated = append(validated, filepath.Clean(absolutePath))
		}
	}
	return validated, nil
}

func readProfileJSON(path string, createIfMissing bool) (profileExtensionJSON, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) && createIfMissing {
			return profileExtensionJSON{}, nil
		}
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, fmt.Errorf("读取 profile 配置失败（%s）: %w", filepath.Base(path), err)
	}
	if len(data) == 0 {
		return profileExtensionJSON{}, nil
	}
	var root profileExtensionJSON
	if err := json.Unmarshal(data, &root); err != nil {
		return nil, fmt.Errorf("解析 profile 配置失败（%s）: %w", filepath.Base(path), err)
	}
	return root, nil
}

func writeProfileJSON(path string, root profileExtensionJSON) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return fmt.Errorf("创建 profile 配置目录失败: %w", err)
	}
	temporary, err := os.CreateTemp(filepath.Dir(path), ".profile-preferences-*.tmp")
	if err != nil {
		return fmt.Errorf("创建 profile 配置临时文件失败: %w", err)
	}
	temporaryPath := temporary.Name()
	defer os.Remove(temporaryPath)
	encoder := json.NewEncoder(temporary)
	encoder.SetEscapeHTML(false)
	encoder.SetIndent("", "\t")
	if err := encoder.Encode(root); err != nil {
		_ = temporary.Close()
		return fmt.Errorf("写入 profile 配置失败: %w", err)
	}
	if err := temporary.Sync(); err != nil {
		_ = temporary.Close()
		return fmt.Errorf("刷新 profile 配置失败: %w", err)
	}
	if err := temporary.Close(); err != nil {
		return fmt.Errorf("关闭 profile 配置失败: %w", err)
	}
	backupPath := fmt.Sprintf("%s.backup-%d", path, time.Now().UnixNano())
	hadOriginal := false
	if _, err := os.Stat(path); err == nil {
		if err := os.Rename(path, backupPath); err != nil {
			return fmt.Errorf("替换 profile 配置失败: %w", err)
		}
		hadOriginal = true
	} else if !os.IsNotExist(err) {
		return fmt.Errorf("读取原 profile 配置失败: %w", err)
	}
	if err := os.Rename(temporaryPath, path); err != nil {
		if hadOriginal {
			if restoreErr := os.Rename(backupPath, path); restoreErr != nil {
				return fmt.Errorf("保存 profile 配置失败: %w；原配置恢复失败: %v", err, restoreErr)
			}
		}
		return fmt.Errorf("保存 profile 配置失败: %w", err)
	}
	if hadOriginal {
		if err := os.Remove(backupPath); err != nil {
			return fmt.Errorf("profile 配置已保存，但清理备份失败: %w", err)
		}
	}
	return nil
}

func removeProfileScopedExtensionRegistration(userDataDir string, runtimeExtensionID string) error {
	runtimeExtensionID = NormalizeExtensionID(runtimeExtensionID)
	if runtimeExtensionID == "" {
		return nil
	}
	for _, name := range []string{"Secure Preferences", "Preferences"} {
		path := filepath.Join(userDataDir, "Default", name)
		root, err := readProfileJSON(path, false)
		if err != nil {
			return err
		}
		if root == nil {
			continue
		}
		extensions, err := ensureProfileJSONMapIfPresent(root, "extensions")
		if err != nil {
			return err
		}
		if extensions == nil {
			continue
		}
		settings, err := ensureProfileJSONMapIfPresent(extensions, "settings")
		if err != nil {
			return err
		}
		changed := false
		if settings != nil {
			if _, exists := settings[runtimeExtensionID]; exists {
				delete(settings, runtimeExtensionID)
				changed = true
			}
		}
		macsChanged, err := removeProfileExtensionProtectionMACs(root, runtimeExtensionID)
		if err != nil {
			return err
		}
		if changed || macsChanged {
			if err := writeProfileJSON(path, root); err != nil {
				return err
			}
		}
	}
	return nil
}

func removeProfileExtensionProtectionMACs(root profileExtensionJSON, runtimeExtensionID string) (bool, error) {
	protection, err := ensureProfileJSONMapIfPresent(root, "protection")
	if err != nil || protection == nil {
		return false, err
	}
	macs, err := ensureProfileJSONMapIfPresent(protection, "macs")
	if err != nil || macs == nil {
		return false, err
	}
	extensions, err := ensureProfileJSONMapIfPresent(macs, "extensions")
	if err != nil || extensions == nil {
		return false, err
	}
	changed := false
	for _, key := range []string{"settings", "settings_encrypted_hash"} {
		values, err := ensureProfileJSONMapIfPresent(extensions, key)
		if err != nil {
			return false, err
		}
		if values == nil {
			continue
		}
		if _, exists := values[runtimeExtensionID]; exists {
			delete(values, runtimeExtensionID)
			changed = true
		}
	}
	return changed, nil
}

func ensureProfileJSONMapIfPresent(parent profileExtensionJSON, key string) (profileExtensionJSON, error) {
	value, exists := parent[key]
	if !exists || value == nil {
		return nil, nil
	}
	mapped, ok := value.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("profile 配置字段格式错误: %s", key)
	}
	return mapped, nil
}

func cleanupProfileExtensionRuntime(userDataDir string, runtimeExtensionID string) error {
	if strings.TrimSpace(runtimeExtensionID) == "" {
		return nil
	}
	if err := removePersistentExtensionCode(userDataDir, runtimeExtensionID); err != nil {
		return err
	}
	return removeProfileScopedExtensionRegistration(userDataDir, runtimeExtensionID)
}

func findLegacyRuntimeExtensionIDs(userDataDir string, installDir string) ([]string, error) {
	preferencesPath := filepath.Join(userDataDir, "Default", "Secure Preferences")
	data, err := os.ReadFile(preferencesPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	var preferences extensionLegacyPreferences
	if err := json.Unmarshal(data, &preferences); err != nil {
		return nil, fmt.Errorf("读取插件旧安装记录失败: %w", err)
	}
	installDir = filepath.Clean(strings.TrimSpace(installDir))
	ids := make([]string, 0)
	for extensionID, setting := range preferences.Extensions.Settings {
		if !extensionIDPattern.MatchString(extensionID) || (setting.Location != 3 && setting.Location != 8) {
			continue
		}
		settingPath := filepath.Clean(strings.TrimSpace(setting.Path))
		if settingPath == "" {
			continue
		}
		if strings.EqualFold(settingPath, installDir) || (setting.Location == 3 && strings.EqualFold(filepath.Base(settingPath), filepath.Base(installDir))) {
			ids = append(ids, extensionID)
		}
	}
	return uniqueExtensionIDs(ids), nil
}

func persistentExtensionCodeID(userDataDir string, extensionID string) string {
	runtimeID := NormalizeExtensionID(extensionID)
	if runtimeID == "" {
		return ""
	}
	path := filepath.Join(userDataDir, "Default", "Extensions", runtimeID)
	info, err := os.Stat(path)
	if err == nil && info.IsDir() {
		return runtimeID
	}
	return ""
}

func removePersistentExtensionCode(userDataDir string, runtimeExtensionID string) error {
	runtimeExtensionID = strings.TrimSpace(runtimeExtensionID)
	if !extensionIDPattern.MatchString(runtimeExtensionID) {
		return nil
	}
	extensionsRoot := filepath.Clean(filepath.Join(userDataDir, "Default", "Extensions"))
	targetPath := filepath.Clean(filepath.Join(extensionsRoot, runtimeExtensionID))
	relativePath, err := filepath.Rel(extensionsRoot, targetPath)
	if err != nil || relativePath == "." || strings.HasPrefix(relativePath, ".."+string(filepath.Separator)) || relativePath == ".." {
		return fmt.Errorf("拒绝删除实例外插件目录: %s", runtimeExtensionID)
	}
	if err := os.RemoveAll(targetPath); err != nil {
		return fmt.Errorf("删除实例持久插件代码失败: %w", err)
	}
	return nil
}

func uniqueExtensionIDs(extensionIDs []string) []string {
	seen := make(map[string]struct{}, len(extensionIDs))
	result := make([]string, 0, len(extensionIDs))
	for _, extensionID := range extensionIDs {
		extensionID = strings.TrimSpace(extensionID)
		if !extensionIDPattern.MatchString(extensionID) {
			continue
		}
		if _, exists := seen[extensionID]; exists {
			continue
		}
		seen[extensionID] = struct{}{}
		result = append(result, extensionID)
	}
	return result
}
