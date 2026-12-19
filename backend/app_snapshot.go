package backend

import (
	"ant-chrome/backend/internal/logger"
	"ant-chrome/backend/internal/snapshot"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
)

// SnapshotInfo 快照元数据
type SnapshotInfo struct {
	SnapshotId      string   `json:"snapshotId"`
	ProfileId       string   `json:"profileId"`
	Name            string   `json:"name"`
	SizeMB          float64  `json:"sizeMB"`
	CreatedAt       string   `json:"createdAt"`
	FilePath        string   `json:"filePath,omitempty"`
	CoreId          string   `json:"coreId,omitempty"`
	FingerprintArgs []string `json:"fingerprintArgs,omitempty"`
	LaunchArgs      []string `json:"launchArgs,omitempty"`
	ProxyId         string   `json:"proxyId,omitempty"`
	ProxyConfig     string   `json:"proxyConfig,omitempty"`
	ProxyMode       string   `json:"proxyMode,omitempty"`
}

func sanitizeSnapshotFileName(name string) string {
	trimmed := strings.TrimSpace(name)
	var b strings.Builder
	b.Grow(len(trimmed))
	for _, r := range trimmed {
		switch {
		case r < 0x20 || r == 0x7f:
			b.WriteByte('_')
		case strings.ContainsRune(`\/:*?"<>|`, r):
			b.WriteByte('_')
		default:
			b.WriteRune(r)
		}
	}
	cleaned := strings.Trim(b.String(), ". ")
	if cleaned == "" {
		return "snapshot"
	}
	return cleaned
}

// snapshotDir 返回指定实例的快照目录路径（存放在 data/snapshots 下）
func (a *App) snapshotDir(profileId string) (string, error) {
	return snapshot.EnsureDir(a.resolveAppPath("data"), profileId)
}

func (a *App) snapshotDirPath(profileId string) (string, error) {
	trimmed := strings.TrimSpace(profileId)
	if trimmed == "" || strings.Contains(trimmed, "..") || strings.ContainsAny(trimmed, `/\`) {
		return "", fmt.Errorf("非法的实例 ID: %s", profileId)
	}
	return filepath.Join(a.resolveAppPath("data"), "snapshots", trimmed), nil
}

// getProfileForSnapshot 获取实例信息快照（加锁并返回副本）
func (a *App) getProfileForSnapshot(profileId string) (*BrowserProfile, error) {
	a.browserMgr.Mutex.Lock()
	defer a.browserMgr.Mutex.Unlock()
	profile, exists := a.browserMgr.Profiles[profileId]
	if !exists {
		return nil, fmt.Errorf("实例不存在: %s", profileId)
	}
	return copyBrowserProfileSnapshot(profile), nil
}

// BrowserSnapshotCreate 创建快照
func (a *App) BrowserSnapshotCreate(profileId, name string) (SnapshotInfo, error) {
	unlockProfile := a.lockProfileOp(profileId)
	defer unlockProfile()

	profile, err := a.getProfileForSnapshot(profileId)
	if err != nil {
		return SnapshotInfo{}, err
	}
	if profile.Running {
		return SnapshotInfo{}, fmt.Errorf("请先停止实例再创建快照")
	}

	userDataDir := a.browserMgr.ResolveUserDataDir(profile)
	if _, err := os.Stat(userDataDir); os.IsNotExist(err) {
		return SnapshotInfo{}, fmt.Errorf("用户数据目录不存在，无法创建快照")
	}

	snapDir, err := a.snapshotDir(profileId)
	if err != nil {
		return SnapshotInfo{}, err
	}

	snapshotID := uuid.NewString()
	safeName := sanitizeSnapshotFileName(name)
	zipPath := filepath.Join(snapDir, snapshotID+"_"+safeName+".zip")
	tmpZipPath := zipPath + ".tmp"
	metaPath := filepath.Join(snapDir, snapshotID+"_"+safeName+".meta.json")

	if err := snapshot.ZipProfileDir(userDataDir, tmpZipPath); err != nil {
		_ = os.Remove(tmpZipPath)
		return SnapshotInfo{}, fmt.Errorf("压缩失败: %w", err)
	}
	if err := os.Rename(tmpZipPath, zipPath); err != nil {
		_ = os.Remove(tmpZipPath)
		return SnapshotInfo{}, fmt.Errorf("保存快照包失败: %w", err)
	}

	fi, err := os.Stat(zipPath)
	if err != nil {
		return SnapshotInfo{}, err
	}
	sizeMB := float64(fi.Size()) / 1024 / 1024

	info := SnapshotInfo{
		SnapshotId:      snapshotID,
		ProfileId:       profileId,
		Name:            name,
		SizeMB:          sizeMB,
		CreatedAt:       time.Now().Format(time.RFC3339),
		FilePath:        zipPath,
		CoreId:          profile.CoreId,
		FingerprintArgs: append([]string{}, profile.FingerprintArgs...),
		LaunchArgs:      append([]string{}, profile.LaunchArgs...),
		ProxyId:         profile.ProxyId,
		ProxyConfig:     profile.ProxyConfig,
		ProxyMode:       profile.ProxyMode,
	}

	metaData, err := json.Marshal(info)
	if err != nil {
		_ = os.Remove(zipPath)
		return SnapshotInfo{}, err
	}
	if err := os.WriteFile(metaPath, metaData, 0o644); err != nil {
		_ = os.Remove(zipPath)
		return SnapshotInfo{}, err
	}

	info.FilePath = ""
	return info, nil
}

// BrowserSnapshotList 列出实例的所有快照
func (a *App) BrowserSnapshotList(profileId string) ([]SnapshotInfo, error) {
	if a.browserMgr != nil {
		if _, err := a.getProfileForSnapshot(profileId); err != nil {
			return nil, err
		}
	}
	snapDir, err := a.snapshotDirPath(profileId)
	if err != nil {
		return nil, err
	}

	entries, err := os.ReadDir(snapDir)
	if err != nil {
		if os.IsNotExist(err) {
			return []SnapshotInfo{}, nil
		}
		return nil, err
	}

	var list []SnapshotInfo
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".meta.json") {
			continue
		}
		data, err := os.ReadFile(filepath.Join(snapDir, entry.Name()))
		if err != nil {
			continue
		}
		var info SnapshotInfo
		if err := json.Unmarshal(data, &info); err != nil {
			continue
		}
		info.FilePath = ""
		list = append(list, info)
	}

	sort.Slice(list, func(i, j int) bool {
		return list[i].CreatedAt > list[j].CreatedAt
	})
	return list, nil
}

// BrowserSnapshotRestore 原子恢复快照（先解压至同级临时目录，成功后再替换原目录，失败自动回滚）
func (a *App) BrowserSnapshotRestore(profileId, snapshotId string) error {
	unlockProfile := a.lockProfileOp(profileId)
	defer unlockProfile()

	profile, err := a.getProfileForSnapshot(profileId)
	if err != nil {
		return err
	}
	if profile.Running {
		return fmt.Errorf("请先停止实例再恢复快照")
	}

	snapDir, err := a.snapshotDir(profileId)
	if err != nil {
		return err
	}

	metaPath, zipPath, err := snapshot.FindFiles(snapDir, snapshotId)
	if err != nil {
		return err
	}

	var meta SnapshotInfo
	hasMeta := false
	if rawMeta, readErr := os.ReadFile(metaPath); readErr == nil && len(rawMeta) > 0 {
		if json.Unmarshal(rawMeta, &meta) == nil {
			hasMeta = true
		}
	}

	userDataDir := filepath.Clean(a.browserMgr.ResolveUserDataDir(profile))
	if err := os.MkdirAll(filepath.Dir(userDataDir), 0o755); err != nil {
		return fmt.Errorf("准备用户数据父目录失败: %w", err)
	}

	restoreToken := uuid.NewString()[:8]
	stagingDir := userDataDir + ".restore-tmp-" + restoreToken
	backupDir := userDataDir + ".restore-bak-" + restoreToken
	if err := os.MkdirAll(stagingDir, 0o755); err != nil {
		return fmt.Errorf("创建快照临时解压目录失败: %w", err)
	}
	if err := snapshot.UnzipTo(zipPath, stagingDir); err != nil {
		_ = os.RemoveAll(stagingDir)
		return fmt.Errorf("解压快照失败（原数据未改动）: %w", err)
	}

	hadExisting := false
	if _, statErr := os.Stat(userDataDir); statErr == nil {
		hadExisting = true
		if err := os.Rename(userDataDir, backupDir); err != nil {
			_ = os.RemoveAll(stagingDir)
			return fmt.Errorf("切换旧用户数据目录失败: %w", err)
		}
	} else if !os.IsNotExist(statErr) {
		_ = os.RemoveAll(stagingDir)
		return statErr
	}

	if err := os.Rename(stagingDir, userDataDir); err != nil {
		if hadExisting {
			_ = os.Rename(backupDir, userDataDir)
		}
		_ = os.RemoveAll(stagingDir)
		return fmt.Errorf("替换用户数据目录失败: %w", err)
	}
	if hadExisting {
		_ = os.RemoveAll(backupDir)
	}

	if hasMeta && (len(meta.FingerprintArgs) > 0 || strings.TrimSpace(meta.CoreId) != "" || strings.TrimSpace(meta.ProxyId) != "" || strings.TrimSpace(meta.ProxyConfig) != "") {
		a.browserMgr.Mutex.Lock()
		live, exists := a.browserMgr.Profiles[profileId]
		var updatedSnapshot *BrowserProfile
		if exists && live != nil {
			if strings.TrimSpace(meta.CoreId) != "" {
				live.CoreId = meta.CoreId
			}
			if len(meta.FingerprintArgs) > 0 {
				live.FingerprintArgs = append([]string{}, meta.FingerprintArgs...)
			}
			if meta.LaunchArgs != nil {
				live.LaunchArgs = append([]string{}, meta.LaunchArgs...)
			}
			if strings.TrimSpace(meta.ProxyId) != "" || strings.TrimSpace(meta.ProxyConfig) != "" {
				live.ProxyId = meta.ProxyId
				live.ProxyConfig = meta.ProxyConfig
				live.ProxyMode = meta.ProxyMode
			}
			live.UpdatedAt = time.Now().Format(time.RFC3339)
			updatedSnapshot = copyBrowserProfileSnapshot(live)
		}
		a.browserMgr.Mutex.Unlock()
		if updatedSnapshot != nil {
			if err := a.browserMgr.SaveProfile(updatedSnapshot); err != nil {
				logger.New("Browser").Warn("快照还原后持久化实例配置失败",
					logger.F("profile_id", profileId),
					logger.F("error", err),
				)
			}
		}
	}
	return nil
}

// BrowserSnapshotDelete 删除快照
func (a *App) BrowserSnapshotDelete(profileId, snapshotId string) error {
	snapDir, err := a.snapshotDir(profileId)
	if err != nil {
		return err
	}
	metaPath, zipPath, err := snapshot.FindFiles(snapDir, snapshotId)
	if err != nil {
		return err
	}
	if err := os.Remove(zipPath); err != nil && !os.IsNotExist(err) {
		logger.New("Browser").Warn("删除快照压缩包失败",
			logger.F("profile_id", profileId),
			logger.F("path", zipPath),
			logger.F("error", err),
		)
	}
	if err := os.Remove(metaPath); err != nil && !os.IsNotExist(err) {
		logger.New("Browser").Warn("删除快照元数据失败",
			logger.F("profile_id", profileId),
			logger.F("path", metaPath),
			logger.F("error", err),
		)
	}
	return nil
}
