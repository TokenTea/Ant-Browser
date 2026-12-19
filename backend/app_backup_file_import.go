package backend

import (
	"ant-chrome/backend/internal/backup"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/logger"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

func (a *App) backupImportFileTrees(payloadRoot string, incomingCfg *config.Config, manifest backup.Manifest, stats *backupMergeStats, onIssue func(componentID, componentName string, err error), referenceMappings ...*backupImportReferenceMappings) {
	a.backupImportFileTreesWithRollback(payloadRoot, incomingCfg, manifest, stats, onIssue, nil, referenceMappings...)
}

func (a *App) backupImportFileTreesWithRollback(payloadRoot string, incomingCfg *config.Config, manifest backup.Manifest, stats *backupMergeStats, onIssue func(componentID, componentName string, err error), rollback *backupImportRollback, referenceMappings ...*backupImportReferenceMappings) {
	report := func(componentID, componentName string, err error) {
		if onIssue != nil && err != nil {
			onIssue(componentID, componentName, err)
		}
	}

	appDataSrc := filepath.Join(payloadRoot, "app", "data")
	appDataDst := a.resolveAppPath("data")
	if backupPathExists(appDataSrc) {
		if err := backupSyncDir(appDataSrc, appDataDst, stats, backupShouldSkipAppDBFile, rollback); err != nil {
			report("app_data_root", "应用数据目录（含数据库、快照及默认浏览器数据）", err)
		}
	}

	userDataSrc := filepath.Join(payloadRoot, "browser", "user-data")
	userDataDst := a.backupResolveUserDataRoot(a.config)
	if backupPathExists(userDataSrc) {
		if err := backupSyncDir(userDataSrc, userDataDst, stats, nil, rollback); err != nil {
			report("browser_user_data_root", "浏览器用户数据根目录", err)
		}
	}

	chromeSrc := filepath.Join(payloadRoot, "browser", "cores", "chrome")
	chromeDst := a.resolveAppPath("chrome")
	if backupPathExists(chromeSrc) {
		if err := backupSyncDir(chromeSrc, chromeDst, stats, nil, rollback); err != nil {
			report("browser_core_root", "默认内核目录", err)
		}
	}

	externalSrcRoot := filepath.Join(payloadRoot, "browser", "cores", "external")
	if backupPathExists(externalSrcRoot) {
		sourceExternal := make([]string, 0)
		entries, err := os.ReadDir(externalSrcRoot)
		if err != nil {
			report("browser_core_external", "额外内核目录（来自配置 cores）", err)
			return
		}
		for _, entry := range entries {
			if !entry.IsDir() {
				continue
			}
			sourceExternal = append(sourceExternal, entry.Name())
		}
		sort.Strings(sourceExternal)

		targetExternal := a.backupCollectExternalCoreTargets(incomingCfg)
		if incomingCfg == nil && len(targetExternal) == 0 {
			for _, folder := range sourceExternal {
				componentID := "browser_core_external_" + folder
				report(componentID, "额外内核目录（来自配置 cores）", fmt.Errorf("缺少可用配置，无法映射目标路径"))
			}
			return
		}

		sourceCoreIDs := backupExternalCoreIDsByFolder(manifest)
		var importMappings *backupImportReferenceMappings
		if len(referenceMappings) > 0 {
			importMappings = referenceMappings[0]
		}
		usedTargets := make(map[string]struct{}, len(targetExternal))
		fallbackIndex := 0
		for _, folder := range sourceExternal {
			src := filepath.Join(externalSrcRoot, folder)
			componentID := "browser_core_external_" + folder
			coreID := sourceCoreIDs[folder]
			if importMappings != nil {
				if mappedCoreID := backupImportMappedID(importMappings.Cores, coreID); mappedCoreID != "" {
					coreID = mappedCoreID
				}
			}
			dst, ok := backupSelectExternalCoreTarget(targetExternal, coreID, usedTargets, &fallbackIndex)
			if !ok {
				stats.Skipped++
				report(componentID, "额外内核目录（来自配置 cores）", fmt.Errorf("目标配置缺失，无法导入该外部内核目录"))
				continue
			}
			appRoot := a.appStateRootAbs()
			if !backupPathWithin(dst, appRoot) || backupSamePath(dst, appRoot) {
				stats.Skipped++
				logger.New("Backup").Warn("跳过应用目录之外的外部内核还原，避免写入系统安装目录",
					logger.F("component_id", componentID),
					logger.F("core_id", coreID),
					logger.F("target_path", dst),
				)
				continue
			}
			if err := backupSyncDir(src, dst, stats, nil, rollback); err != nil {
				report(componentID, "额外内核目录（来自配置 cores）", err)
				continue
			}
		}
	}
}

type backupExternalCoreTarget struct {
	CoreId string
	Path   string
}

func (a *App) backupCollectExternalCoreTargets(cfg *config.Config) []backupExternalCoreTarget {
	if a == nil && cfg == nil {
		return nil
	}
	defaultChromeRoot := a.resolveAppPath("chrome")
	externalChromeRoot := a.resolveAppPath(filepath.Join("chrome", "external"))
	seenPaths := map[string]struct{}{}
	seenIDs := map[string]struct{}{}
	result := make([]backupExternalCoreTarget, 0)

	addTarget := func(coreID, corePath string) {
		p := strings.TrimSpace(corePath)
		if p == "" {
			return
		}
		id := strings.TrimSpace(coreID)
		idKey := strings.ToLower(id)
		if idKey != "" {
			if _, ok := seenIDs[idKey]; ok {
				return
			}
		}
		abs := a.resolveAppPath(p)
		if backupPathWithin(abs, defaultChromeRoot) && (!backupPathWithin(abs, externalChromeRoot) || backupSamePath(abs, externalChromeRoot)) {
			return
		}
		norm := backupNormalizePath(abs)
		if _, ok := seenPaths[norm]; ok {
			return
		}
		seenPaths[norm] = struct{}{}
		if idKey != "" {
			seenIDs[idKey] = struct{}{}
		}
		result = append(result, backupExternalCoreTarget{
			CoreId: id,
			Path:   abs,
		})
	}

	// 优先读取已合并的 SQLite browser_cores（SQLite 模式下 config.yaml 中 cores 通常为空）。
	if a != nil && a.browserMgr != nil && a.browserMgr.CoreDAO != nil {
		if cores, err := a.browserMgr.CoreDAO.List(); err == nil {
			for _, core := range cores {
				addTarget(core.CoreId, core.CorePath)
			}
		}
	} else if a != nil && a.db != nil && a.db.GetConn() != nil {
		if rows, err := a.db.GetConn().Query(`SELECT core_id, COALESCE(core_path, '') FROM browser_cores ORDER BY sort_order ASC, created_at ASC`); err == nil {
			for rows.Next() {
				var coreID, corePath string
				if scanErr := rows.Scan(&coreID, &corePath); scanErr == nil {
					addTarget(coreID, corePath)
				}
			}
			_ = rows.Close()
		}
	}

	if cfg != nil {
		for _, core := range cfg.Browser.Cores {
			addTarget(core.CoreId, core.CorePath)
		}
	}

	sort.Slice(result, func(i, j int) bool {
		return backupNormalizePath(result[i].Path) < backupNormalizePath(result[j].Path)
	})
	return result
}

func backupExternalCoreIDsByFolder(manifest backup.Manifest) map[string]string {
	result := make(map[string]string)
	const prefix = "payload/browser/cores/external/"
	for _, entry := range manifest.Entries {
		coreID := strings.TrimSpace(entry.CoreId)
		if coreID == "" {
			continue
		}
		archivePath := filepath.ToSlash(strings.TrimSuffix(strings.TrimSpace(entry.ArchivePath), "/"))
		if !strings.HasPrefix(archivePath, prefix) {
			continue
		}
		folder := strings.TrimPrefix(archivePath, prefix)
		if folder == "" || strings.Contains(folder, "/") {
			continue
		}
		result[folder] = coreID
	}
	return result
}

func backupSelectExternalCoreTarget(targets []backupExternalCoreTarget, coreID string, used map[string]struct{}, fallbackIndex *int) (string, bool) {
	coreID = strings.TrimSpace(coreID)
	if coreID != "" {
		for _, target := range targets {
			if _, usedAlready := used[target.Path]; usedAlready {
				continue
			}
			if strings.EqualFold(strings.TrimSpace(target.CoreId), coreID) {
				used[target.Path] = struct{}{}
				return target.Path, true
			}
		}
	}

	for *fallbackIndex < len(targets) {
		target := targets[*fallbackIndex]
		*fallbackIndex = *fallbackIndex + 1
		if _, usedAlready := used[target.Path]; usedAlready {
			continue
		}
		used[target.Path] = struct{}{}
		return target.Path, true
	}
	return "", false
}
