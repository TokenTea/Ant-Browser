package browser

import (
	"encoding/base64"
	"strings"
	"testing"
)

func TestMaskProxyConfigForDisplay(t *testing.T) {
	vmessPayload := base64.StdEncoding.EncodeToString([]byte(`{"v":"2","ps":"HK","add":"198.51.100.2","port":"443","id":"11111111-2222-3333-4444-555555555555"}`))
	ssPayload := base64.StdEncoding.EncodeToString([]byte(`aes-256-gcm:my-ss-secret@203.0.113.5:8388`))
	ssrPayload := base64.RawURLEncoding.EncodeToString([]byte(`203.0.113.9:8389:origin:aes-256-cfb:plain:cGFzc3dvcmQ`))

	cases := []struct {
		name      string
		raw       string
		want      string
		forbidden []string
	}{
		{
			name: "http userinfo",
			raw:  "http://alice:supersecret@198.51.100.10:8080",
			want: "http://alice:***@198.51.100.10:8080",
			forbidden: []string{"supersecret"},
		},
		{
			name: "socks5 userinfo",
			raw:  "socks5://bob:topsecret@1.2.3.4:1080",
			want: "socks5://bob:***@1.2.3.4:1080",
			forbidden: []string{"topsecret"},
		},
		{
			name: "vless uuid",
			raw:  "vless://11111111-2222-3333-4444-555555555555@vless.example.com:443?security=tls&sni=cdn.example.com#Node1",
			want: "vless://***@vless.example.com:443",
			forbidden: []string{"11111111-2222-3333-4444-555555555555"},
		},
		{
			name: "trojan password",
			raw:  "trojan://trojanpass123@trojan.example.com:443?sni=trojan.example.com",
			want: "trojan://***@trojan.example.com:443",
			forbidden: []string{"trojanpass123"},
		},
		{
			name: "hysteria2 password",
			raw:  "hysteria2://hy2secret@hy2.example.com:8443?obfs=salamander&obfs-password=obfspass",
			want: "hysteria2://***@hy2.example.com:8443",
			forbidden: []string{"hy2secret", "obfspass"},
		},
		{
			name: "vmess base64",
			raw:  "vmess://" + vmessPayload,
			want: "vmess://198.51.100.2:443",
			forbidden: []string{"11111111-2222-3333-4444-555555555555"},
		},
		{
			name: "ss base64",
			raw:  "ss://" + ssPayload + "#SG",
			want: "ss://***@203.0.113.5:8388",
			forbidden: []string{"my-ss-secret"},
		},
		{
			name: "ssr base64",
			raw:  "ssr://" + ssrPayload,
			want: "ssr://203.0.113.9:8389",
			forbidden: []string{"cGFzc3dvcmQ"},
		},
		{
			name: "clash yaml",
			raw:  "name: US\ntype: vless\nserver: 192.0.2.10\nport: 443\nuuid: secret-uuid-999\npassword: hidden-pass\n",
			want: "vless://192.0.2.10:443",
			forbidden: []string{"secret-uuid-999", "hidden-pass"},
		},
		{
			name: "singbox json",
			raw:  `{"type":"trojan","server":"192.0.2.11","server_port":443,"password":"json-password"}`,
			want: "trojan://192.0.2.11:443",
			forbidden: []string{"json-password"},
		},
		{
			name: "chain",
			raw:  "chain://hop1,hop2",
			want: "chain://hop1,hop2",
		},
		{
			name: "direct",
			raw:  "direct://",
			want: "direct://",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := MaskProxyConfigForDisplay(tc.raw)
			if got != tc.want {
				t.Fatalf("MaskProxyConfigForDisplay() = %q, want %q", got, tc.want)
			}
			for _, secret := range tc.forbidden {
				if strings.Contains(got, secret) {
					t.Fatalf("masked output leaked secret %q: %q", secret, got)
				}
			}
		})
	}
}

func TestFormatProfileProxySummary(t *testing.T) {
	if got := FormatProfileProxySummary(&Profile{ProxyMode: ProxyModeDynamic, ProxyGroupName: ""}); got != "动态代理 · 默认池随机" {
		t.Fatalf("dynamic default summary = %q", got)
	}
	if got := FormatProfileProxySummary(&Profile{ProxyMode: ProxyModeDynamic, ProxyGroupName: "US-Pool"}); got != "动态代理 · US-Pool" {
		t.Fatalf("dynamic group summary = %q", got)
	}
	if got := FormatProfileProxySummary(&Profile{ProxyMode: ProxyModeFixed, ProxyId: directProxyID, ProxyConfig: "direct://"}); got != "直连（不走代理）" {
		t.Fatalf("direct summary = %q", got)
	}
	got := FormatProfileProxySummary(&Profile{
		ProxyMode:     ProxyModeFixed,
		ProxyId:       "p1",
		ProxyBindName: "Tokyo-1",
		ProxyConfig:   "socks5://user:pass123@198.51.100.20:1080",
	})
	if strings.Contains(got, "pass123") || !strings.Contains(got, "Tokyo-1") || !strings.Contains(got, "socks5://user:***@198.51.100.20:1080") {
		t.Fatalf("fixed proxy summary = %q", got)
	}
}

func TestMaskProxyConfigForDisplayEdgeInputs(t *testing.T) {
	vmessRawPayload := base64.RawStdEncoding.EncodeToString([]byte(`{"v":"2","ps":"US","add":"198.51.100.2","port":443,"id":"vmess-secret-uuid"}`))

	cases := []struct {
		name      string
		raw       string
		want      string
		forbidden []string
	}{
		{
			name:      "ipv6 http userinfo",
			raw:       "http://alice:ipv6secret@[2001:db8::1]:8080",
			want:      "http://alice:***@[2001:db8::1]:8080",
			forbidden: []string{"ipv6secret"},
		},
		{
			name:      "ipv6 vless",
			raw:       "vless://ipv6-secret-uuid@[::1]:443?security=tls&sni=example.com#v6",
			want:      "vless://***@[::1]:443",
			forbidden: []string{"ipv6-secret-uuid"},
		},
		{
			name:      "ipv6 ss",
			raw:       "ss://" + base64.RawURLEncoding.EncodeToString([]byte("aes-256-gcm:ss-ipv6-secret")) + "@[2001:db8::1]:8388?plugin=obfs#tag",
			want:      "ss://***@[2001:db8::1]:8388",
			forbidden: []string{"ss-ipv6-secret"},
		},
		{
			name:      "url encoded credentials",
			raw:       "http://user%40corp:p%40ss%3A123@198.51.100.1:8080?token=qsecret",
			want:      "http://user@corp:***@198.51.100.1:8080",
			forbidden: []string{"p@ss:123", "p%40ss%3A123", "qsecret"},
		},
		{
			name:      "malformed percent escape password",
			raw:       "http://user:100%pass@198.51.100.1:8080",
			want:      "http://***",
			forbidden: []string{"100%pass"},
		},
		{
			name:      "query param credentials",
			raw:       "https://proxy.example.com:443?password=qpass&token=qtok#frag",
			want:      "https://proxy.example.com:443",
			forbidden: []string{"qpass", "qtok"},
		},
		{
			name:      "vmess unpadded base64 with query",
			raw:       "vmess://" + vmessRawPayload + "?remarks=test#node",
			want:      "vmess://198.51.100.2:443",
			forbidden: []string{"vmess-secret-uuid"},
		},
		{
			name:      "multiline clash proxies yaml",
			raw:       "proxies:\n  - name: Node1\n    type: vless\n    server: 192.0.2.10\n    port: 443\n    uuid: clash-secret-uuid\n    ws-opts:\n      headers:\n        Host: cdn.example.com\n",
			want:      "vless://192.0.2.10:443",
			forbidden: []string{"clash-secret-uuid"},
		},
		{
			name:      "single line json using host field",
			raw:       `{"type":"trojan","host":"192.0.2.12","port":443,"password":"json-host-secret"}`,
			forbidden: []string{"json-host-secret"},
		},
		{
			name:      "single line json array",
			raw:       `[{"type":"trojan","server":"192.0.2.13","port":443,"password":"json-array-secret"}]`,
			forbidden: []string{"json-array-secret"},
		},
		{
			name:      "multiline top level yaml sequence starting with password",
			raw:       "- password: yaml-seq-secret\n  type: trojan\n  server: 192.0.2.14\n  port: 443\n",
			forbidden: []string{"yaml-seq-secret"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := MaskProxyConfigForDisplay(tc.raw)
			if tc.want != "" && got != tc.want {
				t.Fatalf("MaskProxyConfigForDisplay() = %q, want %q", got, tc.want)
			}
			for _, secret := range tc.forbidden {
				if strings.Contains(got, secret) {
					t.Fatalf("masked output leaked secret %q: %q", secret, got)
				}
			}
		})
	}
}
