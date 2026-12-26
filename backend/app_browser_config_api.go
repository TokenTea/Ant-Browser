package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/fingerprintcheck"
	"ant-chrome/backend/internal/logger"
	"ant-chrome/backend/internal/proxy"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

func (a *App) GetBrowserSettings() BrowserSettings {
	if a == nil || a.config == nil {
		return BrowserSettings{
			AutoSyncDisplayScale: true,
		}
	}
	unlock := config.LockConfigWrite()
	defer unlock()
	return BrowserSettings{
		UserDataRoot:           a.config.Browser.UserDataRoot,
		DefaultFingerprintArgs: append([]string{}, a.config.Browser.DefaultFingerprintArgs...),
		DefaultLaunchArgs:      append([]string{}, a.config.Browser.DefaultLaunchArgs...),
		DefaultStartURLs:       append([]string{}, a.config.Browser.DefaultStartURLs...),
		RestoreLastSession:     a.config.Browser.RestoreLastSession,
		AutoSyncDisplayScale:   a.config.Browser.AutoSyncDisplayScaleEnabled(),
		MaxConcurrentInstances: a.config.Browser.MaxConcurrentInstances,
		BridgeCustomDNS:        config.BridgeCustomDNSValue(a.config),
		FingerprintCheckURL:    strings.TrimSpace(a.config.Browser.FingerprintCheckURL),
	}
}

type browserSettingsSnapshot struct {
	UserDataRoot           string
	DefaultFingerprintArgs []string
	DefaultLaunchArgs      []string
	DefaultStartURLs       []string
	RestoreLastSession     bool
	AutoSyncDisplayScale   *bool
	MaxConcurrentInstances int
	BridgeCustomDNS        string
	FingerprintCheckURL    string
}

func cloneStringSlicePreserveNil(values []string) []string {
	if values == nil {
		return nil
	}
	cloned := make([]string, len(values))
	copy(cloned, values)
	return cloned
}

func cloneBoolPtr(v *bool) *bool {
	if v == nil {
		return nil
	}
	copied := *v
	return &copied
}

func captureBrowserSettingsSnapshot(cfg config.BrowserConfig) browserSettingsSnapshot {
	return browserSettingsSnapshot{
		UserDataRoot:           cfg.UserDataRoot,
		DefaultFingerprintArgs: cloneStringSlicePreserveNil(cfg.DefaultFingerprintArgs),
		DefaultLaunchArgs:      cloneStringSlicePreserveNil(cfg.DefaultLaunchArgs),
		DefaultStartURLs:       cloneStringSlicePreserveNil(cfg.DefaultStartURLs),
		RestoreLastSession:     cfg.RestoreLastSession,
		AutoSyncDisplayScale:   cloneBoolPtr(cfg.AutoSyncDisplayScale),
		MaxConcurrentInstances: cfg.MaxConcurrentInstances,
		BridgeCustomDNS:        cfg.BridgeCustomDNS,
		FingerprintCheckURL:    cfg.FingerprintCheckURL,
	}
}

func restoreBrowserSettingsSnapshot(cfg *config.BrowserConfig, snap browserSettingsSnapshot) {
	if cfg == nil {
		return
	}
	cfg.UserDataRoot = snap.UserDataRoot
	cfg.DefaultFingerprintArgs = cloneStringSlicePreserveNil(snap.DefaultFingerprintArgs)
	cfg.DefaultLaunchArgs = cloneStringSlicePreserveNil(snap.DefaultLaunchArgs)
	cfg.DefaultStartURLs = cloneStringSlicePreserveNil(snap.DefaultStartURLs)
	cfg.RestoreLastSession = snap.RestoreLastSession
	cfg.AutoSyncDisplayScale = cloneBoolPtr(snap.AutoSyncDisplayScale)
	cfg.MaxConcurrentInstances = snap.MaxConcurrentInstances
	cfg.BridgeCustomDNS = snap.BridgeCustomDNS
	cfg.FingerprintCheckURL = snap.FingerprintCheckURL
}

func (a *App) SaveBrowserSettings(settings BrowserSettings) error {
	if a == nil || a.config == nil {
		return fmt.Errorf("应用配置未初始化")
	}
	log := logger.New("Browser")
	customDNS := strings.TrimSpace(settings.BridgeCustomDNS)
	if customDNS != "" && !proxy.HasUsableDNS(customDNS) {
		return fmt.Errorf("自定义桥接 DNS 未包含可用地址，请填写 IP、DoH/DoT 地址或完整 dns: YAML")
	}
	fingerprintCheckURL := strings.TrimSpace(settings.FingerprintCheckURL)
	if fingerprintCheckURL != "" {
		normalizedCheckURL, err := fingerprintcheck.NormalizeCheckBaseURL(fingerprintCheckURL)
		if err != nil {
			return err
		}
		fingerprintCheckURL = normalizedCheckURL
	}
	userDataRoot := strings.TrimSpace(settings.UserDataRoot)
	maxConcurrent := settings.MaxConcurrentInstances
	if maxConcurrent < 0 {
		maxConcurrent = 0
	}
	if err := a.migrateBrowserUserDataRoot(userDataRoot); err != nil {
		log.Error("用户数据根目录迁移失败", logger.F("error", err.Error()))
		return err
	}

	unlock := config.LockConfigWrite()
	prev := captureBrowserSettingsSnapshot(a.config.Browser)
	a.config.Browser.UserDataRoot = userDataRoot
	a.config.Browser.DefaultFingerprintArgs = append([]string{}, settings.DefaultFingerprintArgs...)
	a.config.Browser.DefaultLaunchArgs = append([]string{}, settings.DefaultLaunchArgs...)
	if settings.DefaultStartURLs != nil {
		a.config.Browser.DefaultStartURLs = normalizeNonEmptyStrings(settings.DefaultStartURLs)
	} else if a.config.Browser.DefaultStartURLs == nil {
		a.config.Browser.DefaultStartURLs = config.DefaultBrowserStartURLs()
	}
	a.config.Browser.RestoreLastSession = settings.RestoreLastSession
	autoSyncDisplayScale := settings.AutoSyncDisplayScale
	a.config.Browser.AutoSyncDisplayScale = &autoSyncDisplayScale
	a.config.Browser.MaxConcurrentInstances = maxConcurrent
	a.config.Browser.BridgeCustomDNS = customDNS
	a.config.Browser.FingerprintCheckURL = fingerprintCheckURL
	err := a.config.SaveLocked(a.resolveAppPath("config.yaml"))
	if err != nil {
		restoreBrowserSettingsSnapshot(&a.config.Browser, prev)
		unlock()
		log.Error("浏览器配置保存失败", logger.F("error", err))
		return err
	}
	unlock()

	a.reconcileInstanceLaunchSlots()
	return nil
}

type browserUserDataMove struct {
	from string
	to   string
}

// migrateBrowserUserDataRoot prevents a root-directory setting change from silently
// rebinding every relative profile to an unrelated empty directory.
func (a *App) migrateBrowserUserDataRoot(nextRoot string) error {
	if a == nil || a.config == nil || a.browserMgr == nil {
		return nil
	}
	unlock := config.LockConfigWrite()
	oldRoot := strings.TrimSpace(a.config.Browser.UserDataRoot)
	unlock()
	newRoot := strings.TrimSpace(nextRoot)
	if oldRoot == "" {
		oldRoot = "data"
	}
	if newRoot == "" {
		newRoot = "data"
	}
	oldAbs := a.resolveAppPath(oldRoot)
	newAbs := a.resolveAppPath(newRoot)
	oldAbs, _ = filepath.Abs(oldAbs)
	newAbs, _ = filepath.Abs(newAbs)
	if strings.EqualFold(filepath.Clean(oldAbs), filepath.Clean(newAbs)) {
		return nil
	}

	profiles := a.browserMgr.List()
	for _, profile := range profiles {
		if profile.Running {
			return fmt.Errorf("实例 %q 正在运行，请先停止所有实例后再修改用户数据根目录", profile.ProfileName)
		}
	}

	moves := make([]browserUserDataMove, 0, len(profiles))
	for _, profile := range profiles {
		relative := strings.TrimSpace(profile.UserDataDir)
		if relative == "" {
			relative = strings.TrimSpace(profile.ProfileId)
		}
		if relative == "" || filepath.IsAbs(relative) {
			continue
		}
		from := filepath.Clean(filepath.Join(oldAbs, relative))
		to := filepath.Clean(filepath.Join(newAbs, relative))
		if strings.EqualFold(from, to) {
			continue
		}
		fromInfo, fromErr := os.Stat(from)
		if fromErr != nil {
			if os.IsNotExist(fromErr) {
				continue
			}
			return fmt.Errorf("检查旧实例目录 %s 失败：%w", from, fromErr)
		}
		if !fromInfo.IsDir() {
			return fmt.Errorf("旧实例路径不是目录：%s", from)
		}
		if _, toErr := os.Stat(to); toErr == nil {
			return fmt.Errorf("新实例目录已存在，拒绝覆盖：%s", to)
		} else if !os.IsNotExist(toErr) {
			return fmt.Errorf("检查新实例目录 %s 失败：%w", to, toErr)
		}
		moves = append(moves, browserUserDataMove{from: from, to: to})
	}

	moved := make([]browserUserDataMove, 0, len(moves))
	for _, move := range moves {
		if err := os.MkdirAll(filepath.Dir(move.to), 0o755); err != nil {
			return fmt.Errorf("创建新实例目录父目录失败：%w", err)
		}
		if err := os.Rename(move.from, move.to); err != nil {
			for index := len(moved) - 1; index >= 0; index-- {
				_ = os.Rename(moved[index].to, moved[index].from)
			}
			return fmt.Errorf("迁移实例目录 %s 到 %s 失败：%w", move.from, move.to, err)
		}
		moved = append(moved, move)
	}
	return nil
}

func (a *App) BrowserCoreList() []BrowserCore {
	if a == nil || a.browserMgr == nil {
		return []BrowserCore{}
	}
	return a.browserMgr.ListCores()
}

func (a *App) BrowserCoreSave(input BrowserCoreInput) error {
	if a == nil || a.browserMgr == nil {
		return fmt.Errorf(`browser manager is nil`)
	}
	return a.browserMgr.SaveCore(input)
}

func (a *App) BrowserCoreDelete(coreId string) error {
	if a == nil || a.browserMgr == nil {
		return fmt.Errorf(`browser manager is nil`)
	}
	return a.browserMgr.DeleteCore(coreId)
}

func (a *App) BrowserCoreSetDefault(coreId string) error {
	if a == nil || a.browserMgr == nil {
		return fmt.Errorf(`browser manager is nil`)
	}
	return a.browserMgr.SetDefaultCore(coreId)
}

func (a *App) BrowserCoreValidate(corePath string) BrowserCoreValidateResult {
	if a == nil || a.browserMgr == nil {
		return BrowserCoreValidateResult{Valid: false, Message: `browser manager is nil`}
	}
	return a.browserMgr.ValidateCorePath(corePath)
}

func (a *App) BrowserCoreExtendedInfo() []BrowserCoreExtendedInfo {
	if a == nil || a.browserMgr == nil {
		return []BrowserCoreExtendedInfo{}
	}
	return a.browserMgr.GetCoresExtendedInfo()
}

// BrowserCoreScan 重新扫描 chrome 目录，自动注册新内核
func (a *App) BrowserCoreScan() []BrowserCore {
	if a == nil || a.browserMgr == nil {
		return []BrowserCore{}
	}
	a.autoDetectCores()
	return a.browserMgr.ListCores()
}

// BrowserCoreImportLocal 选择一个已解压内核目录或归档文件并注册。
func (a *App) BrowserCoreImportLocal() (*BrowserCore, error) {
	if a.ctx == nil {
		return nil, fmt.Errorf("app context is nil")
	}
	if a.browserMgr == nil {
		return nil, fmt.Errorf("browser manager is nil")
	}

	selectedPath, err := wailsruntime.OpenFileDialog(a.ctx, wailsruntime.OpenDialogOptions{
		Title: "选择 Chrome 内核归档文件",
		Filters: []wailsruntime.FileFilter{
			{DisplayName: "Chrome 内核归档 (" + browser.SupportedCoreArchiveDescription() + ")", Pattern: browser.SupportedCoreArchivePattern()},
			{DisplayName: "所有文件 (*.*)", Pattern: "*.*"},
		},
	})
	if err != nil {
		return nil, err
	}
	selectedPath = strings.TrimSpace(selectedPath)
	if selectedPath == "" {
		return nil, nil
	}

	absPath, err := filepath.Abs(selectedPath)
	if err != nil {
		return nil, err
	}
	return a.importLocalBrowserCoreArchive(absPath)
}

func (a *App) importLocalBrowserCoreArchive(archivePath string) (*BrowserCore, error) {
	archiveName := strings.TrimSpace(filepath.Base(archivePath))
	coreName := strings.TrimSpace(coreNameFromArchiveName(archiveName))
	if coreName == "" {
		coreName = "本地内核"
	}

	targetCorePath := filepath.Join("chrome", coreName)
	targetDir := a.browserMgr.ResolveRelativePath(targetCorePath)
	if _, err := os.Stat(targetDir); err == nil {
		return nil, fmt.Errorf("同名内核目录已存在：%s", targetCorePath)
	} else if err != nil && !os.IsNotExist(err) {
		return nil, err
	}

	parentDir := filepath.Dir(targetDir)
	if err := os.MkdirAll(parentDir, 0o755); err != nil {
		return nil, err
	}
	tempExtractDir, err := os.MkdirTemp(parentDir, coreName+"_import_*")
	if err != nil {
		return nil, err
	}
	cleanupTempExtract := true
	defer func() {
		if cleanupTempExtract {
			_ = os.RemoveAll(tempExtractDir)
		}
	}()

	a.emitBrowserCoreImportProgress("extracting", 0, "开始解压本地内核包...")
	if err := browser.ExtractCoreArchiveAndStripRootForImport(archivePath, tempExtractDir, func(progress int, message string) {
		a.emitBrowserCoreImportProgress("extracting", progress, message)
	}); err != nil {
		a.emitBrowserCoreImportProgress("error", 0, "解压失败: "+err.Error())
		return nil, fmt.Errorf("解压失败: %w", err)
	}
	a.emitBrowserCoreImportProgress("validating", 90, "正在校验内核可执行文件...")
	if _, _, ok := browser.FindCoreExecutable(tempExtractDir); !ok {
		err := fmt.Errorf("所选归档不是当前平台可用的内核包：当前平台 %s，未找到浏览器可执行文件（候选：%s）", browser.CoreExecutablePlatform(), strings.Join(browser.CoreExecutableCandidates(), ", "))
		a.emitBrowserCoreImportProgress("error", 0, err.Error())
		return nil, err
	}
	a.emitBrowserCoreImportProgress("saving", 95, "正在保存内核配置...")
	if err := os.Rename(tempExtractDir, targetDir); err != nil {
		a.emitBrowserCoreImportProgress("error", 0, "保存内核目录失败: "+err.Error())
		return nil, err
	}
	cleanupTempExtract = false

	input := browser.CoreInput{
		CoreName:  coreName,
		CorePath:  targetCorePath,
		IsDefault: len(a.browserMgr.ListCores()) == 0,
	}
	if err := a.browserMgr.SaveCore(input); err != nil {
		a.emitBrowserCoreImportProgress("error", 0, "保存配置失败: "+err.Error())
		return nil, err
	}
	for _, saved := range a.browserMgr.ListCores() {
		if normalizeCorePathForCompare(saved.CorePath) == normalizeCorePathForCompare(targetCorePath) {
			a.emitBrowserCoreImportProgress("done", 100, "导入完成")
			return &saved, nil
		}
	}
	err = fmt.Errorf("本地内核已保存但未能读取结果")
	a.emitBrowserCoreImportProgress("error", 0, err.Error())
	return nil, err
}

func (a *App) emitBrowserCoreImportProgress(phase string, progress int, message string) {
	if a == nil || a.ctx == nil {
		return
	}
	a.emitRuntimeEvent("core-import:progress", map[string]interface{}{
		"phase":    phase,
		"progress": progress,
		"message":  message,
	})
}

func coreNameFromArchiveName(name string) string {
	name = strings.TrimSpace(name)
	for _, suffix := range []string{".tar.gz", ".tar.xz", ".tar.bz2", ".tgz", ".txz", ".tbz2", ".zip", ".tar"} {
		if strings.HasSuffix(strings.ToLower(name), suffix) {
			return strings.TrimSpace(name[:len(name)-len(suffix)])
		}
	}
	return strings.TrimSuffix(name, filepath.Ext(name))
}

// BrowserCoreImportLocalDirectory 选择一个已解压内核目录并直接注册，不下载、不复制文件。
func (a *App) BrowserCoreImportLocalDirectory() (*BrowserCore, error) {
	if a.ctx == nil {
		return nil, fmt.Errorf("app context is nil")
	}
	if a.browserMgr == nil {
		return nil, fmt.Errorf("browser manager is nil")
	}

	selectedDir, err := wailsruntime.OpenDirectoryDialog(a.ctx, wailsruntime.OpenDialogOptions{
		Title: "选择已解压的 Chrome 内核目录",
	})
	if err != nil {
		return nil, err
	}
	selectedDir = strings.TrimSpace(selectedDir)
	if selectedDir == "" {
		return nil, nil
	}

	absDir, err := filepath.Abs(selectedDir)
	if err != nil {
		return nil, err
	}
	if _, _, ok := browser.FindCoreExecutable(absDir); !ok {
		return nil, fmt.Errorf("所选目录不是当前平台可用的内核目录：当前平台 %s，未找到浏览器可执行文件（候选：%s）", browser.CoreExecutablePlatform(), strings.Join(browser.CoreExecutableCandidates(), ", "))
	}

	corePath := a.relativeCorePathIfPossible(absDir)
	coreName := strings.TrimSpace(filepath.Base(absDir))
	if coreName == "" || coreName == "." || coreName == string(filepath.Separator) {
		coreName = "本地内核"
	}

	for _, existing := range a.browserMgr.ListCores() {
		if normalizeCorePathForCompare(existing.CorePath) == normalizeCorePathForCompare(corePath) {
			return &existing, nil
		}
	}

	input := browser.CoreInput{
		CoreName:  coreName,
		CorePath:  corePath,
		IsDefault: len(a.browserMgr.ListCores()) == 0,
	}
	if err := a.browserMgr.SaveCore(input); err != nil {
		return nil, err
	}

	for _, saved := range a.browserMgr.ListCores() {
		if normalizeCorePathForCompare(saved.CorePath) == normalizeCorePathForCompare(corePath) {
			return &saved, nil
		}
	}
	return nil, fmt.Errorf("本地内核已保存但未能读取结果")
}

func (a *App) relativeCorePathIfPossible(absDir string) string {
	for _, root := range []string{a.appRootAbs(), a.appStateRootAbs()} {
		root = strings.TrimSpace(root)
		if root == "" {
			continue
		}
		rootAbs, err := filepath.Abs(root)
		if err != nil {
			continue
		}
		rel, err := filepath.Rel(rootAbs, absDir)
		if err == nil && rel != "." && rel != ".." && !strings.HasPrefix(filepath.ToSlash(rel), "../") && !filepath.IsAbs(rel) {
			return filepath.ToSlash(rel)
		}
	}
	return absDir
}

// BrowserCoreDownload 在线下载并自动解压配置内核
func (a *App) BrowserCoreDownload(coreName, url, proxyConfig string) error {
	return a.BrowserCoreDownloadWithEngine(coreName, url, proxyConfig, "")
}

// BrowserCoreDownloadWithEngine 在线下载并按指定驱动类型配置内核
func (a *App) BrowserCoreDownloadWithEngine(coreName, url, proxyConfig, engineType string) error {
	a.maintenanceMu.Lock()
	defer a.maintenanceMu.Unlock()
	if a.browserMgr == nil {
		return fmt.Errorf("浏览器管理器未初始化")
	}
	return a.startBackgroundTask(func(ctx context.Context) {
		a.browserMgr.DownloadAndExtractCoreWithEngine(ctx, coreName, url, proxyConfig, engineType)
	})
}

// BrowserCoreRedownload 重新下载并替换指定内核目录
func (a *App) BrowserCoreRedownload(coreId, url, proxyConfig string) error {
	a.maintenanceMu.Lock()
	defer a.maintenanceMu.Unlock()
	if a.browserMgr == nil {
		return fmt.Errorf("浏览器管理器未初始化")
	}
	return a.startBackgroundTask(func(ctx context.Context) {
		a.browserMgr.RedownloadCore(ctx, coreId, url, proxyConfig)
	})
}
