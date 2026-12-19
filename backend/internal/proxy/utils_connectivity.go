package proxy

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"strings"
	"time"

	"ant-chrome/backend/internal/config"
)

// TestConnectivity probes TCP reachability to the proxy node server:port.
func TestConnectivity(proxyId string, proxyConfig string, proxies []config.BrowserProxy, _ interface{}) TestResult {
	src := strings.TrimSpace(proxyConfig)
	if proxyId != "" {
		for _, item := range proxies {
			if strings.EqualFold(item.ProxyId, proxyId) {
				src = strings.TrimSpace(item.ProxyConfig)
				break
			}
		}
	}
	if src == "" {
		return TestResult{ProxyId: proxyId, Ok: false, Engine: "tcp", Error: "代理配置为空"}
	}
	if IsChainProxyConfig(src) {
		hops, err := ResolveChainHops(src, proxies)
		if err != nil {
			return TestResult{ProxyId: proxyId, Ok: false, Engine: "tcp", Error: err.Error()}
		}
		// Entry hop is the first hop TCP dial target from the local machine.
		src = hops[0].ProxyConfig
	}

	endpoint, err := proxyEndpoint(src)
	if err != nil {
		return TestResult{ProxyId: proxyId, Ok: false, Engine: "tcp", Error: fmt.Sprintf("地址解析失败: %v", err)}
	}

	start := time.Now()
	conn, err := net.DialTimeout("tcp", endpoint, 10*time.Second)
	latency := time.Since(start).Milliseconds()

	if err != nil {
		return TestResult{ProxyId: proxyId, Ok: false, LatencyMs: latency, Engine: "tcp", Error: err.Error()}
	}
	_ = conn.Close()
	return TestResult{ProxyId: proxyId, Ok: true, LatencyMs: latency, Engine: "tcp"}
}

// TestRealConnectivity verifies real end-to-end HTTP connectivity through Mihomo (or native proxy).
func TestRealConnectivity(
	proxyId string,
	proxies []config.BrowserProxy,
	mihomoMgr *MihomoManager,
	cfg *SpeedTestConfig,
) TestResult {
	src := resolveProxyConfig("", proxies, proxyId)
	if src == "" {
		return TestResult{ProxyId: proxyId, Ok: false, Engine: ProxyKernelMihomo, Error: "代理配置为空"}
	}
	if strings.EqualFold(src, "direct://") {
		return TestResult{ProxyId: proxyId, Ok: true, LatencyMs: 0, Engine: "direct"}
	}
	engine := ProxyKernelMihomo
	if !RequiresBridge(src, proxies, proxyId) {
		engine = ProxyKernelNative
	}

	targetURLs := defaultRealConnectivityTargets()
	timeout := 15 * time.Second
	if cfg != nil {
		if len(cfg.URLs) > 0 {
			configuredURLs := normalizeSpeedTestURLs(cfg.URLs)
			if len(configuredURLs) > 0 {
				targetURLs = append(configuredURLs, targetURLs...)
			}
		}
		if cfg.Timeout > 0 {
			timeout = cfg.Timeout
		}
	}
	targetURLs = uniqueSpeedTestURLs(targetURLs)
	if len(targetURLs) == 0 {
		return TestResult{ProxyId: proxyId, Ok: false, Engine: engine, Error: "真实连通性测试目标 URL 为空"}
	}

	client, releaseClient, err := buildProbeHTTPClientContext(context.Background(), src, proxyId, proxies, mihomoMgr, timeout)
	if err != nil {
		return TestResult{ProxyId: proxyId, Ok: false, Engine: engine, Error: err.Error()}
	}
	defer releaseClient()

	var lastErr error
	var lastLatency int64
	for _, targetURL := range targetURLs {
		start := time.Now()
		resp, err := client.Get(targetURL)
		latency := time.Since(start).Milliseconds()
		lastLatency = latency
		if err != nil {
			lastErr = err
			continue
		}
		_ = resp.Body.Close()
		if isSpeedTestSuccessStatus(resp.StatusCode) {
			return TestResult{ProxyId: proxyId, Ok: true, LatencyMs: latency, Engine: engine}
		}
		lastErr = fmt.Errorf("HTTP %d", resp.StatusCode)
	}

	if lastErr != nil {
		return TestResult{ProxyId: proxyId, Ok: false, LatencyMs: lastLatency, Engine: engine, Error: "真实访问失败: " + lastErr.Error()}
	}
	return TestResult{ProxyId: proxyId, Ok: false, LatencyMs: lastLatency, Engine: engine, Error: "真实连通性测试失败"}
}

func defaultRealConnectivityTargets() []string {
	return []string{
		DefaultSpeedTestURL,
		"https://cp.cloudflare.com/generate_204",
		"https://www.cloudflare.com/cdn-cgi/trace",
		"http://www.msftconnecttest.com/connecttest.txt",
	}
}

func normalizeSpeedTestURLs(urls []string) []string {
	result := make([]string, 0, len(urls))
	for _, item := range urls {
		if item = strings.TrimSpace(item); item != "" {
			result = append(result, item)
		}
	}
	return result
}

func uniqueSpeedTestURLs(urls []string) []string {
	result := make([]string, 0, len(urls))
	seen := map[string]struct{}{}
	for _, item := range normalizeSpeedTestURLs(urls) {
		key := strings.ToLower(item)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		result = append(result, item)
	}
	return result
}

func isSpeedTestSuccessStatus(statusCode int) bool {
	return statusCode == http.StatusNoContent || (statusCode >= 200 && statusCode < 300)
}
