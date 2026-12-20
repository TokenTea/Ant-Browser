package backend

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/database"
	"ant-chrome/backend/internal/proxy"
)

type proxySpeedPersistenceFailureDAO struct {
	proxies []browser.Proxy
	err     error
}

func (d *proxySpeedPersistenceFailureDAO) List() ([]browser.Proxy, error) {
	return append([]browser.Proxy{}, d.proxies...), nil
}

func (d *proxySpeedPersistenceFailureDAO) ListByGroup(string) ([]browser.Proxy, error) {
	return nil, nil
}

func (d *proxySpeedPersistenceFailureDAO) ListGroups() ([]string, error) { return nil, nil }

func (d *proxySpeedPersistenceFailureDAO) Upsert(browser.Proxy) error { return nil }

func (d *proxySpeedPersistenceFailureDAO) ReplaceAll([]browser.Proxy) error { return nil }

func (d *proxySpeedPersistenceFailureDAO) Delete(string) error { return nil }

func (d *proxySpeedPersistenceFailureDAO) DeleteAll() error { return nil }

func (d *proxySpeedPersistenceFailureDAO) UpdateSpeedResult(string, bool, int64, string) error {
	return d.err
}

func (d *proxySpeedPersistenceFailureDAO) UpdateSpeedResultWithProvenance(string, bool, int64, string, string, string, string) error {
	return d.err
}

func (d *proxySpeedPersistenceFailureDAO) UpdateIPHealthResult(string, string) error { return nil }

func TestProxySpeedResultIsCurrentFollowsTimeWindow(t *testing.T) {
	app := NewApp("")
	app.config = config.DefaultConfig()
	fresh := BrowserProxy{
		ProxyId: "proxy-1", ProxyConfig: "http://127.0.0.1:8080",
		LastTestOk: true, LastLatencyMs: 40, LastTestedAt: time.Now().Format(time.RFC3339),
	}
	if !app.proxySpeedResultIsCurrent(fresh, []BrowserProxy{fresh}) {
		t.Fatal("fresh speed result was not considered current")
	}
	expired := fresh
	expired.LastTestedAt = time.Now().Add(-app.proxySpeedResultMaxAge() - time.Second).Format(time.RFC3339)
	if app.proxySpeedResultIsCurrent(expired, []BrowserProxy{expired}) {
		t.Fatal("expired speed result remained current")
	}
}

func TestProxySpeedScheduleUsesConfiguredInterval(t *testing.T) {
	app := NewApp("")
	app.config = config.DefaultConfig()
	app.config.ProxyCheck.SpeedIntervalMinutes = 120
	app.config.ProxyCheck.FailureRetryMinutes = 7
	app.config.ProxyCheck.SpeedConcurrency = 4

	interval, failureRetry, concurrency := app.proxySpeedSchedule()
	if interval != 120*time.Minute {
		t.Fatalf("speed interval = %s, want 2h", interval)
	}
	if failureRetry != 7*time.Minute {
		t.Fatalf("failure retry = %s, want 7m", failureRetry)
	}
	if concurrency != 4 {
		t.Fatalf("speed concurrency = %d, want 4", concurrency)
	}
}

func TestPersistProxySpeedResultWritesResult(t *testing.T) {
	db, err := database.NewDB(filepath.Join(t.TempDir(), "database.db"))
	if err != nil {
		t.Fatalf("NewDB returned error: %v", err)
	}
	defer db.Close()
	if err := db.Migrate(); err != nil {
		t.Fatalf("Migrate returned error: %v", err)
	}

	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	app.browserMgr.ProxyDAO = browser.NewSQLiteProxyDAO(db.GetConn())
	initial := BrowserProxy{ProxyId: "proxy-1", ProxyName: "Proxy 1", ProxyConfig: "http://127.0.0.1:8080"}
	if err := app.browserMgr.ProxyDAO.Upsert(initial); err != nil {
		t.Fatalf("insert initial proxy failed: %v", err)
	}

	result := ProxyTestResult{
		ProxyId:   initial.ProxyId,
		Ok:        true,
		LatencyMs: 25,
		Engine:    "mihomo",
		TestedAt:  time.Now().Format(time.RFC3339),
	}
	if err := app.persistProxySpeedResult(result); err != nil {
		t.Fatalf("persistProxySpeedResult returned error: %v", err)
	}
	stored, err := app.browserMgr.ProxyDAO.List()
	if err != nil {
		t.Fatalf("read proxy list failed: %v", err)
	}
	found := false
	for _, item := range stored {
		if item.ProxyId != initial.ProxyId {
			continue
		}
		found = true
		if !item.LastTestOk || item.LastLatencyMs != 25 || item.LastTestedAt == "" {
			t.Fatalf("speed result was not persisted: %#v", item)
		}
	}
	if !found {
		t.Fatal("persisted proxy row not found")
	}
}

func TestReadFreshProxySpeedResultAcceptsFreshResult(t *testing.T) {
	app := NewApp("")
	app.config = config.DefaultConfig()
	fresh := BrowserProxy{
		ProxyId: "proxy-1", ProxyConfig: "http://127.0.0.1:8080",
		LastTestOk: true, LastLatencyMs: 40,
		LastTestedAt: time.Now().Format(time.RFC3339),
	}
	if _, ok := app.readFreshProxySpeedResult("proxy-1", []BrowserProxy{fresh}); !ok {
		t.Fatal("fresh result was rejected")
	}
}

func TestPersistProxySpeedResultReportsStorageFailure(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	initial := BrowserProxy{ProxyId: "proxy-1", ProxyName: "Proxy 1", ProxyConfig: "http://127.0.0.1:8080"}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	app.browserMgr.ProxyDAO = &proxySpeedPersistenceFailureDAO{
		proxies: []browser.Proxy{initial},
		err:     errors.New("database write failed"),
	}
	result := ProxyTestResult{
		ProxyId:   initial.ProxyId,
		Ok:        true,
		LatencyMs: 25,
		TestedAt:  time.Now().Format(time.RFC3339),
	}
	if err := app.persistProxySpeedResult(result); err == nil {
		t.Fatal("persistProxySpeedResult succeeded despite storage failure")
	}
}

// 持久化失败不应把真实测速成功结果伪装成失败。
func TestTestSharedProxySpeedKeepsResultWhenPersistenceFails(t *testing.T) {
	mihomoPath, err := filepath.Abs(filepath.Join("..", "bin", "mihomo.exe"))
	if err != nil {
		t.Fatalf("resolve mihomo binary: %v", err)
	}
	if _, statErr := os.Stat(mihomoPath); statErr != nil {
		t.Skipf("bin/mihomo.exe not present (%s): %v", mihomoPath, statErr)
	}

	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer target.Close()
	upstream := &http.Client{Timeout: 5 * time.Second}
	forward := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodConnect {
			destConn, err := net.DialTimeout("tcp", r.Host, 3*time.Second)
			if err != nil {
				http.Error(w, err.Error(), http.StatusBadGateway)
				return
			}
			w.WriteHeader(http.StatusOK)
			hijacker, ok := w.(http.Hijacker)
			if !ok {
				_ = destConn.Close()
				return
			}
			clientConn, _, err := hijacker.Hijack()
			if err != nil {
				_ = destConn.Close()
				return
			}
			go func() {
				defer destConn.Close()
				defer clientConn.Close()
				_, _ = io.Copy(destConn, clientConn)
			}()
			go func() {
				defer destConn.Close()
				defer clientConn.Close()
				_, _ = io.Copy(clientConn, destConn)
			}()
			return
		}
		outReq := r.Clone(r.Context())
		outReq.RequestURI = ""
		resp, err := upstream.Do(outReq)
		if err != nil {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		w.WriteHeader(resp.StatusCode)
	}))
	defer forward.Close()

	root := t.TempDir()
	app := NewApp(root)
	app.config = config.DefaultConfig()
	app.config.Browser.UserDataRoot = filepath.Join(root, "data")
	app.config.Browser.MihomoBinaryPath = mihomoPath
	initial := BrowserProxy{ProxyId: "proxy-1", ProxyName: "Proxy 1", ProxyConfig: forward.URL}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	app.browserMgr.ProxyDAO = &proxySpeedPersistenceFailureDAO{
		proxies: []browser.Proxy{initial},
		err:     errors.New("database write failed"),
	}
	app.mihomoMgr = proxy.NewMihomoManager(app.config, root)
	t.Cleanup(app.mihomoMgr.StopAll)
	speedConfig := &proxy.SpeedTestConfig{
		Timeout:        3 * time.Second,
		TCPTimeout:     3 * time.Second,
		URLs:           []string{target.URL},
		ExpectedStatus: []int{http.StatusNoContent},
	}
	result := app.testSharedProxySpeedWithOptions("proxy-1", true, []BrowserProxy{initial}, speedConfig)
	if !result.Ok {
		t.Fatalf("persist failure flipped Ok to false: %#v", result)
	}
	if result.LatencyMs < 0 {
		t.Fatalf("latency = %d, want non-negative", result.LatencyMs)
	}
}

// provenance 写入失败但基础列可用时应降级成功。
type proxySpeedProvenanceFallbackDAO struct {
	proxySpeedPersistenceFailureDAO
	fallbackErr error
}

func (d *proxySpeedProvenanceFallbackDAO) UpdateSpeedResult(string, bool, int64, string) error {
	return d.fallbackErr
}

func TestPersistProxySpeedResultFallsBackToBasicColumns(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	initial := BrowserProxy{ProxyId: "proxy-1", ProxyName: "Proxy 1", ProxyConfig: "http://127.0.0.1:8080"}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	app.browserMgr.ProxyDAO = &proxySpeedProvenanceFallbackDAO{
		proxySpeedPersistenceFailureDAO: proxySpeedPersistenceFailureDAO{
			proxies: []browser.Proxy{initial},
			err:     errors.New("no such column: last_test_engine"),
		},
		fallbackErr: nil,
	}
	result := ProxyTestResult{
		ProxyId:   initial.ProxyId,
		Ok:        true,
		LatencyMs: 30,
		Engine:    "xray",
		TestedAt:  time.Now().Format(time.RFC3339),
	}
	if err := app.persistProxySpeedResult(result); err != nil {
		t.Fatalf("persistProxySpeedResult should fall back to basic columns: %v", err)
	}
}

type recordingDirectSkipProxyDAO struct {
	proxySpeedPersistenceFailureDAO
	singleCalls int
	batchCalls  int
}

func (d *recordingDirectSkipProxyDAO) UpdateSpeedResult(string, bool, int64, string) error {
	d.singleCalls++
	return nil
}

func (d *recordingDirectSkipProxyDAO) UpdateSpeedResultWithProvenance(string, bool, int64, string, string, string, string) error {
	d.singleCalls++
	return nil
}

func (d *recordingDirectSkipProxyDAO) BatchUpdateSpeedResultsWithProvenance([]browser.ProxySpeedProvenanceUpdate) error {
	d.batchCalls++
	return nil
}

func TestDirectProxySpeedNeverPersistsAndIsSkipped(t *testing.T) {
	dao := &recordingDirectSkipProxyDAO{
		proxySpeedPersistenceFailureDAO: proxySpeedPersistenceFailureDAO{
			proxies: []browser.Proxy{
				{ProxyId: "__direct__", ProxyName: "直连（不走代理）", ProxyConfig: "direct://", LastTestOk: true, LastLatencyMs: 0, LastTestedAt: time.Now().Format(time.RFC3339)},
			},
		},
	}
	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	app.browserMgr.ProxyDAO = dao

	res := app.testSharedProxySpeedWithOptions("__direct__", false, dao.proxies, nil)
	if res.Ok || res.LatencyMs != -1 || res.Engine != "direct" {
		t.Fatalf("testSharedProxySpeedWithOptions(__direct__) = %+v, want Ok=false LatencyMs=-1 Engine=direct", res)
	}
	if dao.singleCalls != 0 {
		t.Fatalf("single persistence calls = %d, want 0 for direct proxy", dao.singleCalls)
	}

	if err := app.persistProxySpeedResultsBatch([]ProxyTestResult{
		{ProxyId: "__direct__", Ok: false, LatencyMs: -1, Engine: "direct", TestedAt: time.Now().Format(time.RFC3339)},
	}); err != nil {
		t.Fatalf("persistProxySpeedResultsBatch returned error: %v", err)
	}
	if dao.batchCalls != 0 || dao.singleCalls != 0 {
		t.Fatalf("direct proxy triggered persistence: batch=%d single=%d", dao.batchCalls, dao.singleCalls)
	}
	if !app.proxySpeedResultIsCurrent(dao.proxies[0], dao.proxies) {
		t.Fatal("direct proxy should always be treated as current so scheduler skips it")
	}
}

func TestDirectProxySingleBatchAndScheduledSpeedNeverWriteZeroMsOrOk(t *testing.T) {
	dao := &recordingDirectSkipProxyDAO{
		proxySpeedPersistenceFailureDAO: proxySpeedPersistenceFailureDAO{
			proxies: []browser.Proxy{
				{ProxyId: "__direct__", ProxyName: "直连（不走代理）", ProxyConfig: "direct://"},
				{ProxyId: "custom-direct", ProxyName: "Custom Direct", ProxyConfig: "DIRECT://"},
			},
		},
	}
	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	app.browserMgr.ProxyDAO = dao

	single := app.BrowserProxyTestSpeed("__direct__")
	if single.Ok || single.LatencyMs != -1 || single.Engine != "direct" {
		t.Fatalf("BrowserProxyTestSpeed(__direct__) = %+v, want Ok=false LatencyMs=-1 Engine=direct", single)
	}

	batch := app.BrowserProxyBatchTestSpeed([]string{"__direct__", "custom-direct"}, 2)
	if len(batch) != 2 {
		t.Fatalf("BrowserProxyBatchTestSpeed len = %d, want 2", len(batch))
	}
	for _, res := range batch {
		if res.Ok || res.LatencyMs != -1 || res.Engine != "direct" {
			t.Fatalf("batch direct speed result = %+v, want Ok=false LatencyMs=-1 Engine=direct", res)
		}
	}

	app.runScheduledProxySpeedBatch(context.Background(), dao.proxies)
	if dao.singleCalls != 0 || dao.batchCalls != 0 {
		t.Fatalf("direct proxies unexpectedly triggered DAO speed persistence: single=%d batch=%d", dao.singleCalls, dao.batchCalls)
	}
}

func TestBrowserProxyListSanitizesStaleDirectSpeedCache(t *testing.T) {
	db, err := database.NewDB(filepath.Join(t.TempDir(), "database.db"))
	if err != nil {
		t.Fatalf("NewDB failed: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(); err != nil {
		t.Fatalf("Migrate failed: %v", err)
	}

	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	proxyDAO := browser.NewSQLiteProxyDAO(db.GetConn())
	app.browserMgr.ProxyDAO = proxyDAO

	if err := proxyDAO.Upsert(browser.Proxy{ProxyId: "__direct__", ProxyName: "直连（不走代理）", ProxyConfig: "direct://"}); err != nil {
		t.Fatalf("Upsert __direct__ failed: %v", err)
	}
	if err := proxyDAO.UpdateSpeedResultWithProvenance("__direct__", true, 0, "2026-08-01T00:00:00Z", "direct", "", ""); err != nil {
		t.Fatalf("seed stale direct speed failed: %v", err)
	}

	list, err := app.BrowserProxyList()
	if err != nil {
		t.Fatalf("BrowserProxyList failed: %v", err)
	}
	for _, item := range list {
		if item.ProxyId == "__direct__" {
			if item.LastTestOk || item.LastLatencyMs != -1 || item.LastTestedAt != "" || item.LastTestEngine != "" {
				t.Fatalf("BrowserProxyList returned unsanitized stale direct speed cache: %#v", item)
			}
		}
	}
}
