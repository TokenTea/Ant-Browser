package proxy

import (
	"encoding/base64"
	"strings"
	"testing"

	"ant-chrome/backend/internal/config"
)

func TestParseChainHopIDsAndValidation(t *testing.T) {
	hops, err := ParseChainHopIDs("chain://hk-1, jp-2 , us-3")
	if err != nil {
		t.Fatalf("ParseChainHopIDs unexpected error: %v", err)
	}
	if len(hops) != 3 || hops[0] != "hk-1" || hops[1] != "jp-2" || hops[2] != "us-3" {
		t.Fatalf("unexpected hops: %#v", hops)
	}

	if _, err := ParseChainHopIDs("chain://only-one"); err == nil {
		t.Fatal("expected error for single-hop chain")
	}
	if _, err := ParseChainHopIDs("chain://p1,p1"); err == nil {
		t.Fatal("expected error for duplicate hop")
	}
}

func TestBuildMihomoProxiesForChainSetsDialerProxy(t *testing.T) {
	proxies := []config.BrowserProxy{
		{
			ProxyId:     "hop1",
			ProxyName:   "HK Entry",
			ProxyConfig: "vless://11111111-1111-1111-1111-111111111111@hk.example.com:443?security=reality&sni=www.bing.com&fp=chrome&pbk=pub123&sid=abcd&flow=xtls-rprx-vision",
		},
		{
			ProxyId:     "hop2",
			ProxyName:   "US Exit",
			ProxyConfig: "socks5://user:pass@us.example.com:1080",
		},
	}

	entry, mappings, proto, err := BuildMihomoProxiesForTarget("slot01", "chain://hop1,hop2", proxies, "")
	if err != nil {
		t.Fatalf("BuildMihomoProxiesForTarget error: %v", err)
	}
	if proto != "chain" {
		t.Fatalf("proto = %q, want chain", proto)
	}
	if len(mappings) != 2 {
		t.Fatalf("len(mappings) = %d, want 2", len(mappings))
	}
	if _, hasDialer := mappings[0]["dialer-proxy"]; hasDialer {
		t.Fatalf("hop 0 must not have dialer-proxy: %#v", mappings[0])
	}
	if mappings[1]["dialer-proxy"] != mappings[0]["name"] {
		t.Fatalf("hop 1 dialer-proxy = %v, want %v", mappings[1]["dialer-proxy"], mappings[0]["name"])
	}
	if entry != mappings[1]["name"] {
		t.Fatalf("entry = %q, want %v", entry, mappings[1]["name"])
	}
}

func TestResolveChainHopsRejectsMissingDirectAndNestedChain(t *testing.T) {
	proxies := []config.BrowserProxy{
		{ProxyId: "__direct__", ProxyName: "Direct", ProxyConfig: "direct://"},
		{ProxyId: "n1", ProxyName: "Node 1", ProxyConfig: "http://user:pass@1.1.1.1:8080"},
		{ProxyId: "c1", ProxyName: "Nested", ProxyConfig: "chain://n1,__direct__"},
	}

	if _, err := ResolveChainHops("chain://n1,missing", proxies); err == nil {
		t.Fatal("expected error for missing hop")
	}
	if _, err := ResolveChainHops("chain://n1,__direct__", proxies); err == nil {
		t.Fatal("expected error for direct hop")
	}
	if _, err := ResolveChainHops("chain://n1,c1", proxies); err == nil {
		t.Fatal("expected error for nested chain hop")
	}
}

func TestPureGoProtocolMappingsWithoutMihomoLib(t *testing.T) {
	vmessJSON := `{"add":"vmess.example.com","aid":"0","id":"00000000-0000-0000-0000-000000000001","net":"ws","path":"/ws","host":"cdn.example.com","port":"443","ps":"vm","tls":"tls","sni":"sni.example.com"}`
	cases := []struct {
		name     string
		cfg      string
		wantType string
	}{
		{"http", "https://user:pass@http.example.com:8443", "http"},
		{"socks5", "socks5://u:p@socks.example.com:1080", "socks5"},
		{"socks5h", "SOCKS5H://u:p@socks-h.example.com:1081", "socks5"},
		{"clash-socks5h", "- name: s5h\n  type: socks5h\n  server: yaml-h.example.com\n  port: 1082", "socks5"},
		{"ss", "ss://YWVzLTEyOC1nY206cGFzc3dvcmQ=@ss.example.com:8388?plugin=obfs-local%3Bobfs%3Dtls%3Bobfs-host%3Dcdn.example.com", "ss"},
		{"vmess", "vmess://" + base64.StdEncoding.EncodeToString([]byte(vmessJSON)), "vmess"},
		{"vless-reality", "vless://00000000-0000-0000-0000-000000000001@vless.example.com:443?security=reality&pbk=pub&sid=1234&fp=chrome&sni=example.com&flow=xtls-rprx-vision", "vless"},
		{"trojan", "trojan://pass123@trojan.example.com:443?sni=t.example.com&type=grpc&servicename=grpc_svc", "trojan"},
		{"hysteria2", "hysteria2://pass@hy2.example.com:443?sni=hy.example.com&insecure=1&mport=443-445", "hysteria2"},
		{"tuic", "tuic://00000000-0000-0000-0000-000000000001:pass@tuic.example.com:443?sni=t.example.com&alpn=h3", "tuic"},
		{"anytls", "anytls://pass@any.example.com:443?sni=a.example.com&insecure=1", "anytls"},
		{"clash-yaml", "- name: wg\n  type: wireguard\n  server: wg.example.com\n  port: 51820\n  ip: 172.16.0.2\n  private-key: priv\n  public-key: pub", "wireguard"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ok, msg := ValidateProxyConfig(tc.cfg, nil, "")
			if !ok {
				t.Fatalf("ValidateProxyConfig failed: %s", msg)
			}
			m, err := proxyConfigToMapping(tc.cfg)
			if err != nil {
				t.Fatalf("proxyConfigToMapping error: %v", err)
			}
			if got := strings.ToLower(getMapString(m, "type")); got != tc.wantType {
				t.Fatalf("type = %q, want %q (map=%#v)", got, tc.wantType, m)
			}
			if tc.name == "socks5h" || tc.name == "clash-socks5h" {
				if proto := DetectProxyProtocol(tc.cfg); proto != "socks5" {
					t.Fatalf("DetectProxyProtocol(%q) = %q, want socks5", tc.cfg, proto)
				}
			}
			if tc.name == "socks5h" {
				if !getMapBool(m, "udp") {
					t.Fatalf("expected udp=true for socks5h URI mapping: %#v", m)
				}
				endpoint, epErr := ProxyEndpoint(tc.cfg)
				if epErr != nil || endpoint != "socks-h.example.com:1081" {
					t.Fatalf("ProxyEndpoint(%q) = (%q, %v), want (socks-h.example.com:1081, nil)", tc.cfg, endpoint, epErr)
				}
			}
		})
	}
}
