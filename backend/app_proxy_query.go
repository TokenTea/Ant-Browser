package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/proxy"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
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

// TestProxyConnectivity 测试代理连通性
func (a *App) TestProxyConnectivity(proxyId string, proxyConfig string) ProxyTestResult {
	proxies := a.getLatestProxies()
	result := proxy.TestConnectivity(proxyId, proxyConfig, proxies, nil)
	if result.Engine == "" {
		result.Engine = "tcp"
	}
	return buildProxyTestResult(result)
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

// BrowserProxyBatchWarmupBridge 批量预热代理桥接，concurrency 控制并发数（默认 5）。
func (a *App) BrowserProxyBatchWarmupBridge(proxyIds []string, concurrency int) []ProxyBridgeWarmupResult {
	if len(proxyIds) == 0 {
		return []ProxyBridgeWarmupResult{}
	}
	if concurrency <= 0 {
		concurrency = 5
	}
	if concurrency > len(proxyIds) {
		concurrency = len(proxyIds)
	}

	proxies := a.getLatestProxies()
	results := make([]ProxyBridgeWarmupResult, len(proxyIds))
	type warmupJob struct {
		idx     int
		proxyId string
	}
	jobs := make(chan warmupJob, len(proxyIds))
	var wg sync.WaitGroup
	for worker := 0; worker < concurrency; worker++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for job := range jobs {
				results[job.idx] = a.warmupProxyBridge(job.proxyId, "", proxies)
			}
		}()
	}
	for i, proxyID := range proxyIds {
		jobs <- warmupJob{idx: i, proxyId: proxyID}
	}
	close(jobs)
	wg.Wait()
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
