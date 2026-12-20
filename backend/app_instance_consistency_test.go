package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"
)

func TestEvaluateBrowserStartConsistencyChecksMismatchAndOverlap(t *testing.T) {
	freshUpdatedAt := time.Now().UTC().Format(time.RFC3339)
	healthBytes, err := json.Marshal(ProxyIPHealthResult{
		ProxyId:   "proxy-us",
		Ok:        true,
		IP:        "203.0.113.10",
		Country:   "United States",
		Region:    "California",
		City:      "Los Angeles",
		UpdatedAt: freshUpdatedAt,
		RawData: map[string]interface{}{
			"countryCode": "US",
			"timezone":    "America/Los_Angeles",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	healthSameIPBytes, err := json.Marshal(ProxyIPHealthResult{
		ProxyId:   "proxy-us-2",
		Ok:        true,
		IP:        "203.0.113.10",
		Country:   "United States",
		UpdatedAt: freshUpdatedAt,
		RawData: map[string]interface{}{
			"countryCode": "US",
			"timezone":    "America/Los_Angeles",
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.browserMgr = browser.NewManager(app.config, app.appRoot)

	proxies := []BrowserProxy{
		{
			ProxyId:          "proxy-us",
			ProxyName:        "US-West-1",
			ProxyConfig:      "http://203.0.113.10:8080",
			LastIPHealthJSON: string(healthBytes),
		},
		{
			ProxyId:          "proxy-us-2",
			ProxyName:        "US-West-2",
			ProxyConfig:      "http://203.0.113.11:8080",
			LastIPHealthJSON: string(healthSameIPBytes),
		},
	}

	target := &BrowserProfile{
		ProfileId:   "profile-1",
		ProfileName: "US Account 1",
		ProxyId:     "proxy-us",
	}

	// 1. Cross-country timezone & language mismatch
	warning := app.evaluateBrowserStartConsistency(
		target,
		[]string{"--lang=zh-CN", "--timezone=Asia/Shanghai"},
		"http://127.0.0.1:18080",
		"proxy-us",
		proxies[0].ProxyConfig,
		proxies,
	)
	if !strings.Contains(warning, "时区") || !strings.Contains(warning, "语言") {
		t.Fatalf("expected timezone & language mismatch warning, got %q", warning)
	}

	// 2. Exact IP match => clean
	clean := app.evaluateBrowserStartConsistency(
		target,
		[]string{"--lang=en-US", "--timezone=America/Los_Angeles"},
		"http://127.0.0.1:18080",
		"proxy-us",
		proxies[0].ProxyConfig,
		proxies,
	)
	if clean != "" {
		t.Fatalf("expected clean consistency check, got %q", clean)
	}

	// 3. Direct proxy skips warnings
	direct := app.evaluateBrowserStartConsistency(
		target,
		[]string{"--lang=zh-CN", "--timezone=Asia/Shanghai"},
		"direct://",
		"__direct__",
		"direct://",
		proxies,
	)
	if direct != "" {
		t.Fatalf("expected direct proxy to skip consistency warnings, got %q", direct)
	}

	// 4. Shared proxy / shared exit IP concurrent running profile check
	livePID := os.Getpid()
	app.browserMgr.Profiles["profile-2"] = &BrowserProfile{
		ProfileId:   "profile-2",
		ProfileName: "US Account 2",
		ProxyId:     "proxy-us",
		ProxyConfig: proxies[0].ProxyConfig,
		Running:     true,
		Pid:         livePID,
	}
	app.browserMgr.Profiles["profile-3"] = &BrowserProfile{
		ProfileId:   "profile-3",
		ProfileName: "US Account 3",
		ProxyId:     "proxy-us-2",
		ProxyConfig: proxies[1].ProxyConfig,
		Running:     true,
		Pid:         livePID,
	}

	overlap := app.evaluateBrowserStartConsistency(
		target,
		[]string{"--lang=en-US", "--timezone=America/Los_Angeles"},
		"http://127.0.0.1:18080",
		"proxy-us",
		proxies[0].ProxyConfig,
		proxies,
	)
	if !strings.Contains(overlap, "US Account 2") || !strings.Contains(overlap, "共用同一代理节点") {
		t.Fatalf("expected same-node warning for US Account 2, got %q", overlap)
	}
	if !strings.Contains(overlap, "US Account 3") || !strings.Contains(overlap, "203.0.113.10") {
		t.Fatalf("expected same-exit-IP warning for US Account 3, got %q", overlap)
	}

	// 5. Force-direct running peer (--no-proxy-server or direct://) should NOT falsely trigger shared-proxy overlap
	app.browserMgr.Profiles["profile-4"] = &BrowserProfile{
		ProfileId:      "profile-4",
		ProfileName:    "US Direct Override",
		ProxyId:        "proxy-us",
		ProxyConfig:    proxies[0].ProxyConfig,
		Running:        true,
		Pid:            livePID,
		LastLaunchArgs: []string{"--no-proxy-server"},
	}
	overlapWithDirectPeer := app.evaluateBrowserStartConsistency(
		target,
		[]string{"--lang=en-US", "--timezone=America/Los_Angeles"},
		"http://127.0.0.1:18080",
		"proxy-us",
		proxies[0].ProxyConfig,
		proxies,
	)
	if strings.Contains(overlapWithDirectPeer, "US Direct Override") {
		t.Fatalf("expected force-direct running peer not to trigger shared-proxy warning, got %q", overlapWithDirectPeer)
	}

	// 6. Stale IP health record must NOT trigger geo mismatch warning
	staleBytes, err := json.Marshal(ProxyIPHealthResult{
		ProxyId:   "proxy-stale",
		Ok:        true,
		IP:        "198.51.100.1",
		Country:   "United States",
		UpdatedAt: time.Now().Add(-2 * time.Hour).UTC().Format(time.RFC3339),
		RawData: map[string]interface{}{
			"countryCode": "US",
			"timezone":    "America/New_York",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	staleProxies := []BrowserProxy{{
		ProxyId:          "proxy-stale",
		ProxyConfig:      "http://198.51.100.1:8080",
		LastIPHealthJSON: string(staleBytes),
	}}
	staleWarning := app.evaluateBrowserStartConsistency(
		&BrowserProfile{ProfileId: "p-stale", ProfileName: "Stale", ProxyId: "proxy-stale"},
		[]string{"--lang=ja-JP", "--timezone=Asia/Tokyo"},
		"http://127.0.0.1:18080",
		"proxy-stale",
		staleProxies[0].ProxyConfig,
		staleProxies,
	)
	if strings.Contains(staleWarning, "不匹配") {
		t.Fatalf("expected stale health cache not to emit mismatch warning, got %q", staleWarning)
	}
}

func TestBrowserProfileBatchCheckConsistencyReportsRisksAndOk(t *testing.T) {
	freshUpdatedAt := time.Now().UTC().Format(time.RFC3339)
	healthBytes, err := json.Marshal(ProxyIPHealthResult{
		ProxyId:   "proxy-us",
		Ok:        true,
		IP:        "203.0.113.10",
		Country:   "United States",
		UpdatedAt: freshUpdatedAt,
		RawData: map[string]interface{}{
			"countryCode": "US",
			"timezone":    "America/Los_Angeles",
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.config.Browser.Proxies = []BrowserProxy{
		{
			ProxyId:          "proxy-us",
			ProxyName:        "US-1",
			ProxyConfig:      "http://203.0.113.10:8080",
			LastIPHealthJSON: string(healthBytes),
		},
	}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	app.browserMgr.Profiles["p-direct"] = &BrowserProfile{
		ProfileId:       "p-direct",
		ProfileName:     "Direct",
		ProxyId:         "__direct__",
		ProxyConfig:     "direct://",
		FingerprintArgs: []string{"--lang=zh-CN"},
	}
	app.browserMgr.Profiles["p-risk"] = &BrowserProfile{
		ProfileId:       "p-risk",
		ProfileName:     "Risk US",
		ProxyId:         "proxy-us",
		ProxyConfig:     "http://203.0.113.10:8080",
		FingerprintArgs: []string{"--lang=zh-CN", "--timezone=Asia/Shanghai"},
	}
	app.browserMgr.Profiles["p-overlap"] = &BrowserProfile{
		ProfileId:       "p-overlap",
		ProfileName:     "Overlap US",
		ProxyId:         "proxy-us",
		ProxyConfig:     "http://203.0.113.10:8080",
		FingerprintArgs: []string{"--lang=en-US", "--timezone=America/Los_Angeles"},
	}

	reports, err := app.BrowserProfileBatchCheckConsistency([]string{"p-direct", "p-risk", "p-overlap"})
	if err != nil {
		t.Fatalf("BrowserProfileBatchCheckConsistency failed: %v", err)
	}
	if len(reports) != 3 {
		t.Fatalf("reports len = %d, want 3", len(reports))
	}
	if reports[0].Level != "ok" || len(reports[0].Issues) != 0 {
		t.Fatalf("direct profile report = %+v, want ok", reports[0])
	}
	if reports[1].Level != "warn" || len(reports[1].Issues) == 0 {
		t.Fatalf("risk profile report = %+v, want warn with issues", reports[1])
	}
	if reports[2].Level != "warn" || !strings.Contains(strings.Join(reports[2].Issues, ";"), "Risk US") {
		t.Fatalf("overlap profile report = %+v, want static shared proxy overlap with Risk US", reports[2])
	}
}
