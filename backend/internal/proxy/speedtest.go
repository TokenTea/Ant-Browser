package proxy

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/logger"
)

const DefaultSpeedTestURL = "http://www.gstatic.com/generate_204"

// TestResult 代理测试结果
type TestResult struct {
	ProxyId   string
	Ok        bool
	LatencyMs int64
	Engine    string
	Error     string
}

// SpeedTestConfig configures proxy latency checks.
type SpeedTestConfig struct {
	TargetID       string
	Timeout        time.Duration
	TCPTimeout     time.Duration
	URLs           []string
	ExpectedStatus []int
}

var DefaultSpeedTestConfig = SpeedTestConfig{
	Timeout:    3 * time.Second,
	TCPTimeout: 3 * time.Second,
}

// SpeedTest tests a single proxy or multi-hop chain via Mihomo (or native HTTP/SOCKS5 for unauthenticated local proxies).
func SpeedTest(
	proxyId string,
	proxies []config.BrowserProxy,
	mihomoMgr *MihomoManager,
	cfg *SpeedTestConfig,
) TestResult {
	res := BatchSpeedTest(context.Background(), []string{proxyId}, proxies, mihomoMgr, cfg, 1)
	if item, ok := res[proxyId]; ok {
		return item
	}
	if item, ok := res[strings.TrimSpace(proxyId)]; ok {
		return item
	}
	return TestResult{ProxyId: proxyId, Ok: false, Engine: ProxyKernelMihomo, Error: "测速失败"}
}

// BatchSpeedTest tests multiple proxies/chains efficiently: all Mihomo-backed targets share one reload + concurrent /delay calls.
func BatchSpeedTest(
	ctx context.Context,
	proxyIds []string,
	proxies []config.BrowserProxy,
	mihomoMgr *MihomoManager,
	cfg *SpeedTestConfig,
	concurrency int,
) map[string]TestResult {
	results := make(map[string]TestResult, len(proxyIds))
	if len(proxyIds) == 0 {
		return results
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if cfg == nil {
		c := DefaultSpeedTestConfig
		cfg = &c
	}
	if concurrency <= 0 {
		concurrency = config.DefaultProxySpeedConcurrency
	}
	testURLs := speedTestTargetURLs(cfg)
	if len(testURLs) == 0 {
		for _, id := range proxyIds {
			results[id] = TestResult{ProxyId: id, Ok: false, Engine: ProxyKernelMihomo, Error: "测速目标 URL 为空"}
		}
		return results
	}
	timeout := cfg.Timeout
	if timeout <= 0 {
		timeout = DefaultSpeedTestConfig.Timeout
	}

	nativeIDs := make([]string, 0)
	mihomoIDs := make([]string, 0, len(proxyIds))

	for _, rawID := range proxyIds {
		id := strings.TrimSpace(rawID)
		if id == "" {
			results[rawID] = TestResult{ProxyId: rawID, Ok: false, Engine: ProxyKernelMihomo, Error: "代理 ID 为空"}
			continue
		}
		src := resolveProxyConfig("", proxies, id)
		if strings.EqualFold(id, "__direct__") || strings.EqualFold(src, "direct://") {
			results[id] = TestResult{
				ProxyId:   id,
				Ok:        false,
				LatencyMs: -1,
				Engine:    "direct",
				Error:     "直连模式无需测速",
			}
			continue
		}
		if src == "" {
			results[id] = TestResult{ProxyId: id, Ok: false, Engine: ProxyKernelMihomo, Error: "代理配置为空"}
			continue
		}
		if !RequiresBridge(src, proxies, id) {
			nativeIDs = append(nativeIDs, id)
			continue
		}
		mihomoIDs = append(mihomoIDs, id)
	}

	if len(mihomoIDs) > 0 {
		if mihomoMgr == nil {
			for _, id := range mihomoIDs {
				results[id] = TestResult{ProxyId: id, Ok: false, Engine: ProxyKernelMihomo, Error: "Mihomo 管理器未初始化"}
			}
		} else {
			mihomoResults := mihomoMgr.BatchTestDelay(ctx, mihomoIDs, proxies, testURLs[0], timeout, concurrency)
			for id, item := range mihomoResults {
				results[id] = item
			}
		}
	}

	if len(nativeIDs) > 0 {
		var mu sync.Mutex
		var wg sync.WaitGroup
		jobs := make(chan string, len(nativeIDs))
		workers := concurrency
		if workers > len(nativeIDs) {
			workers = len(nativeIDs)
		}
		for w := 0; w < workers; w++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for id := range jobs {
					item := testNativeHTTPProxySpeed(ctx, id, proxies, cfg, timeout)
					mu.Lock()
					results[id] = item
					mu.Unlock()
				}
			}()
		}
		for _, id := range nativeIDs {
			jobs <- id
		}
		close(jobs)
		wg.Wait()
	}

	return results
}

func testNativeHTTPProxySpeed(
	ctx context.Context,
	proxyId string,
	proxies []config.BrowserProxy,
	cfg *SpeedTestConfig,
	timeout time.Duration,
) TestResult {
	log := logger.New("SpeedTest")
	src := resolveProxyConfig("", proxies, proxyId)
	client, err := buildNativeStandardHTTPClient(src, timeout)
	if err != nil {
		return TestResult{ProxyId: proxyId, Ok: false, Engine: ProxyKernelNative, Error: err.Error()}
	}
	defer client.CloseIdleConnections()

	testURLs := speedTestTargetURLs(cfg)
	var lastErr error
	var lastLatency int64
	for _, testURL := range testURLs {
		if ctx.Err() != nil {
			return TestResult{ProxyId: proxyId, Ok: false, Engine: ProxyKernelNative, Error: ctx.Err().Error()}
		}
		latency, statusCode, err := doSpeedTestRequest(client, testURL)
		lastLatency = latency
		if err != nil {
			lastErr = err
			continue
		}
		if speedTestStatusOK(statusCode, cfg) {
			log.Info("代理测速成功", logger.F("proxy_id", proxyId), logger.F("engine", "native"), logger.F("latency_ms", latency))
			return TestResult{ProxyId: proxyId, Ok: true, LatencyMs: latency, Engine: ProxyKernelNative}
		}
		lastErr = fmt.Errorf("HTTP %d", statusCode)
	}
	errMsg := "测速失败"
	if lastErr != nil {
		errMsg = lastErr.Error()
	}
	return TestResult{ProxyId: proxyId, Ok: false, LatencyMs: lastLatency, Engine: ProxyKernelNative, Error: errMsg}
}

func speedTestTargetURLs(cfg *SpeedTestConfig) []string {
	if cfg != nil {
		if urls := uniqueSpeedTestURLs(cfg.URLs); len(urls) > 0 {
			return urls
		}
	}
	return []string{DefaultSpeedTestURL}
}

func doSpeedTestRequest(client *http.Client, testURL string) (int64, int, error) {
	latency, statusCode, err := doSpeedTestProbe(client, http.MethodHead, testURL)
	if err != nil {
		return latency, statusCode, err
	}
	if statusCode == http.StatusMethodNotAllowed || statusCode == http.StatusNotImplemented {
		return doSpeedTestProbe(client, http.MethodGet, testURL)
	}
	secondLatency, secondStatusCode, secondErr := doSpeedTestProbe(client, http.MethodHead, testURL)
	if secondErr == nil {
		return secondLatency, secondStatusCode, nil
	}
	return latency, statusCode, nil
}

func doSpeedTestProbe(client *http.Client, method string, testURL string) (int64, int, error) {
	latency, statusCode, err := doSpeedTestRequestWithMethod(client, method, testURL)
	if err == nil || !isSpeedTestTimeoutError(err) {
		return latency, statusCode, err
	}
	return doSpeedTestRequestWithMethod(client, method, testURL)
}

func isSpeedTestTimeoutError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.DeadlineExceeded) || os.IsTimeout(err) {
		return true
	}
	message := err.Error()
	return strings.Contains(message, "Client.Timeout") ||
		strings.Contains(message, "context deadline exceeded") ||
		strings.Contains(message, "i/o timeout")
}

func doSpeedTestRequestWithMethod(client *http.Client, method string, testURL string) (int64, int, error) {
	start := time.Now()
	req, err := http.NewRequest(method, testURL, nil)
	if err != nil {
		return 0, 0, fmt.Errorf("测速请求创建失败: %w", err)
	}
	resp, err := client.Do(req)
	latency := time.Since(start).Milliseconds()
	if err != nil {
		return latency, 0, err
	}
	_ = resp.Body.Close()
	return latency, resp.StatusCode, nil
}

func speedTestStatusOK(statusCode int, cfg *SpeedTestConfig) bool {
	if cfg != nil && len(cfg.ExpectedStatus) > 0 {
		for _, expected := range cfg.ExpectedStatus {
			if statusCode == expected {
				return true
			}
		}
		return false
	}
	return isSpeedTestSuccessStatus(statusCode)
}
