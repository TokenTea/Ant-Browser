package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/logger"
	"ant-chrome/backend/internal/proxy"
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
)

func (a *App) BrowserProxyList() ([]BrowserProxy, error) {
	if a == nil || a.browserMgr == nil || a.config == nil {
		return nil, fmt.Errorf("代理数据加载上下文不可用")
	}
	proxies, err := browser.LoadLatestProxiesWithFallback(a.browserMgr.ProxyDAO, a.config.Browser.Proxies)
	if err != nil {
		return nil, err
	}
	for i := range proxies {
		if isDirectProxyItem(proxies[i]) {
			proxies[i].LastTestOk = false
			proxies[i].LastLatencyMs = -1
			proxies[i].LastTestedAt = ""
			proxies[i].LastTestEngine = ""
			proxies[i].SpeedTestFingerprint = ""
		}
	}
	return proxies, nil
}

// BrowserProxyListGroups 获取所有代理分组名称
func (a *App) BrowserProxyListGroups() ([]string, error) {
	if a == nil || a.browserMgr == nil || a.config == nil {
		return nil, fmt.Errorf("代理数据加载上下文不可用")
	}
	return browser.LoadProxyGroupsWithFallback(a.browserMgr.ProxyDAO, a.config.Browser.Proxies)
}

// BrowserProxyListByGroup 按分组名称查询代理
func (a *App) BrowserProxyListByGroup(groupName string) ([]BrowserProxy, error) {
	if a == nil || a.browserMgr == nil || a.config == nil {
		return nil, fmt.Errorf("代理数据加载上下文不可用")
	}
	proxies, err := browser.LoadProxiesByGroupWithFallback(a.browserMgr.ProxyDAO, groupName, a.config.Browser.Proxies)
	if err != nil {
		return nil, err
	}
	return proxies, nil
}

// ValidateProxyConfig 验证代理配置是否支持
func (a *App) ValidateProxyConfig(proxyConfig string, proxyId string) ProxyValidationResult {
	proxies := a.getLatestProxies()
	supported, errorMsg := proxy.ValidateProxyConfig(proxyConfig, proxies, proxyId)
	return ProxyValidationResult{
		Supported: supported,
		ErrorMsg:  errorMsg,
	}
}

// TestProxyConnectivity 测试代理连通性（统一经由 Mihomo 测速链路，支持临时自定义配置）
func (a *App) TestProxyConnectivity(proxyId string, proxyConfig string) ProxyTestResult {
	proxies := a.getLatestProxies()
	trimmedID := strings.TrimSpace(proxyId)
	trimmedCfg := strings.TrimSpace(proxyConfig)
	targetID := trimmedID
	poolCopy := append([]BrowserProxy(nil), proxies...)
	if trimmedCfg != "" {
		targetID = "__probe__"
		if trimmedID != "" {
			targetID = "__probe__:" + trimmedID
		}
		poolCopy = append(poolCopy, BrowserProxy{
			ProxyId:     targetID,
			ProxyConfig: trimmedCfg,
		})
	}
	if targetID == "" {
		return ProxyTestResult{
			ProxyId:  proxyId,
			Ok:       false,
			Error:    "代理配置为空",
			TestedAt: time.Now().Format(time.RFC3339),
		}
	}
	rawMap := proxy.BatchSpeedTest(context.Background(), []string{targetID}, poolCopy, a.mihomoMgr, a.proxySpeedTestConfig(), 1)
	rawRes, ok := rawMap[targetID]
	if !ok {
		rawRes = proxy.TestResult{ProxyId: targetID, Ok: false, Engine: proxy.ProxyKernelMihomo, Error: "测速失败"}
	}
	result := buildProxyTestResult(rawRes)
	result.ProxyId = proxyId
	result.TestedAt = time.Now().Format(time.RFC3339)
	return result
}

// TestProxyRealConnectivity 通过真实 HTTP 请求测试代理连通性
func (a *App) TestProxyRealConnectivity(proxyId string) ProxyTestResult {
	proxies := a.getLatestProxies()
	result := proxy.TestRealConnectivity(proxyId, proxies, a.mihomoMgr, a.proxySpeedTestConfig())
	return buildProxyTestResult(result)
}

// BrowserProxyWarmupBridge 只预热本地代理桥接，不执行外网测速。
func (a *App) BrowserProxyWarmupBridge(proxyId string) ProxyBridgeWarmupResult {
	proxies := a.getLatestProxies()
	return a.warmupProxyBridge(proxyId, "", proxies)
}

// BrowserProxyWarmupBridgeWithConfig 预热指定代理配置，proxyConfig 仅本次预热生效。
func (a *App) BrowserProxyWarmupBridgeWithConfig(proxyId string, proxyConfig string) ProxyBridgeWarmupResult {
	proxies := a.getLatestProxies()
	return a.warmupProxyBridge(proxyId, proxyConfig, proxies)
}

// BrowserProxyBatchWarmupBridge 批量预热代理桥接（所有 Mihomo 节点共享单次热重载）。
func (a *App) BrowserProxyBatchWarmupBridge(proxyIds []string, concurrency int) []ProxyBridgeWarmupResult {
	_ = concurrency
	if len(proxyIds) == 0 {
		return []ProxyBridgeWarmupResult{}
	}

	startedAt := time.Now()
	proxies := a.getLatestProxies()
	results := make([]ProxyBridgeWarmupResult, len(proxyIds))
	mihomoIndices := make([]int, 0, len(proxyIds))
	mihomoIDs := make([]string, 0, len(proxyIds))

	for i, rawID := range proxyIds {
		proxyId := strings.TrimSpace(rawID)
		res := ProxyBridgeWarmupResult{ProxyId: proxyId}
		src := strings.TrimSpace(resolveProxyConfigForApp("", proxies, proxyId))
		if src == "" {
			res.Error = "代理配置为空"
			results[i] = res
			continue
		}
		if supported, errorMsg := proxy.ValidateProxyConfig(src, proxies, proxyId); !supported {
			res.Error = errorMsg
			res.LatencyMs = time.Since(startedAt).Milliseconds()
			results[i] = res
			continue
		}
		if !proxy.RequiresBridge(src, proxies, proxyId) {
			res.Ok = true
			if strings.EqualFold(src, "direct://") {
				res.Engine = "direct"
			} else {
				res.Engine = proxy.ProxyKernelNative
			}
			res.LatencyMs = time.Since(startedAt).Milliseconds()
			results[i] = res
			continue
		}
		res.Engine = proxy.ProxyKernelMihomo
		if a.mihomoMgr == nil {
			res.Error = "mihomo 管理器不可用"
			res.LatencyMs = time.Since(startedAt).Milliseconds()
			results[i] = res
			continue
		}
		mihomoIndices = append(mihomoIndices, i)
		mihomoIDs = append(mihomoIDs, proxyId)
		results[i] = res
	}

	if len(mihomoIDs) > 0 {
		slotResults := a.mihomoMgr.EnsureBatchBridgesContext(context.Background(), mihomoIDs, proxies, false)
		elapsed := time.Since(startedAt).Milliseconds()
		for _, idx := range mihomoIndices {
			proxyId := results[idx].ProxyId
			sr := slotResults[proxyId]
			results[idx].LatencyMs = elapsed
			if sr.Err != nil {
				results[idx].Error = sr.Err.Error()
			} else {
				results[idx].Ok = true
				results[idx].SocksURL = sr.ProxyURL
			}
		}
	}
	return results
}

func (a *App) warmupProxyBridge(proxyId string, proxyConfig string, proxies []BrowserProxy) ProxyBridgeWarmupResult {
	startedAt := time.Now()
	proxyId = strings.TrimSpace(proxyId)
	result := ProxyBridgeWarmupResult{ProxyId: proxyId}
	src := strings.TrimSpace(resolveProxyConfigForApp(proxyConfig, proxies, proxyId))
	if src == "" {
		result.Error = "代理配置为空"
		return result
	}
	if supported, errorMsg := proxy.ValidateProxyConfig(src, proxies, proxyId); !supported {
		result.Error = errorMsg
		result.LatencyMs = time.Since(startedAt).Milliseconds()
		return result
	}
	if !proxy.RequiresBridge(src, proxies, proxyId) {
		result.Ok = true
		if strings.EqualFold(src, "direct://") {
			result.Engine = "direct"
		} else {
			result.Engine = proxy.ProxyKernelNative
		}
		result.LatencyMs = time.Since(startedAt).Milliseconds()
		return result
	}

	result.Engine = proxy.ProxyKernelMihomo
	if a.mihomoMgr == nil {
		result.Error = "mihomo 管理器不可用"
		result.LatencyMs = time.Since(startedAt).Milliseconds()
		return result
	}
	socksURL, err := a.mihomoMgr.EnsureBridge(src, proxies, proxyId)
	result.LatencyMs = time.Since(startedAt).Milliseconds()
	if err != nil {
		result.Error = err.Error()
		return result
	}
	result.Ok = true
	result.SocksURL = socksURL
	return result
}

func resolveProxyConfigForApp(proxyConfig string, proxies []BrowserProxy, proxyId string) string {
	proxyConfig = strings.TrimSpace(proxyConfig)
	proxyId = strings.TrimSpace(proxyId)
	if proxyConfig != "" {
		return proxyConfig
	}
	if proxyId == "" {
		return proxyConfig
	}
	for _, item := range proxies {
		if strings.EqualFold(item.ProxyId, proxyId) {
			return strings.TrimSpace(item.ProxyConfig)
		}
	}
	return proxyConfig
}

func (a *App) getLatestProxies() []BrowserProxy {
	if a == nil || a.config == nil {
		return nil
	}
	if a.browserMgr == nil {
		return a.config.Browser.Proxies
	}
	return browser.LatestProxiesWithFallback(a.browserMgr.ProxyDAO, a.config.Browser.Proxies)
}

func (a *App) buildHTTPClient(timeout time.Duration, proxyConfig string, proxyID string) (*http.Client, error) {
	if a == nil {
		return nil, fmt.Errorf("应用实例为空")
	}
	rawProxyConfig := strings.TrimSpace(proxyConfig)
	rawProxyID := strings.TrimSpace(proxyID)
	if rawProxyConfig == "__direct__" || strings.EqualFold(rawProxyConfig, "direct://") || (rawProxyConfig == "" && rawProxyID == "") {
		return &http.Client{Timeout: timeout}, nil
	}
	var proxies []BrowserProxy
	if a.browserMgr != nil && a.config != nil {
		proxies = a.getLatestProxies()
	} else if a.config != nil {
		proxies = a.config.Browser.Proxies
	}
	if rawProxyID != "" {
		found := false
		for _, item := range proxies {
			if strings.EqualFold(strings.TrimSpace(item.ProxyId), rawProxyID) {
				found = true
				break
			}
		}
		if !found {
			return nil, fmt.Errorf("代理节点不存在: %s", rawProxyID)
		}
	}
	if parsed, err := url.Parse(rawProxyConfig); err == nil {
		host := strings.Trim(strings.ToLower(strings.TrimSpace(parsed.Hostname())), "[]")
		if (host == "127.0.0.1" || host == "localhost" || host == "::1") && parsed.Port() == "443" {
			return nil, fmt.Errorf("下载代理不能填 %s，127.0.0.1:443 通常不是本机代理端口；请改成真实代理端口，如 socks5://127.0.0.1:7890，或留空直连", parsed.Host)
		}
	}
	return proxy.BuildProxyHTTPClient(rawProxyConfig, rawProxyID, proxies, a.mihomoMgr, timeout)
}

func (a *App) SaveBrowserProxies(proxies []BrowserProxy) error {
	if a == nil {
		return fmt.Errorf("应用未初始化")
	}
	a.proxySourceRefreshMu.Lock()
	defer a.proxySourceRefreshMu.Unlock()
	return a.saveBrowserProxiesLocked(proxies)
}

// saveBrowserProxiesLocked 在已持有 a.proxySourceRefreshMu 的前提下保存代理列表。
func (a *App) saveBrowserProxiesLocked(proxies []BrowserProxy) error {
	if a == nil || a.browserMgr == nil {
		return fmt.Errorf("代理数据加载上下文不可用")
	}
	log := logger.New("Browser")
	normalized := proxy.NormalizeBrowserProxies(proxies, generateUUID)
	a.healFetchProxyReferences(normalized)

	if a.browserMgr.ProxyDAO != nil {
		if err := a.browserMgr.ProxyDAO.ReplaceAll(normalized); err != nil {
			log.Error("代理列表事务保存失败", logger.F("error", err))
			return err
		}
		log.Info("代理列表已保存到数据库", logger.F("count", len(normalized)))
	} else {
		if err := config.SaveProxies(a.resolveAppPath("proxies.yaml"), normalized); err != nil {
			log.Error("代理列表保存失败", logger.F("error", err))
			return err
		}
		if a.config != nil {
			a.config.Browser.Proxies = normalized
		}
	}
	a.healProfileProxyBindings()
	return nil
}
