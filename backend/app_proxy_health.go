package backend

import (
	"ant-chrome/backend/internal/logger"
	"ant-chrome/backend/internal/proxy"
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"
)

// BrowserProxyTestSpeed 手动触发单个代理或代理链测速并持久化结果
func (a *App) BrowserProxyTestSpeed(proxyId string) ProxyTestResult {
	proxies := a.getLatestProxies()
	result := a.testSharedProxySpeedWithOptions(proxyId, true, proxies, a.proxySpeedTestConfig())
	a.emitRuntimeEvent("proxy:speed:result", result)
	return result
}

// BrowserProxyBatchTestSpeed 批量并发测速（同一批 Mihomo 节点共享单次热重载并发探测）。
func (a *App) BrowserProxyBatchTestSpeed(proxyIds []string, concurrency int) []ProxyTestResult {
	if len(proxyIds) == 0 {
		return []ProxyTestResult{}
	}

	proxies := a.getLatestProxies()
	speedConfig := a.proxySpeedTestConfig()

	results := make([]ProxyTestResult, len(proxyIds))
	isDirectIdx := make([]bool, len(proxyIds))
	testableIndices := make([]int, 0, len(proxyIds))
	testableIDs := make([]string, 0, len(proxyIds))
	for i, rawID := range proxyIds {
		if isDirectSpeedTestTarget(rawID, proxies) {
			isDirectIdx[i] = true
			results[i] = ProxyTestResult{
				ProxyId:   rawID,
				Ok:        false,
				LatencyMs: -1,
				Engine:    "direct",
				Error:     "直连模式无需测速",
			}
			continue
		}
		testableIndices = append(testableIndices, i)
		testableIDs = append(testableIDs, rawID)
	}

	if len(testableIDs) == 0 {
		return results
	}

	concurrency = a.proxySpeedBatchConcurrency(concurrency, len(testableIDs))
	rawMap := proxy.BatchSpeedTest(context.Background(), testableIDs, proxies, a.mihomoMgr, speedConfig, concurrency)

	nowStr := time.Now().Format(time.RFC3339)
	nonDirectResults := make([]ProxyTestResult, 0, len(testableIndices))
	for _, idx := range testableIndices {
		rawID := proxyIds[idx]
		trimmed := strings.TrimSpace(rawID)
		rawRes, ok := rawMap[trimmed]
		if !ok {
			rawRes = rawMap[rawID]
		}
		item := buildProxyTestResult(rawRes)
		item.ProxyId = rawID
		item.TestedAt = nowStr
		results[idx] = item
		nonDirectResults = append(nonDirectResults, item)
	}
	_ = a.persistProxySpeedResultsBatch(nonDirectResults)
	for _, item := range nonDirectResults {
		a.emitRuntimeEvent("proxy:speed:result", item)
	}
	return results
}

const (
	manualProxySpeedBatchDefault = 5
	manualProxySpeedBatchMax     = 20
)

func (a *App) proxySpeedBatchConcurrency(requested int, total int) int {
	if total <= 0 {
		return 0
	}
	if requested <= 0 {
		requested = manualProxySpeedBatchDefault
	}
	if requested > manualProxySpeedBatchMax {
		requested = manualProxySpeedBatchMax
	}
	if requested > total {
		requested = total
	}
	return requested
}

// BrowserProxyCheckIPHealth 检测单个代理或代理链的出口 IP 健康信息
func (a *App) BrowserProxyCheckIPHealth(proxyId string) ProxyIPHealthResult {
	proxies := a.getLatestProxies()
	data, err := proxy.FetchIPHealthInfo(proxyId, proxies, a.mihomoMgr, a.proxyIPHealthConfig())
	result := buildProxyIPHealthResult(proxyId, data, err)
	a.persistProxyIPHealthResult(result)
	a.emitRuntimeEvent("proxy:iphealth:result", result)
	return result
}

// BrowserProxyBatchCheckIPHealth 批量并发检测代理出口 IP 健康信息
func (a *App) BrowserProxyBatchCheckIPHealth(proxyIds []string, concurrency int) []ProxyIPHealthResult {
	if len(proxyIds) == 0 {
		return []ProxyIPHealthResult{}
	}
	if concurrency <= 0 {
		concurrency = 10
	}
	if concurrency > len(proxyIds) {
		concurrency = len(proxyIds)
	}

	proxies := a.getLatestProxies()
	mihomoIDs := make([]string, 0, len(proxyIds))
	for _, rawID := range proxyIds {
		id := strings.TrimSpace(rawID)
		if id == "" {
			continue
		}
		src := resolveProxyConfigForApp("", proxies, id)
		if src != "" && !strings.EqualFold(src, "direct://") && proxy.RequiresBridge(src, proxies, id) {
			mihomoIDs = append(mihomoIDs, id)
		}
	}

	var slotResults map[string]proxy.BatchBridgeSlotResult
	if len(mihomoIDs) > 0 && a.mihomoMgr != nil {
		slotResults = a.mihomoMgr.EnsureBatchBridgesContext(context.Background(), mihomoIDs, proxies, true)
		var acquiredKeys []string
		for _, sr := range slotResults {
			if sr.Err == nil && sr.Key != "" {
				acquiredKeys = append(acquiredKeys, sr.Key)
			}
		}
		if len(acquiredKeys) > 0 {
			defer a.mihomoMgr.ReleaseAndReclaimIdleBridges(acquiredKeys)
		}
	}

	healthCfg := a.proxyIPHealthConfig()
	results := make([]ProxyIPHealthResult, len(proxyIds))
	type healthJob struct {
		Idx     int
		ProxyId string
	}
	jobs := make(chan healthJob, len(proxyIds))
	var wg sync.WaitGroup

	for worker := 0; worker < concurrency; worker++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for job := range jobs {
				trimmedID := strings.TrimSpace(job.ProxyId)
				var data map[string]interface{}
				var err error
				if sr, ok := slotResults[trimmedID]; ok {
					if sr.Err != nil {
						err = sr.Err
					} else {
						data, err = proxy.FetchIPHealthInfoUsingBridge(context.Background(), job.ProxyId, proxies, sr.ProxyURL, a.mihomoMgr, healthCfg)
					}
				} else {
					data, err = proxy.FetchIPHealthInfo(job.ProxyId, proxies, a.mihomoMgr, healthCfg)
				}
				result := buildProxyIPHealthResult(job.ProxyId, data, err)
				results[job.Idx] = result
				a.emitRuntimeEvent("proxy:iphealth:result", result)
			}
		}()
	}

	for i, proxyID := range proxyIds {
		jobs <- healthJob{Idx: i, ProxyId: proxyID}
	}
	close(jobs)

	wg.Wait()
	a.persistProxyIPHealthResultsBatch(results)
	return results
}

func buildProxyIPHealthResult(proxyId string, data map[string]interface{}, err error) ProxyIPHealthResult {
	if data == nil {
		data = map[string]interface{}{}
	}

	if err != nil {
		msg := proxy.FormatProxyError(err.Error())
		data["error"] = msg
		return ProxyIPHealthResult{
			ProxyId:   proxyId,
			Ok:        false,
			Source:    mapStringDefault(data, "_source", "ip_health"),
			Error:     msg,
			RawData:   data,
			UpdatedAt: time.Now().Format(time.RFC3339),
		}
	}

	return ProxyIPHealthResult{
		ProxyId:        proxyId,
		Ok:             true,
		Source:         mapStringDefault(data, "_source", "ip_health"),
		Error:          "",
		IP:             mapString(data, "ip"),
		FraudScore:     mapInt64(data, "fraudScore"),
		IsResidential:  mapBool(data, "isResidential"),
		IsBroadcast:    mapBool(data, "isBroadcast"),
		Country:        mapString(data, "country"),
		Region:         mapString(data, "region"),
		City:           mapString(data, "city"),
		AsOrganization: mapString(data, "asOrganization"),
		RawData:        data,
		UpdatedAt:      time.Now().Format(time.RFC3339),
	}
}

func mapStringDefault(data map[string]interface{}, key string, fallback string) string {
	value := strings.TrimSpace(mapString(data, key))
	if value == "" {
		return fallback
	}
	return value
}

func (a *App) persistProxyIPHealthResult(result ProxyIPHealthResult) {
	if a.browserMgr.ProxyDAO == nil {
		return
	}
	payload, err := json.Marshal(result)
	if err != nil {
		return
	}
	if err := a.browserMgr.ProxyDAO.UpdateIPHealthResult(result.ProxyId, string(payload)); err != nil {
		logger.New("Browser").Warn("持久化代理 IP 健康结果失败",
			logger.F("proxy_id", result.ProxyId),
			logger.F("error", err),
		)
	}
}

func (a *App) persistProxyIPHealthResultsBatch(results []ProxyIPHealthResult) {
	if a == nil || a.browserMgr == nil || a.browserMgr.ProxyDAO == nil || len(results) == 0 {
		return
	}
	if batchUpdater, ok := a.browserMgr.ProxyDAO.(interface {
		BatchUpdateIPHealthResults(map[string]string) error
	}); ok {
		payloads := make(map[string]string, len(results))
		for _, result := range results {
			if strings.TrimSpace(result.ProxyId) == "" {
				continue
			}
			data, err := json.Marshal(result)
			if err != nil {
				continue
			}
			payloads[result.ProxyId] = string(data)
		}
		if err := batchUpdater.BatchUpdateIPHealthResults(payloads); err == nil {
			return
		}
	}
	for _, result := range results {
		a.persistProxyIPHealthResult(result)
	}
}

func mapString(data map[string]interface{}, key string) string {
	value, ok := data[key]
	if !ok || value == nil {
		return ""
	}
	switch item := value.(type) {
	case string:
		return item
	default:
		return fmt.Sprint(value)
	}
}

func mapInt64(data map[string]interface{}, key string) int64 {
	value, ok := data[key]
	if !ok || value == nil {
		return 0
	}
	switch item := value.(type) {
	case int:
		return int64(item)
	case int8:
		return int64(item)
	case int16:
		return int64(item)
	case int32:
		return int64(item)
	case int64:
		return item
	case uint:
		return int64(item)
	case uint8:
		return int64(item)
	case uint16:
		return int64(item)
	case uint32:
		return int64(item)
	case uint64:
		return int64(item)
	case float32:
		return int64(item)
	case float64:
		return int64(item)
	case json.Number:
		if integer, err := item.Int64(); err == nil {
			return integer
		}
		if decimal, err := item.Float64(); err == nil {
			return int64(decimal)
		}
	case string:
		if integer, err := strconv.ParseInt(item, 10, 64); err == nil {
			return integer
		}
		if decimal, err := strconv.ParseFloat(item, 64); err == nil {
			return int64(decimal)
		}
	}
	return 0
}

func mapBool(data map[string]interface{}, key string) bool {
	value, ok := data[key]
	if !ok || value == nil {
		return false
	}
	switch item := value.(type) {
	case bool:
		return item
	case string:
		return strings.EqualFold(item, "true") || item == "1"
	case int:
		return item != 0
	case int64:
		return item != 0
	case float64:
		return item != 0
	}
	return false
}
