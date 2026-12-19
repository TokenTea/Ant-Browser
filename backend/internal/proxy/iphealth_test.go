package proxy

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"ant-chrome/backend/internal/config"
)

func TestParseIPHealthBodyRejectsJSONNull(t *testing.T) {
	for _, raw := range [][]byte{
		[]byte("null"),
		[]byte("  null \n"),
	} {
		got, err := parseIPHealthBody(raw, "")
		if err == nil {
			t.Fatalf("parseIPHealthBody(%q) = (%v, nil), want error", string(raw), got)
		}
		if got != nil {
			t.Fatalf("parseIPHealthBody(%q) map = %v, want nil", string(raw), got)
		}
	}
}

func TestParseIPHealthBodyValidJSONAndCloudflareTrace(t *testing.T) {
	jsonRes, err := parseIPHealthBody([]byte(`{"ip":"203.0.113.5","country":"United States"}`), "json")
	if err != nil {
		t.Fatalf("parseIPHealthBody json error: %v", err)
	}
	if mapString(jsonRes, "ip") != "203.0.113.5" {
		t.Fatalf("ip = %q, want 203.0.113.5", mapString(jsonRes, "ip"))
	}

	traceRes, err := parseIPHealthBody([]byte("fl=123\nip=203.0.113.9\nloc=US\n"), "cloudflare_trace")
	if err != nil {
		t.Fatalf("parseIPHealthBody cloudflare_trace error: %v", err)
	}
	if mapString(traceRes, "ip") != "203.0.113.9" || mapString(traceRes, "loc") != "US" {
		t.Fatalf("traceRes = %+v", traceRes)
	}
}

func TestFetchIPHealthInfoUsingBridgeHandlesNullJSONResponse(t *testing.T) {
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("null"))
	}))
	t.Cleanup(target.Close)

	var hits atomic.Int32
	proxyAddr := startMockHTTPProxy(t, "", "", &hits)
	proxies := []config.BrowserProxy{
		{ProxyId: "p1", ProxyName: "P1", ProxyConfig: proxyAddr},
	}

	meta, err := FetchIPHealthInfoUsingBridge(
		context.Background(),
		"p1",
		proxies,
		proxyAddr,
		nil,
		&IPHealthConfig{
			URL:     target.URL,
			Source:  "test_null",
			Parser:  "json",
			Timeout: 3 * time.Second,
		},
	)
	if err == nil {
		t.Fatalf("expected error on null JSON body, got nil (meta=%+v)", meta)
	}
	if !strings.Contains(err.Error(), "空 JSON 对象") {
		t.Fatalf("unexpected error: %v", err)
	}
	if meta["_source"] != "test_null" {
		t.Fatalf("meta[_source] = %v, want test_null", meta["_source"])
	}
}
