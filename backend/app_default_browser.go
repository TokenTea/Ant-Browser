package backend

import (
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/logger"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type ExternalURLRule = config.ExternalURLRule

const maxPendingExternalURLs = 20

// DefaultBrowserStatus 描述当前应用在操作系统中的默认浏览器注册状态。
type DefaultBrowserStatus struct {
	Supported           bool   `json:"supported"`
	Registered          bool   `json:"registered"`
	IsDefaultHTTP       bool   `json:"isDefaultHttp"`
	IsDefaultHTTPS      bool   `json:"isDefaultHttps"`
	ExecutablePath      string `json:"executablePath"`
	RegisteredPath      string `json:"registeredPath"`
	NeedsRefresh        bool   `json:"needsRefresh"`
	PreviousBrowserName string `json:"previousBrowserName"`
	Reason              string `json:"reason"`
}

// SystemBrowserOption 描述本机已注册的其他系统浏览器。
type SystemBrowserOption struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Command string `json:"command"`
}

func normalizeExternalHTTPURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.ContainsAny(trimmed, "\r\n\t\x00") {
		return "", fmt.Errorf("无效的外部链接")
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed == nil {
		return "", fmt.Errorf("解析外部链接失败")
	}
	scheme := strings.ToLower(strings.TrimSpace(parsed.Scheme))
	if scheme != "http" && scheme != "https" {
		return "", fmt.Errorf("仅支持 http 或 https 链接")
	}
	if strings.TrimSpace(parsed.Host) == "" {
		return "", fmt.Errorf("外部链接缺少主机名")
	}
	parsed.Scheme = scheme
	return parsed.String(), nil
}

// extractExecutableFromShellCommand 从注册表 shell\open\command 中提取可执行文件绝对路径。
func extractExecutableFromShellCommand(cmd string) string {
	trimmed := strings.TrimSpace(cmd)
	if trimmed == "" {
		return ""
	}
	if strings.HasPrefix(trimmed, "\"") {
		rest := trimmed[1:]
		if idx := strings.Index(rest, "\""); idx >= 0 {
			return filepath.Clean(strings.TrimSpace(rest[:idx]))
		}
		return ""
	}

	lower := strings.ToLower(trimmed)
	if exeIdx := strings.Index(lower, ".exe"); exeIdx >= 0 {
		end := exeIdx + 4
		if end == len(trimmed) || trimmed[end] == ' ' || trimmed[end] == '\t' {
			return filepath.Clean(strings.TrimSpace(trimmed[:end]))
		}
	}

	fields := strings.Fields(trimmed)
	if len(fields) == 0 {
		return ""
	}
	return filepath.Clean(strings.TrimSpace(fields[0]))
}

func currentExecutablePath() (string, error) {
	exePath, err := os.Executable()
	if err != nil {
		return "", fmt.Errorf("获取当前程序路径失败：%w", err)
	}
	if resolved, evalErr := filepath.EvalSymlinks(exePath); evalErr == nil && strings.TrimSpace(resolved) != "" {
		exePath = resolved
	}
	return filepath.Clean(exePath), nil
}

func isTemporaryExecutablePath(exePath string) bool {
	cleaned := strings.ToLower(filepath.Clean(strings.TrimSpace(exePath)))
	if cleaned == "" {
		return true
	}
	tempDir := strings.TrimSpace(os.TempDir())
	if tempDir != "" {
		if resolved, err := filepath.EvalSymlinks(tempDir); err == nil && strings.TrimSpace(resolved) != "" {
			tempDir = resolved
		}
		tempPrefix := strings.ToLower(filepath.Clean(tempDir))
		if cleaned == tempPrefix || strings.HasPrefix(cleaned, tempPrefix+string(filepath.Separator)) {
			return true
		}
	}
	return strings.Contains(filepath.ToSlash(cleaned), "/go-build")
}

// EnqueueExternalURL 缓存待由前端选择打开方式的外部链接，并触发前端通知事件。
func (a *App) EnqueueExternalURL(rawURL string) bool {
	if a == nil {
		return false
	}
	normalized, err := normalizeExternalHTTPURL(rawURL)
	if err != nil {
		return false
	}

	a.externalURLMu.Lock()
	if len(a.pendingExternalURLs) >= maxPendingExternalURLs {
		a.pendingExternalURLs = append([]string{}, a.pendingExternalURLs[1:]...)
	}
	a.pendingExternalURLs = append(a.pendingExternalURLs, normalized)
	a.externalURLMu.Unlock()

	a.emitRuntimeEvent("app:external-url", map[string]string{
		"url": normalized,
	})
	return true
}

// ConsumePendingExternalURLs 原子取出并清空待处理外部链接列表。
func (a *App) ConsumePendingExternalURLs() []string {
	if a == nil {
		return []string{}
	}
	a.externalURLMu.Lock()
	defer a.externalURLMu.Unlock()
	if len(a.pendingExternalURLs) == 0 {
		return []string{}
	}
	items := make([]string, len(a.pendingExternalURLs))
	copy(items, a.pendingExternalURLs)
	a.pendingExternalURLs = nil
	return items
}

// GetDefaultBrowserStatus 查询当前系统默认浏览器注册状态。
func (a *App) GetDefaultBrowserStatus() DefaultBrowserStatus {
	return platformGetDefaultBrowserStatus()
}

// RegisterDefaultBrowser 在当前用户范围注册为系统可选默认浏览器。
func (a *App) RegisterDefaultBrowser() (DefaultBrowserStatus, error) {
	status, err := platformRegisterDefaultBrowser()
	if err != nil {
		logger.New("Browser").Warn("注册默认浏览器失败", logger.F("error", err.Error()))
		return status, err
	}
	logger.New("Browser").Info("已注册系统可选默认浏览器", logger.F("executable_path", status.ExecutablePath))
	return status, nil
}

// UnregisterDefaultBrowser 取消默认浏览器注册信息。
func (a *App) UnregisterDefaultBrowser() (DefaultBrowserStatus, error) {
	status, err := platformUnregisterDefaultBrowser()
	if err != nil {
		logger.New("Browser").Warn("取消注册默认浏览器失败", logger.F("error", err.Error()))
		return status, err
	}
	logger.New("Browser").Info("已取消系统默认浏览器注册")
	return status, nil
}

// EnableDefaultBrowser 自动注册可选浏览器并打开系统默认应用设置页面（Win11 直达专属页）。
func (a *App) EnableDefaultBrowser() (DefaultBrowserStatus, error) {
	status, err := platformEnableDefaultBrowser()
	if err != nil {
		logger.New("Browser").Warn("一键启用默认浏览器失败", logger.F("error", err.Error()))
		return status, err
	}
	logger.New("Browser").Info("已发起一键设为默认浏览器", logger.F("executable_path", status.ExecutablePath))
	return status, nil
}

// RestoreDefaultBrowser 取消注册并按需跳转至切换前默认的系统浏览器设置页。
func (a *App) RestoreDefaultBrowser() (DefaultBrowserStatus, error) {
	status, err := platformRestoreDefaultBrowser()
	if err != nil {
		logger.New("Browser").Warn("一键还原默认浏览器失败", logger.F("error", err.Error()))
		return status, err
	}
	logger.New("Browser").Info("已执行默认浏览器还原", logger.F("previous_browser", status.PreviousBrowserName))
	return status, nil
}

// OpenSystemDefaultBrowserSettings 打开操作系统默认应用设置页面。
func (a *App) OpenSystemDefaultBrowserSettings() error {
	return platformOpenSystemDefaultBrowserSettings()
}

// ListSystemBrowsers 列出本机已注册的其他系统浏览器。
func (a *App) ListSystemBrowsers() []SystemBrowserOption {
	return platformListSystemBrowsers()
}

// OpenExternalURLInProfile 将外部链接以零 CDP 原生方式投递到指定指纹实例。
func (a *App) OpenExternalURLInProfile(profileId string, rawURL string) error {
	if a == nil || a.browserMgr == nil {
		return fmt.Errorf("浏览器管理器未就绪")
	}
	normalizedURL, err := normalizeExternalHTTPURL(rawURL)
	if err != nil {
		return err
	}
	trimmedID := strings.TrimSpace(profileId)
	if trimmedID == "" {
		return fmt.Errorf("未指定目标浏览器实例")
	}

	log := logger.New("Browser")
	unlockProfile := a.lockProfileOp(trimmedID)
	a.browserMgr.Mutex.Lock()
	profile, exists := a.browserMgr.Profiles[trimmedID]
	if !exists {
		a.browserMgr.Mutex.Unlock()
		unlockProfile()
		return fmt.Errorf("未找到目标浏览器实例（ID=%s）", trimmedID)
	}
	if profile.Running {
		trackedCmd := a.browserMgr.BrowserProcesses[trimmedID]
		if isBrowserProfileLive(profile, trackedCmd) {
			snapshot := copyBrowserProfileSnapshot(profile)
			a.browserMgr.Mutex.Unlock()

			// 强制走原生 --user-data-dir + URL 并携带保护性参数（严禁使用 CDP）。
			openErr := a.openBrowserWindowForRunningProfile(snapshot, nil, []string{normalizedURL})
			if openErr == nil {
				unlockProfile()
				log.Info("外部链接已通过原生进程通道投递到运行中实例",
					logger.F("profile_id", trimmedID),
					logger.F("profile_name", snapshot.ProfileName),
					logger.F("url", normalizedURL),
				)
				return nil
			}
			if !errors.Is(openErr, errProfileNotRunningForHandoff) {
				unlockProfile()
				log.Error("外部链接投递到运行中实例失败",
					logger.F("profile_id", trimmedID),
					logger.F("url", normalizedURL),
					logger.F("error", openErr.Error()),
				)
				return openErr
			}
			a.emitRuntimeEvent("browser:instance:stopped", trimmedID)
		} else {
			a.markProfileStoppedLocked(trimmedID, profile)
			a.browserMgr.Mutex.Unlock()
			a.emitRuntimeEvent("browser:instance:stopped", trimmedID)
		}
	} else {
		a.browserMgr.Mutex.Unlock()
	}
	unlockProfile()

	if _, startErr := a.BrowserInstanceStartWithParams(trimmedID, nil, []string{normalizedURL}, true); startErr != nil {
		log.Error("冷启动实例打开外部链接失败",
			logger.F("profile_id", trimmedID),
			logger.F("url", normalizedURL),
			logger.F("error", startErr.Error()),
		)
		return startErr
	}
	log.Info("已冷启动实例打开外部链接",
		logger.F("profile_id", trimmedID),
		logger.F("url", normalizedURL),
	)
	return nil
}

// OpenExternalURLInSystemBrowser 将外部链接交由本机其他系统浏览器打开。
func (a *App) OpenExternalURLInSystemBrowser(browserId string, rawURL string) error {
	normalizedURL, err := normalizeExternalHTTPURL(rawURL)
	if err != nil {
		return err
	}
	targetID := strings.TrimSpace(browserId)
	if targetID == "" {
		return fmt.Errorf("未指定系统浏览器")
	}
	for _, option := range a.ListSystemBrowsers() {
		if option.ID == targetID {
			return platformLaunchSystemBrowser(option.Command, normalizedURL)
		}
	}
	return fmt.Errorf("未找到指定的系统浏览器（%s）", targetID)
}

// ExternalURLRuleList 返回按域名记忆的外部 URL 打开规则列表。
func (a *App) ExternalURLRuleList() ([]ExternalURLRule, error) {
	if a == nil || a.config == nil {
		return nil, fmt.Errorf("应用配置未初始化")
	}
	unlock := config.LockConfigWrite()
	defer unlock()
	rules := append([]ExternalURLRule{}, a.config.Browser.ExternalURLRules...)
	sortExternalURLRules(rules)
	return rules, nil
}

// ExternalURLRuleSave 新增或更新按域名记忆的外部 URL 打开规则。
func (a *App) ExternalURLRuleSave(rule ExternalURLRule) ([]ExternalURLRule, error) {
	if a == nil || a.config == nil {
		return nil, fmt.Errorf("应用配置未初始化")
	}
	domain := config.NormalizeExternalURLDomain(rule.Domain)
	if domain == "" {
		return nil, fmt.Errorf("域名不能为空")
	}
	targetType := strings.ToLower(strings.TrimSpace(rule.TargetType))
	if targetType != "profile" && targetType != "system" {
		return nil, fmt.Errorf("打开方式类型无效：%s", rule.TargetType)
	}
	targetID := strings.TrimSpace(rule.TargetID)
	if targetID == "" {
		return nil, fmt.Errorf("目标实例或浏览器 ID 不能为空")
	}

	nextRule := ExternalURLRule{
		Domain:     domain,
		TargetType: targetType,
		TargetID:   targetID,
		UpdatedAt:  time.Now().UTC().Format(time.RFC3339),
	}

	unlock := config.LockConfigWrite()
	defer unlock()

	prev := append([]ExternalURLRule{}, a.config.Browser.ExternalURLRules...)
	updated := make([]ExternalURLRule, 0, len(prev)+1)
	replaced := false
	for _, item := range prev {
		itemDomain := config.NormalizeExternalURLDomain(item.Domain)
		if itemDomain == "" {
			continue
		}
		if itemDomain == domain {
			if !replaced {
				updated = append(updated, nextRule)
				replaced = true
			}
			continue
		}
		item.Domain = itemDomain
		updated = append(updated, item)
	}
	if !replaced {
		updated = append(updated, nextRule)
	}
	sortExternalURLRules(updated)

	a.config.Browser.ExternalURLRules = updated
	if err := a.config.SaveLocked(a.resolveAppPath("config.yaml")); err != nil {
		a.config.Browser.ExternalURLRules = prev
		return nil, err
	}
	return append([]ExternalURLRule{}, updated...), nil
}

// ExternalURLRuleDelete 删除指定域名的外部 URL 记忆规则。
func (a *App) ExternalURLRuleDelete(domain string) ([]ExternalURLRule, error) {
	if a == nil || a.config == nil {
		return nil, fmt.Errorf("应用配置未初始化")
	}
	normalizedDomain := config.NormalizeExternalURLDomain(domain)
	if normalizedDomain == "" {
		return nil, fmt.Errorf("域名不能为空")
	}

	unlock := config.LockConfigWrite()
	defer unlock()

	prev := append([]ExternalURLRule{}, a.config.Browser.ExternalURLRules...)
	updated := make([]ExternalURLRule, 0, len(prev))
	for _, item := range prev {
		itemDomain := config.NormalizeExternalURLDomain(item.Domain)
		if itemDomain == "" || itemDomain == normalizedDomain {
			continue
		}
		item.Domain = itemDomain
		updated = append(updated, item)
	}
	sortExternalURLRules(updated)

	a.config.Browser.ExternalURLRules = updated
	if err := a.config.SaveLocked(a.resolveAppPath("config.yaml")); err != nil {
		a.config.Browser.ExternalURLRules = prev
		return nil, err
	}
	return append([]ExternalURLRule{}, updated...), nil
}

func sortExternalURLRules(rules []ExternalURLRule) {
	sort.Slice(rules, func(i, j int) bool {
		return rules[i].Domain < rules[j].Domain
	})
}
