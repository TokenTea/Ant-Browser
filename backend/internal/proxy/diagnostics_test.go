package proxy

import (
	"strings"
	"testing"
)

func TestFormatProxyError(t *testing.T) {
	cases := []struct {
		name string
		raw  string
		want string
	}{
		{name: "empty", raw: "   ", want: ""},
		{name: "mihomo generic delay error", raw: "An error occurred in the delay test", want: "测速连接失败（节点不可达、握手失败或认证异常）"},
		{name: "timeout keeps 超时", raw: `Get "https://cp.cloudflare.com": context deadline exceeded`, want: "连接超时（请检查节点可用性或代理链路）"},
		{name: "unsupported keeps 不支持", raw: "unsupported proxy protocol", want: "当前代理协议不支持"},
		{name: "refused", raw: "dial tcp 127.0.0.1:10808: connectex: connection refused", want: "连接被目标拒绝（请检查代理地址与端口是否已启动）"},
		{name: "dns", raw: "dial tcp: lookup bad.example.invalid: no such host", want: "域名解析失败（请检查服务器地址或 DNS）"},
		{name: "tls", raw: "tls: failed to verify certificate: x509: certificate signed by unknown authority", want: "TLS 握手失败（请检查证书、SNI 或伪装配置）"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := FormatProxyError(tc.raw); got != tc.want {
				t.Fatalf("FormatProxyError(%q) = %q, want %q", tc.raw, got, tc.want)
			}
		})
	}

	masked := FormatProxyError(`http: proxyconnect tcp: dial http://alice:supersecret@127.0.0.1:8080: read error`)
	if strings.Contains(masked, "supersecret") {
		t.Fatalf("FormatProxyError leaked password: %q", masked)
	}

	cleanedFallback := FormatProxyError(`probe_12_0 握手异常 (source=ip_health, parser=ipapi)`)
	if strings.Contains(cleanedFallback, "probe_12_0") || strings.Contains(cleanedFallback, "parser=") {
		t.Fatalf("FormatProxyError leaked internal tokens: %q", cleanedFallback)
	}
}
