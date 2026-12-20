package backend

import (
	"context"
	"fmt"
	"strings"
	"time"

	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/logger"
	"ant-chrome/backend/internal/proxy"
)

func isDirectSpeedTestTarget(proxyID string, proxies []BrowserProxy) bool {
	trimmedID := strings.TrimSpace(proxyID)
	if strings.EqualFold(trimmedID, "__direct__") {
		return true
	}
	for _, item := range proxies {
		if strings.EqualFold(strings.TrimSpace(item.ProxyId), trimmedID) {
			return isDirectProxyItem(item)
		}
	}
	return false
}

func isDirectProxyItem(item BrowserProxy) bool {
	return strings.EqualFold(strings.TrimSpace(item.ProxyId), "__direct__") ||
		strings.EqualFold(strings.TrimSpace(item.ProxyConfig), "direct://")
}

func shouldSkipPersistProxySpeedResult(result ProxyTestResult) bool {
	id := strings.TrimSpace(result.ProxyId)
	return id == "" ||
		strings.EqualFold(id, "__direct__") ||
		strings.EqualFold(strings.TrimSpace(result.Engine), "direct")
}

func (a *App) testSharedProxySpeedWithOptions(proxyID string, forceRefresh bool, proxies []BrowserProxy, speedConfig *proxy.SpeedTestConfig) ProxyTestResult {
	proxyID = strings.TrimSpace(proxyID)
	if proxyID == "" {
		return ProxyTestResult{ProxyId: proxyID, Error: "代理 ID 为空"}
	}
	if isDirectSpeedTestTarget(proxyID, proxies) {
		return ProxyTestResult{
			ProxyId:   proxyID,
			Ok:        false,
			LatencyMs: -1,
			Engine:    "direct",
			Error:     "直连模式无需测速",
		}
	}
	if !forceRefresh {
		if cached, ok := a.readFreshProxySpeedResult(proxyID, proxies); ok {
			return cached
		}
	}

	item := buildProxyTestResult(proxy.SpeedTest(proxyID, proxies, a.mihomoMgr, speedConfig))
	item.TestedAt = time.Now().Format(time.RFC3339)
	if !shouldSkipPersistProxySpeedResult(item) {
		if err := a.persistProxySpeedResult(item); err != nil {
			logger.New("SpeedTest").Warn("测速结果保存失败",
				logger.F("proxy_id", proxyID),
				logger.F("error", err.Error()),
			)
		}
	}
	return item
}

func (a *App) readFreshProxySpeedResult(proxyID string, proxies []BrowserProxy) (ProxyTestResult, bool) {
	if a == nil {
		return ProxyTestResult{}, false
	}
	for _, item := range proxies {
		if !strings.EqualFold(strings.TrimSpace(item.ProxyId), proxyID) {
			continue
		}
		if isDirectProxyItem(item) {
			return ProxyTestResult{}, false
		}
		if !isProxySpeedResultFresh(item.LastTestedAt, time.Now(), a.proxySpeedResultMaxAge()) {
			return ProxyTestResult{}, false
		}
		return ProxyTestResult{
			ProxyId:   proxyID,
			Ok:        item.LastTestOk,
			LatencyMs: item.LastLatencyMs,
			Engine:    item.LastTestEngine,
			TestedAt:  item.LastTestedAt,
		}, true
	}
	return ProxyTestResult{}, false
}

func isProxySpeedResultFresh(testedAt string, checkedAt time.Time, maxAge time.Duration) bool {
	testedTime, err := time.Parse(time.RFC3339, strings.TrimSpace(testedAt))
	if err != nil {
		return false
	}
	age := checkedAt.Sub(testedTime)
	return age >= 0 && age <= maxAge
}

func (a *App) persistProxySpeedResult(result ProxyTestResult) error {
	if shouldSkipPersistProxySpeedResult(result) {
		return nil
	}
	if a == nil || a.browserMgr == nil || a.browserMgr.ProxyDAO == nil || strings.TrimSpace(result.ProxyId) == "" {
		return fmt.Errorf(`代理测速结果持久化不可用`)
	}
	testedAt := result.TestedAt
	if testedAt == "" {
		testedAt = time.Now().Format(time.RFC3339)
	}
	updater, ok := a.browserMgr.ProxyDAO.(interface {
		UpdateSpeedResultWithProvenance(string, bool, int64, string, string, string, string) error
	})
	if ok {
		if err := updater.UpdateSpeedResultWithProvenance(result.ProxyId, result.Ok, result.LatencyMs, testedAt, result.Engine, "", result.fingerprint); err != nil {
			if fallbackErr := a.browserMgr.ProxyDAO.UpdateSpeedResult(result.ProxyId, result.Ok, result.LatencyMs, testedAt); fallbackErr == nil {
				return nil
			}
			return err
		}
		return nil
	}
	return a.browserMgr.ProxyDAO.UpdateSpeedResult(result.ProxyId, result.Ok, result.LatencyMs, testedAt)
}

func (a *App) persistProxySpeedResultsBatch(items []ProxyTestResult) error {
	if a == nil || a.browserMgr == nil || a.browserMgr.ProxyDAO == nil {
		return fmt.Errorf(`代理测速结果持久化不可用`)
	}
	filtered := make([]ProxyTestResult, 0, len(items))
	for _, item := range items {
		if shouldSkipPersistProxySpeedResult(item) {
			continue
		}
		filtered = append(filtered, item)
	}
	if len(filtered) == 0 {
		return nil
	}
	nowStr := time.Now().Format(time.RFC3339)
	if batchUpdater, ok := a.browserMgr.ProxyDAO.(interface {
		BatchUpdateSpeedResultsWithProvenance([]browser.ProxySpeedProvenanceUpdate) error
	}); ok {
		updates := make([]browser.ProxySpeedProvenanceUpdate, 0, len(filtered))
		for _, item := range filtered {
			testedAt := item.TestedAt
			if testedAt == "" {
				testedAt = nowStr
			}
			updates = append(updates, browser.ProxySpeedProvenanceUpdate{
				ProxyId:     item.ProxyId,
				Ok:          item.Ok,
				LatencyMs:   item.LatencyMs,
				TestedAt:    testedAt,
				Engine:      item.Engine,
				Fingerprint: item.fingerprint,
			})
		}
		if err := batchUpdater.BatchUpdateSpeedResultsWithProvenance(updates); err == nil {
			return nil
		}
	}
	var lastErr error
	for _, item := range filtered {
		if err := a.persistProxySpeedResult(item); err != nil {
			lastErr = err
		}
	}
	return lastErr
}

func (a *App) runScheduledProxySpeedBatch(ctx context.Context, dueItems []BrowserProxy) {
	if a == nil || len(dueItems) == 0 {
		return
	}
	proxies := a.getLatestProxies()
	speedConfig := a.proxySpeedTestConfig()
	_, _, concurrency := a.proxySpeedSchedule()

	proxyIDs := make([]string, 0, len(dueItems))
	for _, item := range dueItems {
		if isDirectProxyItem(item) {
			continue
		}
		if id := strings.TrimSpace(item.ProxyId); id != "" {
			proxyIDs = append(proxyIDs, id)
		}
	}
	if len(proxyIDs) == 0 {
		return
	}
	concurrency = a.proxySpeedBatchConcurrency(concurrency, len(proxyIDs))

	rawMap := proxy.BatchSpeedTest(ctx, proxyIDs, proxies, a.mihomoMgr, speedConfig, concurrency)
	nowStr := time.Now().Format(time.RFC3339)
	results := make([]ProxyTestResult, 0, len(proxyIDs))
	for _, proxyID := range proxyIDs {
		rawRes, ok := rawMap[proxyID]
		if !ok {
			continue
		}
		item := buildProxyTestResult(rawRes)
		item.ProxyId = proxyID
		item.TestedAt = nowStr
		results = append(results, item)
	}
	if err := a.persistProxySpeedResultsBatch(results); err != nil {
		logger.New("SpeedTest").Warn("批量定时测速结果保存失败", logger.F("error", err.Error()))
	}
	for _, item := range results {
		a.emitRuntimeEvent("proxy:speed:result", item)
	}
}

func (a *App) proxySpeedResultIsCurrent(item BrowserProxy, proxies []BrowserProxy) bool {
	_ = proxies
	if isDirectProxyItem(item) {
		return true
	}
	return isProxySpeedResultFresh(item.LastTestedAt, time.Now(), a.proxySpeedResultMaxAge())
}

func (a *App) proxySpeedResultMaxAge() time.Duration {
	interval, _, _ := a.proxySpeedSchedule()
	return interval
}

var _ = browser.DefaultProxySpeedInterval
