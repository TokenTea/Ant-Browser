//go:build windows

package backend

import (
	"ant-chrome/backend/internal/logger"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"syscall"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const (
	defaultBrowserProgID    = "AntBrowserURL"
	defaultBrowserAppKey    = "AntBrowser"
	win11MinBuildNumber     = 22000
	defaultAppsSettingsBase = "ms-settings:defaultapps"
	shcneAssocChanged       = 0x08000000
	shcnfIDList             = 0x0000
)

type windowsDefaultBrowserRegistry struct {
	softwarePrefix        string
	urlAssociationsPrefix string
}

type rememberedDefaultBrowser struct {
	ProgID          string
	AppName         string
	RegisteredApp   string
	RegisteredScope string
}

func newDefaultBrowserRegistry() windowsDefaultBrowserRegistry {
	return windowsDefaultBrowserRegistry{softwarePrefix: "Software"}
}

func (r windowsDefaultBrowserRegistry) classesKeyPath() string {
	return filepath.Join(r.softwarePrefix, "Classes", defaultBrowserProgID)
}

func (r windowsDefaultBrowserRegistry) startMenuClientKeyPath() string {
	return filepath.Join(r.softwarePrefix, "Clients", "StartMenuInternet", defaultBrowserAppKey)
}

func (r windowsDefaultBrowserRegistry) capabilitiesKeyPath() string {
	return filepath.Join(r.startMenuClientKeyPath(), "Capabilities")
}

func (r windowsDefaultBrowserRegistry) registeredAppsKeyPath() string {
	return filepath.Join(r.softwarePrefix, "RegisteredApplications")
}

func (r windowsDefaultBrowserRegistry) stateKeyPath() string {
	return filepath.Join(r.softwarePrefix, defaultBrowserAppKey, "DefaultBrowser")
}

func (r windowsDefaultBrowserRegistry) appKeyPath() string {
	return filepath.Join(r.softwarePrefix, defaultBrowserAppKey)
}

func (r windowsDefaultBrowserRegistry) userAssociationsBasePath() string {
	if strings.TrimSpace(r.urlAssociationsPrefix) != "" {
		return strings.TrimSpace(r.urlAssociationsPrefix)
	}
	return `Software\Microsoft\Windows\Shell\Associations\UrlAssociations`
}

func (r windowsDefaultBrowserRegistry) register(exePath string) (DefaultBrowserStatus, error) {
	trimmedExe := strings.TrimSpace(exePath)
	if trimmedExe == "" {
		return DefaultBrowserStatus{Supported: true}, fmt.Errorf("无法定位当前程序可执行文件")
	}
	cleanedExe := filepath.Clean(trimmedExe)
	if isTemporaryExecutablePath(cleanedExe) {
		return DefaultBrowserStatus{
			Supported:      true,
			ExecutablePath: cleanedExe,
			Reason:         "开发临时进程无法注册为系统默认浏览器，请使用已构建或安装的程序",
		}, fmt.Errorf("开发临时进程（%s）不能注册为默认浏览器，请使用构建后的 ant-chrome.exe", cleanedExe)
	}
	if info, err := os.Stat(cleanedExe); err != nil || info.IsDir() {
		return DefaultBrowserStatus{Supported: true, ExecutablePath: cleanedExe}, fmt.Errorf("程序文件不存在：%s", cleanedExe)
	}

	openCommand := fmt.Sprintf("\"%s\" --open-url \"%%1\"", cleanedExe)
	appCommand := fmt.Sprintf("\"%s\"", cleanedExe)
	iconValue := fmt.Sprintf("%s,0", cleanedExe)

	if err := writeRegistryDefaultAndString(r.classesKeyPath(), "Ant Browser URL", map[string]string{
		"URL Protocol": "",
	}); err != nil {
		return DefaultBrowserStatus{Supported: true, ExecutablePath: cleanedExe}, fmt.Errorf("写入 URL 协议注册表失败：%w", err)
	}
	if err := writeRegistryDefaultAndString(filepath.Join(r.classesKeyPath(), "DefaultIcon"), iconValue, nil); err != nil {
		return DefaultBrowserStatus{Supported: true, ExecutablePath: cleanedExe}, fmt.Errorf("写入默认图标失败：%w", err)
	}
	if err := writeRegistryDefaultAndString(filepath.Join(r.classesKeyPath(), "shell", "open", "command"), openCommand, nil); err != nil {
		return DefaultBrowserStatus{Supported: true, ExecutablePath: cleanedExe}, fmt.Errorf("写入 URL 打开命令失败：%w", err)
	}

	if err := writeRegistryDefaultAndString(r.startMenuClientKeyPath(), "Ant Browser", nil); err != nil {
		return DefaultBrowserStatus{Supported: true, ExecutablePath: cleanedExe}, fmt.Errorf("写入 StartMenuInternet 项失败：%w", err)
	}
	if err := writeRegistryDefaultAndString(filepath.Join(r.startMenuClientKeyPath(), "DefaultIcon"), iconValue, nil); err != nil {
		return DefaultBrowserStatus{Supported: true, ExecutablePath: cleanedExe}, fmt.Errorf("写入 StartMenuInternet 默认图标失败：%w", err)
	}
	if err := writeRegistryDefaultAndString(r.capabilitiesKeyPath(), "", map[string]string{
		"ApplicationName":        "Ant Browser",
		"ApplicationDescription": "多账号指纹浏览器与外部链接路由器",
		"ApplicationIcon":        iconValue,
	}); err != nil {
		return DefaultBrowserStatus{Supported: true, ExecutablePath: cleanedExe}, fmt.Errorf("写入 Capabilities 失败：%w", err)
	}
	if err := writeRegistryDefaultAndString(filepath.Join(r.capabilitiesKeyPath(), "URLAssociations"), "", map[string]string{
		"http":  defaultBrowserProgID,
		"https": defaultBrowserProgID,
	}); err != nil {
		return DefaultBrowserStatus{Supported: true, ExecutablePath: cleanedExe}, fmt.Errorf("写入 URLAssociations 失败：%w", err)
	}
	if err := writeRegistryDefaultAndString(filepath.Join(r.startMenuClientKeyPath(), "shell", "open", "command"), appCommand, nil); err != nil {
		return DefaultBrowserStatus{Supported: true, ExecutablePath: cleanedExe}, fmt.Errorf("写入浏览器启动命令失败：%w", err)
	}
	if err := writeRegistryDefaultAndString(r.registeredAppsKeyPath(), "", map[string]string{
		defaultBrowserAppKey: r.capabilitiesKeyPath(),
	}); err != nil {
		return DefaultBrowserStatus{Supported: true, ExecutablePath: cleanedExe}, fmt.Errorf("写入 RegisteredApplications 失败：%w", err)
	}

	notifyShellAssocChanged()
	return r.status(cleanedExe), nil
}

func (r windowsDefaultBrowserRegistry) unregister(exePath string) (DefaultBrowserStatus, error) {
	if err := deleteRegistryTreeIfExists(registry.CURRENT_USER, r.classesKeyPath()); err != nil {
		return r.status(exePath), fmt.Errorf("清理 ProgID 注册项失败：%w", err)
	}
	if err := deleteRegistryTreeIfExists(registry.CURRENT_USER, r.startMenuClientKeyPath()); err != nil {
		return r.status(exePath), fmt.Errorf("清理 StartMenuInternet 注册项失败：%w", err)
	}
	key, err := registry.OpenKey(registry.CURRENT_USER, r.registeredAppsKeyPath(), registry.SET_VALUE)
	if err == nil {
		delErr := key.DeleteValue(defaultBrowserAppKey)
		_ = key.Close()
		if delErr != nil && delErr != registry.ErrNotExist {
			return r.status(exePath), fmt.Errorf("清理 RegisteredApplications 值失败：%w", delErr)
		}
	} else if err != registry.ErrNotExist {
		return r.status(exePath), fmt.Errorf("打开 RegisteredApplications 失败：%w", err)
	}

	if err := deleteRegistryTreeIfExists(registry.CURRENT_USER, r.stateKeyPath()); err != nil {
		return r.status(exePath), fmt.Errorf("清理默认浏览器记忆状态失败：%w", err)
	}
	if err := deleteRegistryKeyIfEmpty(registry.CURRENT_USER, r.appKeyPath()); err != nil {
		return r.status(exePath), fmt.Errorf("清理空应用注册表目录失败：%w", err)
	}

	notifyShellAssocChanged()
	return r.status(exePath), nil
}

func (r windowsDefaultBrowserRegistry) status(exePath string) DefaultBrowserStatus {
	trimmedExe := strings.TrimSpace(exePath)
	cleanedExe := ""
	if trimmedExe != "" {
		cleanedExe = filepath.Clean(trimmedExe)
	}
	status := DefaultBrowserStatus{
		Supported:      true,
		ExecutablePath: cleanedExe,
	}

	cmdStr, cmdOK := readRegistryStringValue(registry.CURRENT_USER, filepath.Join(r.classesKeyPath(), "shell", "open", "command"), "")
	startMenuCmdStr, startMenuCmdOK := readRegistryStringValue(registry.CURRENT_USER, filepath.Join(r.startMenuClientKeyPath(), "shell", "open", "command"), "")
	httpAssoc, httpAssocOK := readRegistryStringValue(registry.CURRENT_USER, filepath.Join(r.capabilitiesKeyPath(), "URLAssociations"), "http")
	httpsAssoc, httpsAssocOK := readRegistryStringValue(registry.CURRENT_USER, filepath.Join(r.capabilitiesKeyPath(), "URLAssociations"), "https")
	capPath, capOK := readRegistryStringValue(registry.CURRENT_USER, r.registeredAppsKeyPath(), defaultBrowserAppKey)

	if cmdOK {
		status.RegisteredPath = extractExecutableFromShellCommand(cmdStr)
	}
	startMenuPath := ""
	if startMenuCmdOK {
		startMenuPath = extractExecutableFromShellCommand(startMenuCmdStr)
	}
	urlAssocOK := httpAssocOK && httpsAssocOK &&
		strings.EqualFold(strings.TrimSpace(httpAssoc), defaultBrowserProgID) &&
		strings.EqualFold(strings.TrimSpace(httpsAssoc), defaultBrowserProgID)
	expectedCapPath := r.capabilitiesKeyPath()
	status.Registered = cmdOK &&
		status.RegisteredPath != "" &&
		startMenuCmdOK &&
		startMenuPath != "" &&
		urlAssocOK &&
		capOK &&
		strings.EqualFold(strings.TrimSpace(capPath), expectedCapPath)

	if status.Registered && cleanedExe != "" {
		if !strings.EqualFold(filepath.Clean(status.RegisteredPath), cleanedExe) ||
			!strings.EqualFold(filepath.Clean(startMenuPath), cleanedExe) {
			status.NeedsRefresh = true
			status.Reason = "已注册的程序路径与当前运行路径不一致，建议更新注册路径"
		}
	}
	if cleanedExe != "" && isTemporaryExecutablePath(cleanedExe) && status.Reason == "" {
		status.Reason = "当前为临时开发进程，请在构建或安装后的正式程序中注册默认浏览器"
	}

	httpProgID, _ := readRegistryStringValue(registry.CURRENT_USER, filepath.Join(r.userAssociationsBasePath(), "http", "UserChoice"), "ProgId")
	httpsProgID, _ := readRegistryStringValue(registry.CURRENT_USER, filepath.Join(r.userAssociationsBasePath(), "https", "UserChoice"), "ProgId")
	status.IsDefaultHTTP = strings.EqualFold(strings.TrimSpace(httpProgID), defaultBrowserProgID)
	status.IsDefaultHTTPS = strings.EqualFold(strings.TrimSpace(httpsProgID), defaultBrowserProgID)
	if !status.Registered && (status.IsDefaultHTTP || status.IsDefaultHTTPS) && status.Reason == "" {
		status.Reason = "Windows 默认浏览器仍指向 AntBrowserURL，请在系统默认应用设置中切换回原浏览器或重新注册"
	}
	if remembered := r.loadRememberedDefaultBrowser(); strings.TrimSpace(remembered.AppName) != "" {
		status.PreviousBrowserName = strings.TrimSpace(remembered.AppName)
	} else if detected := detectCurrentNonAntDefaultBrowserWithPrefix(r.userAssociationsBasePath()); strings.TrimSpace(detected.AppName) != "" {
		status.PreviousBrowserName = strings.TrimSpace(detected.AppName)
	}
	return status
}

func (r windowsDefaultBrowserRegistry) saveRememberedDefaultBrowser(info rememberedDefaultBrowser) error {
	if strings.TrimSpace(info.ProgID) == "" && strings.TrimSpace(info.RegisteredApp) == "" {
		return nil
	}
	return writeRegistryDefaultAndString(r.stateKeyPath(), "", map[string]string{
		"PreviousProgId":          strings.TrimSpace(info.ProgID),
		"PreviousAppName":         strings.TrimSpace(info.AppName),
		"PreviousRegisteredApp":   strings.TrimSpace(info.RegisteredApp),
		"PreviousRegisteredScope": strings.TrimSpace(info.RegisteredScope),
	})
}

func (r windowsDefaultBrowserRegistry) loadRememberedDefaultBrowser() rememberedDefaultBrowser {
	stateKey := r.stateKeyPath()
	progID, _ := readRegistryStringValue(registry.CURRENT_USER, stateKey, "PreviousProgId")
	appName, _ := readRegistryStringValue(registry.CURRENT_USER, stateKey, "PreviousAppName")
	regApp, _ := readRegistryStringValue(registry.CURRENT_USER, stateKey, "PreviousRegisteredApp")
	scope, _ := readRegistryStringValue(registry.CURRENT_USER, stateKey, "PreviousRegisteredScope")
	return rememberedDefaultBrowser{
		ProgID:          strings.TrimSpace(progID),
		AppName:         strings.TrimSpace(appName),
		RegisteredApp:   strings.TrimSpace(regApp),
		RegisteredScope: strings.TrimSpace(scope),
	}
}

func detectCurrentNonAntDefaultBrowser() rememberedDefaultBrowser {
	return detectCurrentNonAntDefaultBrowserWithPrefix(`Software\Microsoft\Windows\Shell\Associations\UrlAssociations`)
}

func detectCurrentNonAntDefaultBrowserWithPrefix(urlAssociationsPrefix string) rememberedDefaultBrowser {
	httpsProgID, _ := readRegistryStringValue(registry.CURRENT_USER, filepath.Join(urlAssociationsPrefix, "https", "UserChoice"), "ProgId")
	httpProgID, _ := readRegistryStringValue(registry.CURRENT_USER, filepath.Join(urlAssociationsPrefix, "http", "UserChoice"), "ProgId")
	targetProgID := strings.TrimSpace(httpsProgID)
	if targetProgID == "" {
		targetProgID = strings.TrimSpace(httpProgID)
	}
	if targetProgID == "" || strings.EqualFold(targetProgID, defaultBrowserProgID) {
		return rememberedDefaultBrowser{}
	}

	scopes := []struct {
		root  registry.Key
		scope string
	}{
		{root: registry.LOCAL_MACHINE, scope: "machine"},
		{root: registry.CURRENT_USER, scope: "user"},
	}
	for _, entry := range scopes {
		key, err := registry.OpenKey(entry.root, `Software\RegisteredApplications`, registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		valueNames, readErr := key.ReadValueNames(-1)
		if readErr != nil {
			_ = key.Close()
			continue
		}
		for _, regAppName := range valueNames {
			if strings.EqualFold(strings.TrimSpace(regAppName), defaultBrowserAppKey) {
				continue
			}
			capPath, _, valErr := key.GetStringValue(regAppName)
			if valErr != nil || strings.TrimSpace(capPath) == "" {
				continue
			}
			assocPath := filepath.Join(strings.TrimSpace(capPath), "URLAssociations")
			assocHTTPS, _ := readRegistryStringValue(entry.root, assocPath, "https")
			assocHTTP, _ := readRegistryStringValue(entry.root, assocPath, "http")
			if !strings.EqualFold(strings.TrimSpace(assocHTTPS), targetProgID) && !strings.EqualFold(strings.TrimSpace(assocHTTP), targetProgID) {
				continue
			}
			appName, ok := readRegistryStringValue(entry.root, strings.TrimSpace(capPath), "ApplicationName")
			if !ok || strings.TrimSpace(appName) == "" {
				appName = regAppName
			}
			_ = key.Close()
			return rememberedDefaultBrowser{
				ProgID:          targetProgID,
				AppName:         strings.TrimSpace(appName),
				RegisteredApp:   strings.TrimSpace(regAppName),
				RegisteredScope: entry.scope,
			}
		}
		_ = key.Close()
	}

	return rememberedDefaultBrowser{
		ProgID:  targetProgID,
		AppName: targetProgID,
	}
}

func windowsCurrentBuildNumber() int {
	val, ok := readRegistryStringValue(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows NT\CurrentVersion`, "CurrentBuildNumber")
	if !ok {
		return 0
	}
	num, err := strconv.Atoi(strings.TrimSpace(val))
	if err != nil {
		return 0
	}
	return num
}

func buildDefaultAppsSettingsURI(buildNumber int, scope string, registeredApp string) string {
	trimmedApp := strings.TrimSpace(registeredApp)
	if buildNumber < win11MinBuildNumber || trimmedApp == "" {
		return defaultAppsSettingsBase
	}
	encoded := strings.ReplaceAll(url.QueryEscape(trimmedApp), "+", "%20")
	switch strings.ToLower(strings.TrimSpace(scope)) {
	case "user":
		return defaultAppsSettingsBase + "?registeredAppUser=" + encoded
	case "machine":
		return defaultAppsSettingsBase + "?registeredAppMachine=" + encoded
	default:
		return defaultAppsSettingsBase
	}
}

func writeRegistryDefaultAndString(keyPath string, defaultValue string, values map[string]string) error {
	key, _, err := registry.CreateKey(registry.CURRENT_USER, keyPath, registry.SET_VALUE|registry.QUERY_VALUE)
	if err != nil {
		return err
	}
	defer key.Close()

	if defaultValue != "" {
		if err := key.SetStringValue("", defaultValue); err != nil {
			return err
		}
	}
	for name, val := range values {
		if err := key.SetStringValue(name, val); err != nil {
			return err
		}
	}
	return nil
}

func readRegistryStringValue(root registry.Key, keyPath string, valueName string) (string, bool) {
	key, err := registry.OpenKey(root, keyPath, registry.QUERY_VALUE)
	if err != nil {
		return "", false
	}
	defer key.Close()

	val, _, err := key.GetStringValue(valueName)
	if err != nil {
		return "", false
	}
	return val, true
}

func deleteRegistryTreeIfExists(root registry.Key, keyPath string) error {
	key, err := registry.OpenKey(root, keyPath, registry.ENUMERATE_SUB_KEYS|registry.QUERY_VALUE)
	if err != nil {
		if err == registry.ErrNotExist {
			return nil
		}
		return err
	}
	subKeys, err := key.ReadSubKeyNames(-1)
	_ = key.Close()
	if err != nil && err != registry.ErrNotExist {
		return err
	}
	for _, sub := range subKeys {
		if err := deleteRegistryTreeIfExists(root, filepath.Join(keyPath, sub)); err != nil {
			return err
		}
	}
	if err := registry.DeleteKey(root, keyPath); err != nil && err != registry.ErrNotExist {
		return err
	}
	return nil
}

func deleteRegistryKeyIfEmpty(root registry.Key, keyPath string) error {
	key, err := registry.OpenKey(root, keyPath, registry.ENUMERATE_SUB_KEYS|registry.QUERY_VALUE)
	if err != nil {
		if err == registry.ErrNotExist {
			return nil
		}
		return err
	}
	subKeys, subErr := key.ReadSubKeyNames(-1)
	values, valErr := key.ReadValueNames(-1)
	_ = key.Close()
	if subErr != nil && subErr != registry.ErrNotExist {
		return subErr
	}
	if valErr != nil && valErr != registry.ErrNotExist {
		return valErr
	}
	if len(subKeys) > 0 || len(values) > 0 {
		return nil
	}
	if err := registry.DeleteKey(root, keyPath); err != nil && err != registry.ErrNotExist {
		return err
	}
	return nil
}

func notifyShellAssocChanged() {
	shell32 := syscall.NewLazyDLL("shell32.dll")
	proc := shell32.NewProc("SHChangeNotify")
	if err := proc.Find(); err != nil {
		return
	}
	_, _, _ = proc.Call(shcneAssocChanged, shcnfIDList, 0, 0)
}

func platformGetDefaultBrowserStatus() DefaultBrowserStatus {
	exePath, err := currentExecutablePath()
	if err != nil {
		return DefaultBrowserStatus{Supported: true, Reason: err.Error()}
	}
	return newDefaultBrowserRegistry().status(exePath)
}

func platformRegisterDefaultBrowser() (DefaultBrowserStatus, error) {
	exePath, err := currentExecutablePath()
	if err != nil {
		return DefaultBrowserStatus{Supported: true, Reason: err.Error()}, err
	}
	return newDefaultBrowserRegistry().register(exePath)
}

func platformUnregisterDefaultBrowser() (DefaultBrowserStatus, error) {
	exePath, err := currentExecutablePath()
	if err != nil {
		exePath = ""
	}
	return newDefaultBrowserRegistry().unregister(exePath)
}

func shellExecuteOpenURI(target string) error {
	verbPtr, err := windows.UTF16PtrFromString("open")
	if err != nil {
		return err
	}
	targetPtr, err := windows.UTF16PtrFromString(target)
	if err != nil {
		return err
	}
	return windows.ShellExecute(0, verbPtr, targetPtr, nil, nil, windows.SW_SHOWNORMAL)
}

func openWindowsDefaultAppsURI(uri string) error {
	log := logger.New("Browser")
	target := strings.TrimSpace(uri)
	if target == "" {
		target = defaultAppsSettingsBase
	}
	if err := shellExecuteOpenURI(target); err != nil {
		if target != defaultAppsSettingsBase {
			log.Warn("深链打开 Windows 默认应用页失败，自动回退默认应用主页",
				logger.F("uri", target),
				logger.F("error", err.Error()),
			)
			if fallbackErr := shellExecuteOpenURI(defaultAppsSettingsBase); fallbackErr != nil {
				return fmt.Errorf("打开 Windows 默认应用设置失败（回退亦失败）：%w", fallbackErr)
			}
			log.Info("已通过回退路径打开 Windows 默认应用设置", logger.F("uri", defaultAppsSettingsBase), logger.F("fallback", true))
			return nil
		}
		return fmt.Errorf("打开 Windows 默认应用设置失败：%w", err)
	}
	log.Info("已打开 Windows 默认应用设置", logger.F("uri", target), logger.F("fallback", false))
	return nil
}

func platformOpenSystemDefaultBrowserSettings() error {
	reg := newDefaultBrowserRegistry()
	exePath, _ := currentExecutablePath()
	st := reg.status(exePath)
	uri := defaultAppsSettingsBase
	if st.Registered {
		uri = buildDefaultAppsSettingsURI(windowsCurrentBuildNumber(), "user", defaultBrowserAppKey)
	}
	return openWindowsDefaultAppsURI(uri)
}

func platformEnableDefaultBrowser() (DefaultBrowserStatus, error) {
	exePath, err := currentExecutablePath()
	if err != nil {
		return DefaultBrowserStatus{Supported: true, Reason: err.Error()}, err
	}
	reg := newDefaultBrowserRegistry()
	if prev := detectCurrentNonAntDefaultBrowser(); prev.ProgID != "" {
		_ = reg.saveRememberedDefaultBrowser(prev)
	}
	status, regErr := reg.register(exePath)
	if regErr != nil {
		return status, regErr
	}
	uri := buildDefaultAppsSettingsURI(windowsCurrentBuildNumber(), "user", defaultBrowserAppKey)
	if openErr := openWindowsDefaultAppsURI(uri); openErr != nil {
		return status, openErr
	}
	return status, nil
}

func platformRestoreDefaultBrowser() (DefaultBrowserStatus, error) {
	exePath, err := currentExecutablePath()
	if err != nil {
		exePath = ""
	}
	return restoreDefaultBrowserWithRegistry(
		newDefaultBrowserRegistry(),
		exePath,
		windowsCurrentBuildNumber(),
		openWindowsDefaultAppsURI,
	)
}

func restoreDefaultBrowserWithRegistry(
	reg windowsDefaultBrowserRegistry,
	exePath string,
	buildNumber int,
	openSettings func(string) error,
) (DefaultBrowserStatus, error) {
	prev := reg.loadRememberedDefaultBrowser()
	status, unregErr := reg.unregister(exePath)
	if unregErr != nil {
		return status, unregErr
	}
	if prev.AppName != "" && strings.TrimSpace(status.PreviousBrowserName) == "" {
		status.PreviousBrowserName = strings.TrimSpace(prev.AppName)
	}
	if status.IsDefaultHTTP || status.IsDefaultHTTPS {
		if status.Reason == "" {
			status.Reason = "Windows 默认浏览器仍指向 AntBrowserURL，请在已打开的系统设置中切换回原浏览器"
		}
		uri := buildDefaultAppsSettingsURI(buildNumber, prev.RegisteredScope, prev.RegisteredApp)
		if openSettings != nil {
			if openErr := openSettings(uri); openErr != nil {
				return status, openErr
			}
		}
	}
	return status, nil
}

func platformListSystemBrowsers() []SystemBrowserOption {
	currentExe, _ := currentExecutablePath()
	roots := []registry.Key{registry.LOCAL_MACHINE, registry.CURRENT_USER}
	seenExec := make(map[string]struct{})
	options := make([]SystemBrowserOption, 0)

	for _, root := range roots {
		parent, err := registry.OpenKey(root, `Software\Clients\StartMenuInternet`, registry.ENUMERATE_SUB_KEYS|registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		names, readErr := parent.ReadSubKeyNames(-1)
		_ = parent.Close()
		if readErr != nil {
			continue
		}

		for _, keyName := range names {
			if strings.EqualFold(strings.TrimSpace(keyName), defaultBrowserAppKey) {
				continue
			}
			basePath := filepath.Join(`Software\Clients\StartMenuInternet`, keyName)
			cmdLine, ok := readRegistryStringValue(root, filepath.Join(basePath, `shell\open\command`), "")
			if !ok {
				continue
			}
			exe := extractExecutableFromShellCommand(cmdLine)
			if exe == "" {
				continue
			}
			if currentExe != "" && strings.EqualFold(filepath.Clean(exe), filepath.Clean(currentExe)) {
				continue
			}
			info, statErr := os.Stat(exe)
			if statErr != nil || info.IsDir() {
				continue
			}
			dedupeKey := strings.ToLower(filepath.Clean(exe))
			if _, exists := seenExec[dedupeKey]; exists {
				continue
			}
			seenExec[dedupeKey] = struct{}{}

			displayName, ok := readRegistryStringValue(root, filepath.Join(basePath, "Capabilities"), "ApplicationName")
			if !ok || strings.TrimSpace(displayName) == "" {
				displayName, ok = readRegistryStringValue(root, basePath, "")
			}
			if !ok || strings.TrimSpace(displayName) == "" {
				displayName = keyName
			}

			options = append(options, SystemBrowserOption{
				ID:      dedupeKey,
				Name:    strings.TrimSpace(displayName),
				Command: exe,
			})
		}
	}

	sort.Slice(options, func(i, j int) bool {
		return strings.ToLower(options[i].Name) < strings.ToLower(options[j].Name)
	})
	return options
}

func platformLaunchSystemBrowser(exePath string, targetURL string) error {
	trimmed := strings.TrimSpace(exePath)
	if trimmed == "" {
		return fmt.Errorf("系统浏览器路径为空")
	}
	cleaned := filepath.Clean(trimmed)
	cmd := exec.Command(cleaned, targetURL)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("启动系统浏览器失败：%w", err)
	}
	go func() {
		_ = cmd.Wait()
	}()
	return nil
}
