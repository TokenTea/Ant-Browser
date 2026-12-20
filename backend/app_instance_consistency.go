package backend

import (
	"ant-chrome/backend/internal/browser"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"
)

// evaluateBrowserStartConsistency checks non-direct profiles for proxy/timezone/language mismatches
// and concurrent multi-profile shared-proxy/shared-exit-IP association risks.
func (a *App) evaluateBrowserStartConsistency(
	profile *BrowserProfile,
	launchArgs []string,
	effectiveProxy string,
	resolvedProxyID string,
	resolvedProxyConfig string,
	proxies []BrowserProxy,
) string {
	return a.evaluateBrowserStartConsistencyForEngine(profile, launchArgs, effectiveProxy, resolvedProxyID, resolvedProxyConfig, proxies, browser.CoreEngineFingerprintChromium)
}

func (a *App) evaluateBrowserStartConsistencyForEngine(
	profile *BrowserProfile,
	launchArgs []string,
	effectiveProxy string,
	resolvedProxyID string,
	resolvedProxyConfig string,
	proxies []BrowserProxy,
	engineType string,
) string {
	if profile == nil || isDirectProxyTarget(effectiveProxy, resolvedProxyID, resolvedProxyConfig) {
		return ""
	}

	normalizedEngine := browser.NormalizeCoreEngineType(engineType)
	warnings := make([]string, 0, 4)
	timezone := strings.TrimSpace(browserLastArgValue(launchArgs, browserTimezoneArg, browserAliasmodeTimezoneArg))
	lang := strings.TrimSpace(browserLastArgValue(launchArgs, browserLangArg, browserAliasmodeLocaleArg))
	if lang == "" {
		if acceptLang := strings.TrimSpace(browserArgValue(launchArgs, browserAcceptLangArg)); acceptLang != "" {
			lang = browserLangFromAcceptLanguage(acceptLang)
		}
	}

	if normalizedEngine == browser.CoreEngineVanillaChromium {
		warnings = append(warnings, "当前使用原生零参数内核（vanilla-chromium），不支持命令行锁定浏览器时区，将继承宿主机系统时区")
	} else if timezone == "" || strings.EqualFold(timezone, "system") || strings.EqualFold(timezone, "local") {
		warnings = append(warnings, "未锁定目标 --timezone，可能透出宿主机系统时区")
	}
	if lang == "" {
		warnings = append(warnings, "未显式设置 --lang，可能透出宿主机系统语言")
	}

	matchedProxy, hasProxy := matchBrowserProxyRecord(proxies, resolvedProxyID, resolvedProxyConfig)
	if !hasProxy {
		matchedProxy, hasProxy = matchBrowserProxyRecord(proxies, profile.ProxyId, profile.ProxyConfig)
	}
	currentProxyID := strings.TrimSpace(resolvedProxyID)
	if currentProxyID == "" && hasProxy {
		currentProxyID = strings.TrimSpace(matchedProxy.ProxyId)
	}
	currentProxyConfig := strings.TrimSpace(resolvedProxyConfig)
	if hasProxy && strings.TrimSpace(matchedProxy.ProxyConfig) != "" {
		currentProxyConfig = strings.TrimSpace(matchedProxy.ProxyConfig)
	}

	var currentHealth ProxyIPHealthResult
	var currentExitIP string
	now := time.Now()
	if hasProxy {
		if health, ok := parseProxyHealthRecord(matchedProxy); ok {
			currentHealth = health
			if isProxyIPHealthFresh(health, now, defaultProxyLocationCacheTTL) {
				currentExitIP = strings.TrimSpace(health.IP)
				loc := buildProxyLocationResolveResult(matchedProxy.ProxyId, currentHealth, "cache", "")
				countryCode := resolveProxyLocationCountryCode(currentHealth)
				countryLabel := formatProxyCountryLabel(countryCode, currentHealth.Country)

				if normalizedEngine != browser.CoreEngineVanillaChromium && timezone != "" && !strings.EqualFold(timezone, "system") && !strings.EqualFold(timezone, "local") {
					if !isTimezoneCompatibleWithCountry(countryCode, timezone) {
						warnings = append(warnings, fmt.Sprintf("代理出口国家（%s，建议 %s）与当前时区（%s）不匹配", countryLabel, fallbackValue(loc.Timezone, "-"), timezone))
					} else if loc.TimezoneSource == "ip" && loc.Timezone != "" && !strings.EqualFold(loc.Timezone, timezone) {
						warnings = append(warnings, fmt.Sprintf("代理出口精度时区（%s）与当前时区（%s）不同，同国不同区建议对齐", loc.Timezone, timezone))
					}
				}

				if lang != "" && !isLangCompatibleWithCountry(countryCode, lang) {
					warnings = append(warnings, fmt.Sprintf("代理出口国家（%s，建议 %s）与当前语言（%s）不匹配", countryLabel, fallbackValue(loc.Lang, "-"), lang))
				}
			}
		}
	}

	if overlapWarning := a.detectConcurrentSharedProxyWarning(profile.ProfileId, currentProxyID, currentProxyConfig, currentExitIP, proxies); overlapWarning != "" {
		warnings = append(warnings, overlapWarning)
	}

	return strings.Join(warnings, "；")
}

func isDirectProxyTarget(effectiveProxy string, proxyID string, proxyConfig string) bool {
	if strings.EqualFold(strings.TrimSpace(effectiveProxy), "direct://") {
		return true
	}
	if strings.EqualFold(strings.TrimSpace(proxyID), temporaryDirectProxyID) {
		return true
	}
	return strings.EqualFold(strings.TrimSpace(proxyConfig), "direct://")
}

func matchBrowserProxyRecord(proxies []BrowserProxy, proxyID string, proxyConfig string) (BrowserProxy, bool) {
	proxyID = strings.TrimSpace(proxyID)
	if proxyID != "" {
		for _, item := range proxies {
			if strings.EqualFold(strings.TrimSpace(item.ProxyId), proxyID) {
				return item, true
			}
		}
	}
	normalizedCfg := strings.TrimSpace(proxyConfig)
	if normalizedCfg != "" && !strings.EqualFold(normalizedCfg, "direct://") {
		for _, item := range proxies {
			if strings.EqualFold(strings.TrimSpace(item.ProxyConfig), normalizedCfg) {
				return item, true
			}
		}
	}
	return BrowserProxy{}, false
}

func parseProxyHealthRecord(item BrowserProxy) (ProxyIPHealthResult, bool) {
	raw := strings.TrimSpace(item.LastIPHealthJSON)
	if raw == "" {
		return ProxyIPHealthResult{}, false
	}
	var health ProxyIPHealthResult
	if err := json.Unmarshal([]byte(raw), &health); err != nil || !health.Ok {
		return ProxyIPHealthResult{}, false
	}
	return health, true
}

func formatProxyCountryLabel(countryCode string, countryName string) string {
	code := strings.TrimSpace(countryCode)
	name := strings.TrimSpace(countryName)
	if code != "" && name != "" && !strings.EqualFold(code, name) {
		return fmt.Sprintf("%s / %s", code, name)
	}
	if code != "" {
		return code
	}
	if name != "" {
		return name
	}
	return "未知地区"
}

func fallbackValue(value string, def string) string {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return def
	}
	return trimmed
}

func (a *App) detectConcurrentSharedProxyWarning(
	selfProfileID string,
	currentProxyID string,
	currentProxyConfig string,
	currentExitIP string,
	proxies []BrowserProxy,
) string {
	if a == nil || a.browserMgr == nil {
		return ""
	}
	normalizedCurrentID := strings.ToLower(strings.TrimSpace(currentProxyID))
	normalizedCurrentCfg := strings.TrimSpace(currentProxyConfig)
	if strings.EqualFold(normalizedCurrentCfg, "direct://") {
		normalizedCurrentCfg = ""
	}
	currentExitIP = strings.TrimSpace(currentExitIP)

	if normalizedCurrentID == "" && normalizedCurrentCfg == "" && currentExitIP == "" {
		return ""
	}

	now := time.Now()
	proxyByID := make(map[string]BrowserProxy, len(proxies))
	exitIPByID := make(map[string]string, len(proxies))
	exitIPByCfg := make(map[string]string, len(proxies))
	for _, item := range proxies {
		idKey := strings.ToLower(strings.TrimSpace(item.ProxyId))
		if idKey != "" {
			proxyByID[idKey] = item
		}
		if health, ok := parseProxyHealthRecord(item); ok && strings.TrimSpace(health.IP) != "" && isProxyIPHealthFresh(health, now, defaultProxyLocationCacheTTL) {
			ip := strings.TrimSpace(health.IP)
			if idKey != "" {
				exitIPByID[idKey] = ip
			}
			if cfg := strings.TrimSpace(item.ProxyConfig); cfg != "" && !strings.EqualFold(cfg, "direct://") {
				exitIPByCfg[strings.ToLower(cfg)] = ip
			}
		}
	}

	type runningPeer struct {
		id             string
		name           string
		proxyID        string
		proxyCfg       string
		effectiveProxy string
	}

	a.browserMgr.Mutex.Lock()
	peers := make([]runningPeer, 0, len(a.browserMgr.Profiles))
	for id, other := range a.browserMgr.Profiles {
		if other == nil || id == selfProfileID || !other.Running {
			continue
		}
		if !isBrowserProfileLive(other, a.browserMgr.BrowserProcesses[id]) {
			continue
		}
		peers = append(peers, runningPeer{
			id:             id,
			name:           fallbackValue(other.ProfileName, id),
			proxyID:        strings.TrimSpace(other.ProxyId),
			proxyCfg:       strings.TrimSpace(other.ProxyConfig),
			effectiveProxy: browserLaunchProxyFromArgs(other.LastLaunchArgs),
		})
	}
	a.browserMgr.Mutex.Unlock()

	if len(peers) == 0 {
		return ""
	}

	sameNodeNames := make([]string, 0)
	sameExitIPNames := make([]string, 0)
	for _, peer := range peers {
		bridgeProxyID := strings.TrimSpace(a.bridgeProxyIDForProfile(peer.id))
		peerProxyID := bridgeProxyID
		peerCfg := ""
		if peerProxyID != "" {
			if item, ok := proxyByID[strings.ToLower(peerProxyID)]; ok && strings.TrimSpace(item.ProxyConfig) != "" {
				peerCfg = strings.TrimSpace(item.ProxyConfig)
			}
		} else {
			// 未持有活跃桥接槽位时（例如 ForceDirectProxy=true 直连或未经过桥接），仅当同行也通过真实非直连参数运行时才检查；
			// 若同行上次启动为直连或无法确认其未在直连模式下运行，则跳过避免误报。
			if strings.EqualFold(strings.TrimSpace(peer.effectiveProxy), "direct://") {
				continue
			}
			peerProxyID = peer.proxyID
			peerCfg = peer.proxyCfg
			if peerProxyID != "" {
				if item, ok := proxyByID[strings.ToLower(peerProxyID)]; ok && strings.TrimSpace(item.ProxyConfig) != "" {
					peerCfg = strings.TrimSpace(item.ProxyConfig)
				}
			}
		}
		if isDirectProxyTarget("", peerProxyID, peerCfg) {
			continue
		}

		sameNode := (normalizedCurrentID != "" && strings.EqualFold(peerProxyID, normalizedCurrentID)) ||
			(normalizedCurrentCfg != "" && strings.EqualFold(peerCfg, normalizedCurrentCfg))
		if sameNode {
			sameNodeNames = append(sameNodeNames, peer.name)
			continue
		}

		if currentExitIP != "" {
			peerExitIP := exitIPByID[strings.ToLower(peerProxyID)]
			if peerExitIP == "" && peerCfg != "" {
				peerExitIP = exitIPByCfg[strings.ToLower(peerCfg)]
			}
			if peerExitIP != "" && strings.EqualFold(peerExitIP, currentExitIP) {
				sameExitIPNames = append(sameExitIPNames, peer.name)
			}
		}
	}

	parts := make([]string, 0, 2)
	if len(sameNodeNames) > 0 {
		sort.Strings(sameNodeNames)
		parts = append(parts, fmt.Sprintf("防关联提醒：与运行中实例（%s）共用同一代理节点", summarizePeerNames(sameNodeNames)))
	}
	if len(sameExitIPNames) > 0 {
		sort.Strings(sameExitIPNames)
		parts = append(parts, fmt.Sprintf("防关联提醒：与运行中实例（%s）共享同一出口 IP %s", summarizePeerNames(sameExitIPNames), currentExitIP))
	}
	return strings.Join(parts, "；")
}

func summarizePeerNames(names []string) string {
	if len(names) <= 3 {
		return strings.Join(names, "、")
	}
	return fmt.Sprintf("%s 等 %d 个实例", strings.Join(names[:3], "、"), len(names))
}

func browserLaunchProxyFromArgs(args []string) string {
	if hasLaunchArgFlag(args, "--no-proxy-server") {
		return "direct://"
	}
	return browserArgValue(args, "--proxy-server")
}

// ProfileConsistencyReport 描述单个实例防关联一致性预检结果。
type ProfileConsistencyReport struct {
	ProfileID string   `json:"profileId"`
	Level     string   `json:"level"` // "ok" | "warn" | "error"
	Issues    []string `json:"issues"`
	Summary   string   `json:"summary"`
}

// BrowserProfileBatchCheckConsistency 批量执行实例防关联一致性预检（时区/语言/内核/同代理或同出口IP重叠）。
func (a *App) BrowserProfileBatchCheckConsistency(profileIds []string) ([]ProfileConsistencyReport, error) {
	if a == nil || a.browserMgr == nil {
		return nil, fmt.Errorf("浏览器管理器未就绪")
	}

	allProfiles := a.browserMgr.List()
	profileByID := make(map[string]BrowserProfile, len(allProfiles))
	for _, item := range allProfiles {
		profileByID[item.ProfileId] = item
	}

	targetIDs := make([]string, 0, len(allProfiles))
	if len(profileIds) == 0 {
		for _, item := range allProfiles {
			targetIDs = append(targetIDs, item.ProfileId)
		}
	} else {
		seen := make(map[string]struct{}, len(profileIds))
		for _, rawID := range profileIds {
			id := strings.TrimSpace(rawID)
			if id == "" {
				continue
			}
			if _, exists := seen[id]; exists {
				continue
			}
			seen[id] = struct{}{}
			targetIDs = append(targetIDs, id)
		}
	}

	proxies := a.getLatestProxies()
	now := time.Now()
	proxyByID := make(map[string]BrowserProxy, len(proxies))
	exitIPByID := make(map[string]string, len(proxies))
	exitIPByCfg := make(map[string]string, len(proxies))
	for _, item := range proxies {
		idKey := strings.ToLower(strings.TrimSpace(item.ProxyId))
		if idKey != "" {
			proxyByID[idKey] = item
		}
		if health, ok := parseProxyHealthRecord(item); ok && strings.TrimSpace(health.IP) != "" && isProxyIPHealthFresh(health, now, defaultProxyLocationCacheTTL) {
			ip := strings.TrimSpace(health.IP)
			if idKey != "" {
				exitIPByID[idKey] = ip
			}
			if cfg := strings.TrimSpace(item.ProxyConfig); cfg != "" && !strings.EqualFold(cfg, "direct://") {
				exitIPByCfg[strings.ToLower(cfg)] = ip
			}
		}
	}

	reports := make([]ProfileConsistencyReport, 0, len(targetIDs))
	for _, id := range targetIDs {
		profile, exists := profileByID[id]
		if !exists {
			reports = append(reports, ProfileConsistencyReport{
				ProfileID: id,
				Level:     "error",
				Issues:    []string{"实例不存在或已被移入回收站"},
				Summary:   "1 项风险",
			})
			continue
		}

		profileCopy := profile
		expectedArgs := a.fingerprintCheckExpectedArgsFromProfile(&profileCopy)
		engineType := a.resolveProfileEngineType(&profileCopy)

		resolvedProxyID := strings.TrimSpace(profileCopy.ProxyId)
		resolvedProxyConfig := strings.TrimSpace(profileCopy.ProxyConfig)
		effectiveProxy := resolvedProxyConfig
		if browser.NormalizeProxyMode(profileCopy.ProxyMode) == browser.ProxyModeDynamic {
			resolvedProxyID = ""
			resolvedProxyConfig = ""
			effectiveProxy = ""
		} else if matched, ok := matchBrowserProxyRecord(proxies, resolvedProxyID, resolvedProxyConfig); ok {
			if strings.TrimSpace(matched.ProxyId) != "" {
				resolvedProxyID = strings.TrimSpace(matched.ProxyId)
			}
			if strings.TrimSpace(matched.ProxyConfig) != "" {
				resolvedProxyConfig = strings.TrimSpace(matched.ProxyConfig)
				effectiveProxy = resolvedProxyConfig
			}
		}

		issues := make([]string, 0)
		hasError := false
		if bindErr := strings.TrimSpace(profileCopy.ProxyBindError); bindErr != "" {
			issues = append(issues, bindErr)
			hasError = true
		}

		warningText := a.evaluateBrowserStartConsistencyForEngine(
			&profileCopy,
			expectedArgs,
			effectiveProxy,
			resolvedProxyID,
			resolvedProxyConfig,
			proxies,
			engineType,
		)
		if warningText != "" {
			for _, part := range strings.Split(warningText, "；") {
				trimmed := strings.TrimSpace(part)
				if trimmed != "" {
					issues = append(issues, trimmed)
				}
			}
		}

		if browser.NormalizeProxyMode(profileCopy.ProxyMode) != browser.ProxyModeDynamic &&
			!isDirectProxyTarget(effectiveProxy, resolvedProxyID, resolvedProxyConfig) {
			staticWarnings := detectStaticBoundProxyOverlap(&profileCopy, resolvedProxyID, resolvedProxyConfig, allProfiles, proxyByID, exitIPByID, exitIPByCfg, warningText)
			issues = append(issues, staticWarnings...)
		}

		level := "ok"
		summary := "通过"
		if len(issues) > 0 {
			if hasError {
				level = "error"
			} else {
				level = "warn"
			}
			summary = fmt.Sprintf("%d 项风险", len(issues))
		}
		reports = append(reports, ProfileConsistencyReport{
			ProfileID: id,
			Level:     level,
			Issues:    issues,
			Summary:   summary,
		})
	}
	return reports, nil
}

func detectStaticBoundProxyOverlap(
	self *BrowserProfile,
	currentProxyID string,
	currentProxyConfig string,
	allProfiles []BrowserProfile,
	proxyByID map[string]BrowserProxy,
	exitIPByID map[string]string,
	exitIPByCfg map[string]string,
	alreadyReported string,
) []string {
	if self == nil {
		return nil
	}
	normID := strings.ToLower(strings.TrimSpace(currentProxyID))
	normCfg := strings.ToLower(strings.TrimSpace(currentProxyConfig))
	if normCfg == "direct://" {
		normCfg = ""
	}
	currentExitIP := ""
	if normID != "" {
		currentExitIP = exitIPByID[normID]
	}
	if currentExitIP == "" && normCfg != "" {
		currentExitIP = exitIPByCfg[normCfg]
	}
	if normID == "" && normCfg == "" && currentExitIP == "" {
		return nil
	}

	sameNodePeers := make([]string, 0)
	sameExitIPPeers := make([]string, 0)
	for _, peer := range allProfiles {
		if peer.ProfileId == self.ProfileId || browser.NormalizeProxyMode(peer.ProxyMode) == browser.ProxyModeDynamic {
			continue
		}
		peerID := strings.ToLower(strings.TrimSpace(peer.ProxyId))
		peerCfg := strings.ToLower(strings.TrimSpace(peer.ProxyConfig))
		if peerID != "" {
			if item, ok := proxyByID[peerID]; ok && strings.TrimSpace(item.ProxyConfig) != "" {
				peerCfg = strings.ToLower(strings.TrimSpace(item.ProxyConfig))
			}
		}
		if isDirectProxyTarget("", peerID, peerCfg) {
			continue
		}
		peerName := fallbackValue(peer.ProfileName, peer.ProfileId)
		sameNode := (normID != "" && peerID == normID) || (normCfg != "" && peerCfg == normCfg)
		if sameNode {
			if !strings.Contains(alreadyReported, peerName) {
				sameNodePeers = append(sameNodePeers, peerName)
			}
			continue
		}
		if currentExitIP != "" {
			peerExitIP := exitIPByID[peerID]
			if peerExitIP == "" && peerCfg != "" {
				peerExitIP = exitIPByCfg[peerCfg]
			}
			if peerExitIP != "" && strings.EqualFold(peerExitIP, currentExitIP) && !strings.Contains(alreadyReported, peerName) {
				sameExitIPPeers = append(sameExitIPPeers, peerName)
			}
		}
	}

	var out []string
	if len(sameNodePeers) > 0 {
		sort.Strings(sameNodePeers)
		out = append(out, fmt.Sprintf("防关联提醒：与已配置实例（%s）绑定同一代理节点", summarizePeerNames(sameNodePeers)))
	}
	if len(sameExitIPPeers) > 0 {
		sort.Strings(sameExitIPPeers)
		out = append(out, fmt.Sprintf("防关联提醒：与已配置实例（%s）共享同一出口 IP %s", summarizePeerNames(sameExitIPPeers), currentExitIP))
	}
	return out
}
