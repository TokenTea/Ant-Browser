package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/database"
	"ant-chrome/backend/internal/proxy"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestProxySpeedBatchConcurrencyClamp(t *testing.T) {
	app := NewApp("")
	cases := []struct {
		name      string
		requested int
		total     int
		want      int
	}{
		{"frontend default 20 runs at 20", 20, 100, 20},
		{"zero falls back to default 5", 0, 100, 5},
		{"oversized request clamps to 20", 100, 100, 20},
		{"never exceeds total", 20, 3, 3},
		{"empty total", 20, 0, 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := app.proxySpeedBatchConcurrency(tc.requested, tc.total); got != tc.want {
				t.Fatalf("proxySpeedBatchConcurrency(%d, %d) = %d, want %d", tc.requested, tc.total, got, tc.want)
			}
		})
	}
}

// P1-7: UK -> GB 标准化不能被前序长度判断短路成死代码。
func TestNormalizeCountryCodeUKResolvesToGB(t *testing.T) {
	for _, input := range []string{"UK", "uk", " uk ", "United Kingdom", "Great Britain", "英国", "GB", "gb"} {
		if got := normalizeCountryCode(input); got != "GB" {
			t.Fatalf("normalizeCountryCode(%q) = %q, want GB", input, got)
		}
	}
	if got := normalizeCountryCode("US"); got != "US" {
		t.Fatalf("normalizeCountryCode(\"US\") = %q, want US", got)
	}

	res := buildProxyLocationResolveResult("proxy-uk", ProxyIPHealthResult{
		ProxyId: "proxy-uk",
		Ok:      true,
		Country: "UK",
	}, "ip_health", "2026-12-14T00:00:00Z")
	if !res.Ok || res.Lang != "en-GB" || res.Timezone != "Europe/London" || res.TimezoneSource != "country" {
		t.Fatalf("unexpected UK location resolution: %+v", res)
	}
}

// P1-1: 多个代理共享同一桥接 key 时，BrowserProxyBatchCheckIPHealth 必须 1:1 释放全部引用，不因 seenKeys 去重泄漏 RefCount。
func TestBrowserProxyBatchCheckIPHealthReleasesDuplicateConfigKeysOneToOne(t *testing.T) {
	mihomoPath, err := filepath.Abs(filepath.Join("..", "bin", "mihomo.exe"))
	if err != nil {
		t.Fatalf("resolve mihomo path: %v", err)
	}
	if _, err := os.Stat(mihomoPath); err != nil {
		t.Skipf("bin/mihomo.exe not present (%s): %v", mihomoPath, err)
	}

	ipSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ip":"203.0.113.10","country":"United States"}`))
	}))
	t.Cleanup(ipSrv.Close)

	upstreamSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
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
		resp, err := http.Get(r.URL.String())
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		w.WriteHeader(resp.StatusCode)
		_, _ = io.Copy(w, resp.Body)
	}))
	t.Cleanup(upstreamSrv.Close)
	u, _ := url.Parse(upstreamSrv.URL)

	root := t.TempDir()
	db, err := database.NewDB(filepath.Join(root, "app.db"))
	if err != nil {
		t.Fatalf("NewDB: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(); err != nil {
		t.Fatalf("Migrate: %v", err)
	}

	app := NewApp(root)
	app.db = db
	app.config = config.DefaultConfig()
	app.config.Browser.UserDataRoot = filepath.Join(root, "data")
	app.config.Browser.MihomoBinaryPath = mihomoPath
	app.config.ProxyCheck.Targets = []config.ProxyCheckTarget{
		{ID: "t-ip", Name: "Test IP", Type: "ip_health", URL: ipSrv.URL, Parser: "json", TimeoutMs: 5000},
	}
	app.config.ProxyCheck.IPHealthTargetID = "t-ip"
	app.browserMgr = browser.NewManager(app.config, root)
	app.browserMgr.ProxyDAO = browser.NewSQLiteProxyDAO(db.GetConn())
	app.mihomoMgr = proxy.NewMihomoManager(app.config, root)
	t.Cleanup(app.mihomoMgr.StopAll)

	sharedCfg := u.String()
	if err := app.SaveBrowserProxies([]BrowserProxy{
		{ProxyId: "p1", ProxyName: "Shared 1", ProxyConfig: sharedCfg},
		{ProxyId: "p2", ProxyName: "Shared 2", ProxyConfig: sharedCfg},
	}); err != nil {
		t.Fatalf("SaveBrowserProxies: %v", err)
	}

	results := app.BrowserProxyBatchCheckIPHealth([]string{"p1", "p2"}, 2)
	if len(results) != 2 {
		t.Fatalf("results len = %d, want 2", len(results))
	}
	for _, r := range results {
		if !r.Ok {
			t.Fatalf("expected IP health check ok for %s, got error: %s", r.ProxyId, r.Error)
		}
	}

	key := proxy.ComputeTargetBridgeKey(sharedCfg, app.getLatestProxies(), proxy.BridgeDNSServers(app.config, sharedCfg, app.getLatestProxies(), "p1"))
	if port, active := app.mihomoMgr.GetActiveSlotPort(key); active {
		t.Fatalf("shared bridge slot leaked after BrowserProxyBatchCheckIPHealth (still active on port %d)", port)
	}
}
