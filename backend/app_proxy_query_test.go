package backend

import (
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/proxy"
	"strings"
	"testing"
)

func TestResolveProxyConfigForAppPrefersExplicitConfig(t *testing.T) {
	proxyID := "proxy-1"
	got := resolveProxyConfigForApp(
		"http://temporary.example.com:8080",
		[]BrowserProxy{{ProxyId: proxyID, ProxyConfig: "http://saved.example.com:8080"}},
		proxyID,
	)
	if got != "http://temporary.example.com:8080" {
		t.Fatalf("resolveProxyConfigForApp = %q, want explicit config", got)
	}
}

func TestTestProxyConnectivityRoutesThroughBatchSpeedTest(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()

	direct := app.TestProxyConnectivity("profile-1", "direct://")
	if direct.Ok || direct.LatencyMs != -1 || direct.Engine != "direct" || direct.TestedAt == "" || direct.Error == "" {
		t.Fatalf("direct connectivity = %+v, want non-ok direct result with LatencyMs=-1, TestedAt, and Error", direct)
	}

	socks := app.TestProxyConnectivity("profile-2", "socks5://127.0.0.1:10808")
	if socks.Engine != proxy.ProxyKernelMihomo || socks.Ok {
		t.Fatalf("socks5 without mihomo should fail via mihomo path instead of tcp dial: %+v", socks)
	}
}

func TestMaskProxyConfigRedactsURIAndYAMLCredentials(t *testing.T) {
	uriMasked := proxy.MaskProxyConfig("socks5://user1:topsecret@example.com:1080")
	if strings.Contains(uriMasked, "topsecret") || !strings.Contains(uriMasked, "example.com:1080") {
		t.Fatalf("URI credentials not masked cleanly: %q", uriMasked)
	}

	yamlMasked := proxy.MaskProxyConfig("type: vless\nserver: 198.51.100.1\nport: 443\nuuid: secret-uuid-123\npassword: my-yaml-password")
	if strings.Contains(yamlMasked, "secret-uuid-123") || strings.Contains(yamlMasked, "my-yaml-password") {
		t.Fatalf("YAML credentials leaked in MaskProxyConfig: %q", yamlMasked)
	}
	if !strings.Contains(yamlMasked, "server: 198.51.100.1") {
		t.Fatalf("non-sensitive YAML field missing: %q", yamlMasked)
	}
}
