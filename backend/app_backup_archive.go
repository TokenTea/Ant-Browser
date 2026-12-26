package backend

import (
	"ant-chrome/backend/internal/backup"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/snapshot"
	"archive/zip"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func backupResolveEntryComponentName(entry backup.ScopeEntry) string {
	if desc := strings.TrimSpace(entry.Description); desc != "" {
		return desc
	}
	if entry.ID != "" {
		return entry.ID
	}
	switch entry.Category {
	case backup.CategorySystemConfig:
		return "系统配置"
	case backup.CategoryAppData:
		return "应用数据"
	case backup.CategoryBrowserData:
		return "浏览器数据"
	case backup.CategoryCoreData:
		return "内核数据"
	case backup.CategoryLogs:
		return "日志数据"
	default:
		return "未知组件"
	}
}

func backupResolveManifestComponentName(entry backup.ManifestEntry) string {
	if desc := strings.TrimSpace(entry.Description); desc != "" {
		return desc
	}
	if id := strings.TrimSpace(entry.ID); id != "" {
		return id
	}
	return "未知模块"
}

func backupEnsureZipSuffix(path string) string {
	if strings.EqualFold(filepath.Ext(path), ".zip") {
		return path
	}
	return path + ".zip"
}

var backupImportUnzipLimits = snapshot.UnzipLimits{
	MaxEntries:           200000,
	MaxUncompressedBytes: 64 * 1024 * 1024 * 1024,
	MaxSingleFileBytes:   16 * 1024 * 1024 * 1024,
	MaxCompressedBytes:   64 * 1024 * 1024 * 1024,
}

func backupExtractAndValidate(zipPath string) (string, backup.Manifest, error) {
	tmpDir, err := os.MkdirTemp("", "ant-chrome-import-*")
	if err != nil {
		return "", backup.Manifest{}, err
	}
	if err := snapshot.UnzipToWithLimits(zipPath, tmpDir, backupImportUnzipLimits); err != nil {
		_ = os.RemoveAll(tmpDir)
		return "", backup.Manifest{}, fmt.Errorf("解压备份包失败: %w", err)
	}

	manifestPath := filepath.Join(tmpDir, "manifest.json")
	data, err := os.ReadFile(manifestPath)
	if err != nil {
		_ = os.RemoveAll(tmpDir)
		return "", backup.Manifest{}, fmt.Errorf("备份包缺少 manifest.json")
	}
	var manifest backup.Manifest
	if err := json.Unmarshal(data, &manifest); err != nil {
		_ = os.RemoveAll(tmpDir)
		return "", backup.Manifest{}, fmt.Errorf("manifest.json 解析失败: %w", err)
	}
	if manifest.Format != backup.PackageFormat {
		_ = os.RemoveAll(tmpDir)
		return "", backup.Manifest{}, fmt.Errorf("不支持的备份格式: %s", manifest.Format)
	}
	if manifest.ManifestVersion != backup.ManifestVersion {
		_ = os.RemoveAll(tmpDir)
		return "", backup.Manifest{}, fmt.Errorf("不支持的 manifest 版本: %d", manifest.ManifestVersion)
	}
	if err := backupValidateManifest(tmpDir, manifest); err != nil {
		_ = os.RemoveAll(tmpDir)
		return "", backup.Manifest{}, err
	}
	return tmpDir, manifest, nil
}

func backupLoadIncomingConfig(payloadRoot string) (*config.Config, bool, error) {
	cfgPath := filepath.Join(payloadRoot, "system", "config.yaml")
	if _, err := os.Stat(cfgPath); err != nil {
		if os.IsNotExist(err) {
			return nil, false, nil
		}
		return nil, false, err
	}
	cfg, err := config.Load(cfgPath)
	if err != nil {
		return nil, false, err
	}
	return cfg, true, nil
}

func backupDetectPresentManifestEntries(extractRoot string, manifest backup.Manifest) map[string]backup.ManifestEntry {
	result := make(map[string]backup.ManifestEntry, len(manifest.Entries))
	for _, entry := range manifest.Entries {
		id := strings.TrimSpace(entry.ID)
		if id == "" {
			continue
		}
		archivePath := strings.TrimSpace(strings.TrimSuffix(entry.ArchivePath, "/"))
		if archivePath == "" {
			continue
		}
		absPath := filepath.Join(extractRoot, filepath.FromSlash(archivePath))
		if _, err := os.Stat(absPath); err == nil {
			result[id] = entry
		}
	}
	return result
}

func backupWritePackageZip(zipPath string, scope backup.Scope, manifest backup.Manifest, emitProgress func(phase string, progress int, message string, meta *backupProgressMeta)) (int, int, int, error) {
	return backupWritePackageZipWithOptions(zipPath, scope, manifest, emitProgress, nil)
}

func backupWritePackageZipWithOptions(zipPath string, scope backup.Scope, manifest backup.Manifest, emitProgress func(phase string, progress int, message string, meta *backupProgressMeta), skipAbsDirs []string) (int, int, int, error) {
	emit := func(phase string, progress int, message string, meta *backupProgressMeta) {
		if emitProgress != nil {
			emitProgress(phase, progress, message, meta)
		}
	}
	if err := os.MkdirAll(filepath.Dir(zipPath), 0755); err != nil {
		return 0, 0, 0, fmt.Errorf("创建导出目录失败: %w", err)
	}
	emit("writing", 18, "正在创建导出文件...", nil)

	tmpPath := zipPath + ".tmp"
	f, err := os.Create(tmpPath)
	if err != nil {
		return 0, 0, 0, fmt.Errorf("创建导出文件失败: %w", err)
	}
	w := zip.NewWriter(f)

	includedEntries := 0
	skippedEntries := 0
	fileCount := 0
	metadataPath := backupMetadataPath(zipPath)
	hasSnapshotDB := backupScopeHasDatabaseSnapshot(scope)

	writeErr := func() error {
		totalEntries := len(scope.Entries)
		if totalEntries == 0 {
			emit("writing", 90, "没有可导出的目录条目", nil)
		}
		for i, entry := range scope.Entries {
			meta := &backupProgressMeta{
				ComponentID:   entry.ID,
				ComponentName: backupResolveEntryComponentName(entry),
				EntryIndex:    i + 1,
				EntryTotal:    totalEntries,
			}
			startProgress := 20 + int(float64(i)/float64(totalEntries)*70)
			emit("writing", startProgress, fmt.Sprintf("开始处理组件 %d/%d：%s", i+1, totalEntries, meta.ComponentName), meta)
			lastProgressAt := time.Time{}
			emitEntryProgress := func(bytesWritten int64) {
				now := time.Now()
				if !lastProgressAt.IsZero() && now.Sub(lastProgressAt) < 500*time.Millisecond {
					return
				}
				lastProgressAt = now
				emit("writing", startProgress, fmt.Sprintf("正在处理组件 %d/%d：%s，已读取 %s", i+1, totalEntries, meta.ComponentName, formatBackupFileSize(bytesWritten)), meta)
			}

			info, err := os.Stat(entry.SourcePath)
			if err != nil {
				if os.IsNotExist(err) && !entry.Required {
					skippedEntries++
					progress := 20 + int(float64(i+1)/float64(totalEntries)*70)
					emit("writing", progress, fmt.Sprintf("组件跳过：%s（源路径不存在）", meta.ComponentName), meta)
					continue
				}
				return fmt.Errorf("读取导出源失败(%s): %w", entry.ID, err)
			}
			entryAddedFiles := 0
			entryStats := newBackupArchiveStats()
			if info.IsDir() {
				var err error
				entryStats, err = backupZipAddDirWithOptions(w, entry, zipPath, metadataPath, hasSnapshotDB, skipAbsDirs, emitEntryProgress)
				if err != nil {
					return fmt.Errorf("写入目录失败(%s): %w", entry.ID, err)
				}
				fileCount += entryStats.fileCount
				entryAddedFiles = entryStats.fileCount
			} else {
				if backupSamePath(entry.SourcePath, zipPath) || backupSamePath(entry.SourcePath, zipPath+".tmp") || backupSamePath(entry.SourcePath, metadataPath) || backupSamePath(entry.SourcePath, metadataPath+".tmp") {
					skippedEntries++
					progress := 20 + int(float64(i+1)/float64(totalEntries)*70)
					emit("writing", progress, fmt.Sprintf("组件跳过：%s（导出文件本身）", meta.ComponentName), meta)
					continue
				}
				if err := backupZipAddFile(w, entry.SourcePath, strings.TrimSuffix(entry.ArchivePath, "/"), &entryStats, emitEntryProgress); err != nil {
					return fmt.Errorf("写入文件失败(%s): %w", entry.ID, err)
				}
				fileCount++
				entryAddedFiles = 1
			}
			for i := range manifest.Entries {
				if manifest.Entries[i].ID != entry.ID {
					continue
				}
				manifest.Entries[i].FileCount = entryStats.fileCount
				manifest.Entries[i].ByteSize = entryStats.byteSize
				manifest.Entries[i].SHA256 = entryStats.sha256()
				break
			}
			includedEntries++
			progress := 20 + int(float64(i+1)/float64(totalEntries)*70)
			emit("writing", progress, fmt.Sprintf("组件完成：%s（新增 %d 个文件）", meta.ComponentName, entryAddedFiles), meta)
		}
		emit("writing", 94, "正在写入备份清单...", nil)
		manifestData, err := json.MarshalIndent(manifest, "", "  ")
		if err != nil {
			return err
		}
		mw, err := w.Create("manifest.json")
		if err != nil {
			return err
		}
		if _, err := mw.Write(manifestData); err != nil {
			return err
		}
		fileCount++
		return nil
	}()

	closeErr := w.Close()
	fileCloseErr := f.Close()
	if writeErr != nil {
		emit("error", 100, writeErr.Error(), nil)
		_ = os.Remove(tmpPath)
		return 0, 0, 0, writeErr
	}
	if closeErr != nil {
		emit("error", 100, closeErr.Error(), nil)
		_ = os.Remove(tmpPath)
		return 0, 0, 0, closeErr
	}
	if fileCloseErr != nil {
		emit("error", 100, fileCloseErr.Error(), nil)
		_ = os.Remove(tmpPath)
		return 0, 0, 0, fileCloseErr
	}
	if err := os.Rename(tmpPath, zipPath); err != nil {
		emit("error", 100, err.Error(), nil)
		_ = os.Remove(tmpPath)
		return 0, 0, 0, fmt.Errorf("写入导出文件失败: %w", err)
	}
	if _, err := backupWriteMetadata(zipPath, manifest, includedEntries, skippedEntries); err != nil {
		emit("warning", 100, fmt.Sprintf("备份文件已生成，但元数据文件写入失败：%v", err), nil)
	}
	return includedEntries, skippedEntries, fileCount, nil
}

func backupZipAddDirWithOptions(w *zip.Writer, entry backup.ScopeEntry, outputZipPath, outputMetadataPath string, hasSnapshotDB bool, skipAbsDirs []string, progress func(int64)) (backupArchiveStats, error) {
	srcDir := entry.SourcePath
	base := strings.TrimSuffix(filepath.ToSlash(strings.TrimSpace(entry.ArchivePath)), "/")
	if base == "" {
		return backupArchiveStats{}, fmt.Errorf("archive base 不能为空")
	}
	skipBrowserTransientCaches := entry.Category == backup.CategoryAppData || entry.Category == backup.CategoryBrowserData
	isAppDataRoot := entry.ID == "app_data_root"
	stats := newBackupArchiveStats()
	if _, err := w.Create(base + "/"); err != nil {
		return backupArchiveStats{}, err
	}
	err := filepath.WalkDir(srcDir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if backupSamePath(path, outputZipPath) || backupSamePath(path, outputZipPath+".tmp") || backupSamePath(path, outputMetadataPath) || backupSamePath(path, outputMetadataPath+".tmp") {
			return nil
		}
		for _, skipDir := range skipAbsDirs {
			if strings.TrimSpace(skipDir) == "" {
				continue
			}
			if backupPathWithin(path, skipDir) {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
		}
		if d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		rel, err := filepath.Rel(srcDir, path)
		if err != nil {
			return err
		}
		if rel == "." {
			return nil
		}
		rel = filepath.ToSlash(rel)
		if d.IsDir() {
			if isAppDataRoot && isBackupSkippedAppDataTopDir(rel) {
				return filepath.SkipDir
			}
			if skipBrowserTransientCaches && snapshot.IsTransientProfileCacheDir(rel) {
				return filepath.SkipDir
			}
		} else if isAppDataRoot && hasSnapshotDB && backupShouldSkipAppDBFile(rel) {
			return nil
		}
		targetName := base + "/" + rel
		if d.IsDir() {
			_, err := w.Create(strings.TrimSuffix(targetName, "/") + "/")
			return err
		}
		if err := backupZipAddFile(w, path, targetName, &stats, progress); err != nil {
			return err
		}
		return nil
	})
	return stats, err
}

var backupSkippedAppDataTopDirs = map[string]struct{}{
	"_mihomo":           {},
	"snapshots":         {},
	"updates":           {},
	"trash":             {},
	"db-backups":        {},
	"cache":             {},
	"fingerprint-check": {},
}

func isBackupSkippedAppDataTopDir(relSlash string) bool {
	trimmed := strings.Trim(relSlash, "/")
	if trimmed == "" || strings.Contains(trimmed, "/") {
		return false
	}
	_, skip := backupSkippedAppDataTopDirs[strings.ToLower(trimmed)]
	return skip
}

func backupScopeHasDatabaseSnapshot(scope backup.Scope) bool {
	for _, entry := range scope.Entries {
		if entry.ID == "database_sqlite_main" {
			return true
		}
	}
	return false
}

func backupZipAddFile(w *zip.Writer, srcFile, archivePath string, stats *backupArchiveStats, progress func(int64)) error {
	info, err := os.Stat(srcFile)
	if err != nil {
		return err
	}
	if info.IsDir() {
		return fmt.Errorf("不支持将目录按文件写入: %s", srcFile)
	}
	header, err := zip.FileInfoHeader(info)
	if err != nil {
		return err
	}
	header.Name = strings.TrimPrefix(filepath.ToSlash(strings.TrimSpace(archivePath)), "/")
	header.Method = zip.Deflate
	if header.Name == "" {
		return fmt.Errorf("archivePath 不能为空")
	}
	writer, err := w.CreateHeader(header)
	if err != nil {
		return err
	}
	if stats == nil {
		return fmt.Errorf("备份条目统计器不能为空")
	}
	return stats.addFileWithProgress(header.Name, srcFile, writer, func(bytesWritten int64) {
		if progress != nil {
			progress(stats.byteSize + bytesWritten)
		}
	})
}
