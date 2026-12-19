package proxy

import "testing"

func TestComputeBridgeKeyIncludesDNS(t *testing.T) {
	proxyConfig := "  vless://example.com:443  "
	key1 := ComputeBridgeKey(proxyConfig, "1.1.1.1")
	if key1 == "" {
		t.Fatal("bridge key is empty")
	}
	if key1 == ComputeBridgeKey(proxyConfig, "8.8.8.8") {
		t.Fatal("bridge key ignored DNS settings")
	}
	if key1 == ComputeBridgeKey(proxyConfig, "") {
		t.Fatal("bridge key ignored empty DNS vs configured DNS")
	}
}
