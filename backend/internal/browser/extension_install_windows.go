//go:build windows
// +build windows

package browser

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"ant-chrome/backend/internal/logger"
	"golang.org/x/sys/windows/registry"
)

const externalExtensionRegistryRoot = `Software\Google\Chrome\Extensions`

type externalExtensionRegistryEntry struct {
	KeyName   string
	PathValue string
}

type legacyRegistryBackupMeta struct {
	SchemaVersion     int      `json:"schemaVersion"`
	ExtensionID       string   `json:"extensionId"`
	ProfileID         string   `json:"profileId"`
	ProfileName       string   `json:"profileName,omitempty"`
	RegistryKey       string   `json:"registryKey"`
	RegistryPathValue string   `json:"registryPathValue"`
	BackedUpAt        string   `json:"backedUpAt"`
	CopiedPaths       []string `json:"copiedPaths"`
}

func (m *Manager) cleanupManagedExternalExtensionRegistry() (bool, error) {
	if m == nil {
		return true, nil
	}
	rootKey, err := registry.OpenKey(registry.CURRENT_USER, externalExtensionRegistryRoot, registry.READ)
	if err == registry.ErrNotExist {
		return true, nil
	}
	if err != nil {
		return false, fmt.Errorf("读取旧插件注册表失败: %w", err)
	}
	defer rootKey.Close()

	keyNames, err := rootKey.ReadSubKeyNames(-1)
	if err != nil {
		return false, fmt.Errorf("枚举旧插件注册表失败: %w", err)
	}
	entries := make([]externalExtensionRegistryEntry, 0, len(keyNames))
	for _, keyName := range keyNames {
		key, openErr := registry.OpenKey(rootKey, keyName, registry.QUERY_VALUE)
		if openErr != nil {
			if openErr == registry.ErrNotExist {
				continue
			}
			return false, fmt.Errorf("读取旧插件注册表项失败（%s）: %w", keyName, openErr)
		}
		pathValue, _, valueErr := key.GetStringValue("path")
		_ = key.Close()
		if valueErr == registry.ErrNotExist {
			continue
		}
		if valueErr != nil {
			return false, fmt.Errorf("读取旧插件路径失败（%s）: %w", keyName, valueErr)
		}
		entries = append(entries, externalExtensionRegistryEntry{
			KeyName:   keyName,
			PathValue: pathValue,
		})
	}

	return m.cleanupExternalExtensionRegistryEntries(entries, func(keyName string) error {
		keyPath := externalExtensionRegistryRoot + `\` + keyName
		deleteErr := registry.DeleteKey(registry.CURRENT_USER, keyPath)
		if deleteErr == registry.ErrNotExist {
			return nil
		}
		return deleteErr
	})
}

func (m *Manager) cleanupExternalExtensionRegistryEntries(entries []externalExtensionRegistryEntry, deleteKey func(keyName string) error) (bool, error) {
	if m == nil || len(entries) == 0 {
		return true, nil
	}
	managedRoot, err := filepath.Abs(m.ResolveRelativePath(filepath.Join("data", extensionsRootDir)))
	if err != nil {
		return false, fmt.Errorf("解析插件管理目录失败: %w", err)
	}
	managedRoot = filepath.Clean(managedRoot)
	log := logger.New("Extension")
	var errs []error
	skippedCount := 0

	for _, entry := range entries {
		if !shouldCleanupLegacyExternalExtensionEntry(managedRoot, entry) {
			continue
		}
		extID := NormalizeExtensionID(entry.KeyName)
		if extID == "" {
			extID = strings.ToLower(strings.TrimSpace(entry.KeyName))
		}
		if extID == "" || extID == "." || extID == ".." || strings.ContainsAny(extID, `/\:`) {
			continue
		}

		blockedByRunning, backupErr := m.backupExtensionStorageBeforeRegistryCleanup(extID, entry)
		if blockedByRunning {
			skippedCount++
			log.Warn("实例正在运行且存在旧注册表扩展数据，跳过清理以免影响扩展状态",
				logger.F("extension_id", extID),
				logger.F("registry_key", entry.KeyName))
			continue
		}
		if backupErr != nil {
			log.Error("清理旧插件注册表前备份扩展数据失败，已保留原注册表项",
				logger.F("extension_id", extID),
				logger.F("error", backupErr))
			errs = append(errs, backupErr)
			continue
		}

		if deleteKey == nil {
			continue
		}
		if delErr := deleteKey(entry.KeyName); delErr != nil {
			errs = append(errs, fmt.Errorf("清理旧插件注册表项失败（%s）: %w", entry.KeyName, delErr))
		}
	}

	joinedErr := errors.Join(errs...)
	return joinedErr == nil && skippedCount == 0, joinedErr
}

func shouldCleanupLegacyExternalExtensionEntry(managedRoot string, entry externalExtensionRegistryEntry) bool {
	if isPathWithinRoot(managedRoot, entry.PathValue) {
		return true
	}
	return isLegacyAntBrowserExtensionRegistryPath(entry.KeyName, entry.PathValue)
}

func isLegacyAntBrowserExtensionRegistryPath(keyName string, pathValue string) bool {
	extID := NormalizeExtensionID(keyName)
	trimmedPath := strings.TrimSpace(pathValue)
	if extID == "" || trimmedPath == "" || !filepath.IsAbs(trimmedPath) {
		return false
	}
	cleanedAbs := filepath.Clean(trimmedPath)
	slashPath := filepath.ToSlash(cleanedAbs)
	expectedSuffix := "/data/extensions/packages/" + extID + ".crx"
	if len(slashPath) <= len(expectedSuffix) {
		return false
	}
	splitIndex := len(slashPath) - len(expectedSuffix)
	if !strings.EqualFold(slashPath[splitIndex:], expectedSuffix) {
		return false
	}
	candidateRoot := slashPath[:splitIndex]
	if strings.HasSuffix(candidateRoot, ":") {
		candidateRoot += "/"
	}
	candidateRoot = filepath.FromSlash(candidateRoot)

	if _, err := os.Stat(cleanedAbs); os.IsNotExist(err) {
		return true
	}
	if info, err := os.Stat(filepath.Join(candidateRoot, "ant-chrome.exe")); err == nil && !info.IsDir() {
		return true
	}
	return false
}

type extensionBackupProfileEntry struct {
	profile    *Profile
	hasRuntime bool
}

func (m *Manager) snapshotProfilesForExtensionBackup() []extensionBackupProfileEntry {
	byID := make(map[string]extensionBackupProfileEntry)

	if m.ProfileDAO != nil {
		if rows, err := m.ProfileDAO.List(); err == nil {
			for _, row := range rows {
				if row == nil || strings.TrimSpace(row.ProfileId) == "" {
					continue
				}
				byID[row.ProfileId] = extensionBackupProfileEntry{
					profile:    row,
					hasRuntime: m.profileHasRuntime(row),
				}
			}
		}
	}

	m.Mutex.Lock()
	type liveProfileCopy struct {
		profile Profile
		tracked bool
	}
	liveCopies := make([]liveProfileCopy, 0, len(m.Profiles))
	for _, p := range m.Profiles {
		if p == nil || strings.TrimSpace(p.ProfileId) == "" {
			continue
		}
		copied := *p
		liveCopies = append(liveCopies, liveProfileCopy{
			profile: copied,
			tracked: m.BrowserProcesses[p.ProfileId] != nil,
		})
	}
	m.Mutex.Unlock()

	for index := range liveCopies {
		item := &liveCopies[index]
		byID[item.profile.ProfileId] = extensionBackupProfileEntry{
			profile:    &item.profile,
			hasRuntime: item.tracked || m.profileHasRuntime(&item.profile),
		}
	}

	keys := make([]string, 0, len(byID))
	for id := range byID {
		keys = append(keys, id)
	}
	sort.Strings(keys)

	result := make([]extensionBackupProfileEntry, 0, len(keys))
	for _, id := range keys {
		result = append(result, byID[id])
	}
	return result
}

func extensionStorageCandidatesRelativeToDefault(extID string) []string {
	return []string{
		filepath.Join("Local Extension Settings", extID),
		filepath.Join("Sync Extension Settings", extID),
		filepath.Join("Managed Extension Settings", extID),
		filepath.Join("Extensions", extID),
		filepath.Join("IndexedDB", "chrome-extension_"+extID+"_0.indexeddb.leveldb"),
		filepath.Join("IndexedDB", "chrome-extension_"+extID+"_0.indexeddb.blob"),
	}
}

func (m *Manager) backupExtensionStorageBeforeRegistryCleanup(extID string, entry externalExtensionRegistryEntry) (bool, error) {
	profiles := m.snapshotProfilesForExtensionBackup()
	if len(profiles) == 0 {
		return false, nil
	}

	type pendingProfileBackup struct {
		profile    *Profile
		defaultDir string
		relItems   []string
	}
	pending := make([]pendingProfileBackup, 0)
	candidates := extensionStorageCandidatesRelativeToDefault(extID)

	for _, item := range profiles {
		userDataDir := strings.TrimSpace(m.ResolveUserDataDir(item.profile))
		if userDataDir == "" {
			continue
		}
		defaultDir := filepath.Join(userDataDir, "Default")
		var existing []string
		for _, rel := range candidates {
			if _, err := os.Stat(filepath.Join(defaultDir, rel)); err == nil {
				existing = append(existing, rel)
			}
		}
		if len(existing) == 0 {
			continue
		}
		if item.hasRuntime {
			return true, nil
		}
		pending = append(pending, pendingProfileBackup{
			profile:    item.profile,
			defaultDir: defaultDir,
			relItems:   existing,
		})
	}

	for _, task := range pending {
		backupRelDir, err := m.writeLegacyRegistryExtensionBackup(task.profile, extID, task.defaultDir, task.relItems, entry)
		if err != nil {
			return false, err
		}
		m.recordLegacyRegistryBackupPathBestEffort(task.profile.ProfileId, extID, backupRelDir)
	}
	return false, nil
}

func (m *Manager) writeLegacyRegistryExtensionBackup(profile *Profile, extID string, defaultDir string, relItems []string, entry externalExtensionRegistryEntry) (string, error) {
	backupBaseRel := filepath.Join("data", "extension-backups", profile.ProfileId, extID)
	backupRoot := m.ResolveRelativePath(backupBaseRel)
	if err := os.MkdirAll(backupRoot, 0o755); err != nil {
		return "", fmt.Errorf("创建扩展数据备份目录失败（profile=%s, ext=%s）: %w", profile.ProfileId, extID, err)
	}

	now := time.Now()
	folderName := "legacy-registry-" + now.Format("20060102-150405")
	finalDir := filepath.Join(backupRoot, folderName)
	if _, err := os.Stat(finalDir); err == nil {
		folderName = fmt.Sprintf("legacy-registry-%s-%d", now.Format("20060102-150405"), now.UnixNano())
		finalDir = filepath.Join(backupRoot, folderName)
	}

	stagingDir, err := os.MkdirTemp(backupRoot, ".legacy-registry-stage-*")
	if err != nil {
		return "", fmt.Errorf("创建扩展备份暂存目录失败: %w", err)
	}
	cleanupStage := true
	defer func() {
		if cleanupStage {
			_ = os.RemoveAll(stagingDir)
		}
	}()

	copiedPaths := make([]string, 0, len(relItems))
	for _, rel := range relItems {
		srcPath := filepath.Join(defaultDir, rel)
		dstPath := filepath.Join(stagingDir, "Default", rel)
		if err := copyExtensionBackupPath(srcPath, dstPath); err != nil {
			return "", fmt.Errorf("备份扩展存储失败（profile=%s, ext=%s, path=%s）: %w", profile.ProfileId, extID, rel, err)
		}
		copiedPaths = append(copiedPaths, filepath.ToSlash(filepath.Join("Default", rel)))
	}

	meta := legacyRegistryBackupMeta{
		SchemaVersion:     1,
		ExtensionID:       extID,
		ProfileID:         profile.ProfileId,
		ProfileName:       profile.ProfileName,
		RegistryKey:       externalExtensionRegistryRoot + `\` + entry.KeyName,
		RegistryPathValue: entry.PathValue,
		BackedUpAt:        now.Format(time.RFC3339),
		CopiedPaths:       copiedPaths,
	}
	metaBytes, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		return "", fmt.Errorf("序列化扩展备份元数据失败: %w", err)
	}
	metaBytes = append(metaBytes, '\n')
	if err := os.WriteFile(filepath.Join(stagingDir, "backup-meta.json"), metaBytes, 0o644); err != nil {
		return "", fmt.Errorf("写入扩展备份元数据失败: %w", err)
	}

	if err := os.Rename(stagingDir, finalDir); err != nil {
		return "", fmt.Errorf("提交扩展数据备份目录失败: %w", err)
	}
	cleanupStage = false
	return filepath.ToSlash(filepath.Join(backupBaseRel, folderName)), nil
}

func (m *Manager) recordLegacyRegistryBackupPathBestEffort(profileID string, extID string, backupRelDir string) {
	if m == nil || m.ExtensionDAO == nil || strings.TrimSpace(backupRelDir) == "" {
		return
	}
	state, err := m.ExtensionDAO.GetProfileExtensionRuntime(profileID, extID)
	if err != nil {
		return
	}
	state.BackupPath = backupRelDir
	if upsertErr := m.ExtensionDAO.UpsertProfileExtensionRuntime(state); upsertErr != nil {
		logger.New("Extension").Warn("回写扩展数据备份路径失败",
			logger.F("profile_id", profileID),
			logger.F("extension_id", extID),
			logger.F("backup_path", backupRelDir),
			logger.F("error", upsertErr))
	}
}

func copyExtensionBackupPath(srcPath string, dstPath string) error {
	info, err := os.Stat(srcPath)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		if err := os.MkdirAll(filepath.Dir(dstPath), 0o755); err != nil {
			return err
		}
		return copyExtensionBackupFile(srcPath, dstPath)
	}
	return filepath.WalkDir(srcPath, func(currentPath string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		rel, err := filepath.Rel(srcPath, currentPath)
		if err != nil {
			return err
		}
		targetPath := filepath.Join(dstPath, rel)
		if d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		if d.IsDir() {
			return os.MkdirAll(targetPath, 0o755)
		}
		if err := os.MkdirAll(filepath.Dir(targetPath), 0o755); err != nil {
			return err
		}
		return copyExtensionBackupFile(currentPath, targetPath)
	})
}

func copyExtensionBackupFile(srcPath string, dstPath string) error {
	src, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer src.Close()

	dst, err := os.OpenFile(dstPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	if _, err := io.Copy(dst, src); err != nil {
		_ = dst.Close()
		return err
	}
	return dst.Close()
}

func isPathWithinRoot(rootPath string, targetPath string) bool {
	rootPath = filepath.Clean(strings.TrimSpace(rootPath))
	targetPath = strings.TrimSpace(targetPath)
	if rootPath == "" || targetPath == "" {
		return false
	}
	absoluteTarget, err := filepath.Abs(targetPath)
	if err != nil {
		return false
	}
	relativePath, err := filepath.Rel(rootPath, filepath.Clean(absoluteTarget))
	if err != nil || relativePath == "." || relativePath == ".." {
		return false
	}
	return !strings.HasPrefix(relativePath, ".."+string(filepath.Separator))
}
