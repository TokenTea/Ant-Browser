package backend

import (
	"ant-chrome/backend/internal/backup"
	"ant-chrome/backend/internal/fsutil"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// OpenBackupPath 在系统文件管理器中打开本地备份目录，或打开并选中本地备份 ZIP 文件。
func (a *App) OpenBackupPath(backupPath string) error {
	absPath, err := a.resolveOpenableBackupPath(backupPath)
	if err != nil {
		return err
	}
	return openPathInFileManager(absPath)
}

func (a *App) resolveOpenableBackupPath(backupPath string) (string, error) {
	resolvedPath, err := fsutil.ResolveExistingPath(a.resolveAppPath, backupPath, "备份路径不能为空")
	if err != nil {
		return "", err
	}
	if info, statErr := os.Stat(resolvedPath); statErr == nil && info.IsDir() {
		absPath, absErr := filepath.Abs(resolvedPath)
		if absErr != nil {
			return "", fmt.Errorf("获取备份目录绝对路径失败: %w", absErr)
		}
		return absPath, nil
	}

	resolvedFile, _, err := a.resolveBackupFile(backupPath)
	if err != nil {
		return "", err
	}
	absPath, err := filepath.Abs(resolvedFile)
	if err != nil {
		return "", fmt.Errorf("获取备份文件绝对路径失败: %w", err)
	}
	return absPath, nil
}

func (a *App) GetBackupFileInfo(backupPath string) (map[string]interface{}, error) {
	resolvedPath, info, err := a.resolveBackupFile(backupPath)
	if err != nil {
		return nil, err
	}
	result := map[string]interface{}{
		"size":       info.Size(),
		"modifiedAt": info.ModTime().UTC().Format(time.RFC3339Nano),
	}
	if packageInfo, inspectErr := inspectBackupPackageInfo(resolvedPath); inspectErr == nil {
		for key, value := range backupPackageInfoFields(packageInfo) {
			result[key] = value
		}
	} else {
		result["packageType"] = "unknown"
	}
	return result, nil
}

func (a *App) resolveBackupFile(backupPath string) (string, os.FileInfo, error) {
	resolvedPath, err := fsutil.ResolveExistingPath(a.resolveAppPath, backupPath, "备份路径不能为空")
	if err != nil {
		return "", nil, err
	}
	if !strings.EqualFold(filepath.Ext(resolvedPath), ".zip") {
		return "", nil, fmt.Errorf("备份文件必须是 ZIP 文件")
	}

	info, err := os.Stat(resolvedPath)
	if err != nil {
		if os.IsNotExist(err) {
			return "", nil, fmt.Errorf("备份文件不存在: %s", resolvedPath)
		}
		return "", nil, fmt.Errorf("读取备份文件失败: %w", err)
	}
	if !info.Mode().IsRegular() {
		return "", nil, fmt.Errorf("备份路径不是普通文件: %s", resolvedPath)
	}
	return resolvedPath, info, nil
}

func backupNormalizePath(path string) string {
	return strings.ToLower(filepath.Clean(strings.TrimSpace(path)))
}

func backupPathExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

func backupSamePath(a, b string) bool {
	return backupNormalizePath(a) == backupNormalizePath(b)
}

func backupPathWithin(path, root string) bool {
	p := backupNormalizePath(path)
	r := backupNormalizePath(root)
	if p == r {
		return true
	}
	if !strings.HasSuffix(r, string(filepath.Separator)) {
		r += string(filepath.Separator)
	}
	return strings.HasPrefix(p, r)
}

func backupUniqueNonEmpty(list []string) []string {
	seen := map[string]struct{}{}
	out := make([]string, 0, len(list))
	for _, item := range list {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		key := backupNormalizePath(item)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, item)
	}
	return out
}

type backupExportOptions struct {
	allowSkipRunning bool
	includeCores     bool
}

func (a *App) backupExportPackageToPath(savePath string) (map[string]interface{}, error) {
	return a.backupExportPackageToPathWithOptions(savePath, backupExportOptions{})
}

func (a *App) backupExportPackageToPathWithOptions(savePath string, opts backupExportOptions) (map[string]interface{}, error) {
	if strings.TrimSpace(savePath) == `` {
		return nil, fmt.Errorf(`backup export path is empty`)
	}
	a.backupEmitExportProgress(`starting`, 0, `checking running profiles`)
	runningNames, runningDirs := a.backupRunningProfiles()
	var skipAbsDirs []string
	var skippedProfiles []string
	var skippedProfileIDs []string
	if len(runningNames) > 0 {
		if !opts.allowSkipRunning {
			message := fmt.Sprintf(`stop running profiles before export: %s`, strings.Join(runningNames, `, `))
			a.backupEmitExportProgress(`error`, 100, message)
			return nil, fmt.Errorf(`%s`, message)
		}
		skippedProfiles = runningNames
		skippedProfileIDs = a.backupRunningProfileIDs()
		skipAbsDirs = append(skipAbsDirs, runningDirs...)
	}
	a.backupEmitExportProgress(`preparing`, 8, `collecting backup scope`)
	resumeWriters := a.backupQuiesceDBWritersForExport()
	defer resumeWriters()

	scope, err := a.backupBuildScopeWithOptions(opts.includeCores)
	if err != nil {
		a.backupEmitExportProgress(`error`, 100, fmt.Sprintf(`backup export failed: %v`, err))
		return nil, err
	}
	cleanupSnapshot, err := a.backupPrepareExportSnapshot(&scope)
	if err != nil {
		a.backupEmitExportProgress(`error`, 100, fmt.Sprintf(`backup export failed: %v`, err))
		return nil, err
	}
	defer cleanupSnapshot()
	if backupScopeHasDatabaseSnapshot(scope) {
		dbAbs := a.backupResolveDBPath(a.config)
		if dbAbs != "" {
			skipAbsDirs = append(skipAbsDirs, dbAbs, dbAbs+"-wal", dbAbs+"-shm")
		}
	}
	manifest := backup.BuildManifest(scope, a.appName(), a.appVersion(), time.Now())
	a.backupEmitExportProgress(`preparing`, 15, `writing backup package`)

	includedEntries, skippedEntries, fileCount, err := backupWritePackageZipWithOptions(savePath, scope, manifest, a.backupEmitExportProgressMeta, skipAbsDirs)
	if err != nil {
		a.backupEmitExportProgress(`error`, 100, fmt.Sprintf(`backup export failed: %v`, err))
		return nil, err
	}

	result := map[string]interface{}{
		`cancelled`:       false,
		`zipPath`:         savePath,
		`includedEntries`: includedEntries,
		`skippedEntries`:  skippedEntries,
		`fileCount`:       fileCount,
		`message`:         `backup export complete`,
	}
	if len(skippedProfiles) > 0 {
		skipWarning := fmt.Sprintf(`已跳过运行中实例：%s`, strings.Join(skippedProfiles, `、`))
		result[`skippedProfiles`] = skippedProfiles
		if len(skippedProfileIDs) > 0 {
			result[`skippedProfileIds`] = skippedProfileIDs
		}
		result[`warnings`] = []string{skipWarning}
		result[`message`] = fmt.Sprintf(`backup export complete (%s)`, skipWarning)
	}
	return result, nil
}

func (a *App) backupRunningProfileIDs() []string {
	if a == nil || a.browserMgr == nil {
		return nil
	}
	a.browserMgr.InitData()
	profiles := a.browserMgr.List()
	a.browserMgr.Mutex.Lock()
	trackedProcesses := make(map[string]*exec.Cmd, len(a.browserMgr.BrowserProcesses))
	for profileID, command := range a.browserMgr.BrowserProcesses {
		trackedProcesses[profileID] = command
	}
	a.browserMgr.Mutex.Unlock()

	ids := make([]string, 0)
	seen := make(map[string]struct{})
	for _, profile := range profiles {
		if !browserProfileHasRuntime(a, &profile, trackedProcesses[profile.ProfileId]) {
			continue
		}
		id := strings.TrimSpace(profile.ProfileId)
		if id == `` {
			continue
		}
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return ids
}

func (a *App) backupExportProfilePackageToPath(savePath string, profileIDs []string) (map[string]interface{}, error) {
	if strings.TrimSpace(savePath) == `` {
		return nil, fmt.Errorf(`backup export path is empty`)
	}
	ids := normalizeProfilePackageIDs(profileIDs)
	if len(ids) == 0 {
		return nil, fmt.Errorf(`请选择要备份的实例`)
	}

	a.backupEmitExportProgress(`starting`, 0, `正在检查选中的实例...`)
	profiles, err := a.collectProfilesForPackage(ids)
	if err != nil {
		a.backupEmitExportProgress(`error`, 100, fmt.Sprintf(`实例备份失败: %v`, err))
		return nil, err
	}
	a.backupEmitExportProgress(`preparing`, 10, fmt.Sprintf(`正在准备 %d 个实例...`, len(profiles)))
	fileCount, err := a.writeProfilePackage(savePath, profiles)
	if err != nil {
		a.backupEmitExportProgress(`error`, 100, fmt.Sprintf(`实例备份失败: %v`, err))
		return nil, err
	}
	a.backupEmitExportProgress(`done`, 100, `实例备份完成`)
	result := map[string]interface{}{
		`cancelled`:    false,
		`zipPath`:      savePath,
		`profileCount`: len(profiles),
		`profileNames`: profilePackageProfileNames(profiles),
		`fileCount`:    fileCount,
		`packageType`:  `profile`,
		`message`:      `实例备份完成`,
	}
	return result, nil
}
