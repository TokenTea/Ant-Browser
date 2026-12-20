package proxy

import (
	"strings"
	"testing"
)

func TestFormatProxyError(t *testing.T) {
	if got := FormatProxyError("   "); got != "" {
		t.Fatalf("FormatProxyError(empty) = %q, want empty", got)
	}

	cases := []struct {
		name     string
		raw      string
		wantHint string
		wantRaw  string
	}{
		{
			name:     "mihomo generic delay error",
			raw:      "An error occurred in the delay test",
			wantHint: "测速连接失败",
			wantRaw:  "An error occurred in the delay test",
		},
		{
			name:     "timeout preserves raw context deadline exceeded",
			raw:      `Get "https://cp.cloudflare.com": context deadline exceeded`,
			wantHint: "连接超时",
			wantRaw:  "context deadline exceeded",
		},
		{
			name:     "unsupported preserves raw english error",
			raw:      "unsupported proxy protocol",
			wantHint: "不支持",
			wantRaw:  "unsupported proxy protocol",
		},
		{
			name:     "refused preserves raw connection refused",
			raw:      "dial tcp 127.0.0.1:10808: connectex: connection refused",
			wantHint: "连接被目标拒绝",
			wantRaw:  "dial tcp 127.0.0.1:10808: connectex: connection refused",
		},
		{
			name:     "dns preserves raw no such host",
			raw:      "dial tcp: lookup bad.example.invalid: no such host",
			wantHint: "域名解析失败",
			wantRaw:  "dial tcp: lookup bad.example.invalid: no such host",
		},
		{
			name:     "tls preserves raw x509 error",
			raw:      "tls: failed to verify certificate: x509: certificate signed by unknown authority",
			wantHint: "TLS 握手失败",
			wantRaw:  "x509: certificate signed by unknown authority",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := FormatProxyError(tc.raw)
			if !strings.Contains(got, tc.wantHint) {
				t.Fatalf("FormatProxyError(%q) = %q, missing hint %q", tc.raw, got, tc.wantHint)
			}
			if !strings.Contains(got, tc.wantRaw) {
				t.Fatalf("FormatProxyError(%q) = %q, lost raw error %q", tc.raw, got, tc.wantRaw)
			}
		})
	}

	masked := FormatProxyError(`http: proxyconnect tcp: dial http://alice:supersecret@127.0.0.1:8080: read error`)
	if strings.Contains(masked, "supersecret") {
		t.Fatalf("FormatProxyError leaked password: %q", masked)
	}
	if !strings.Contains(masked, "proxyconnect tcp") {
		t.Fatalf("FormatProxyError lost raw proxyconnect error: %q", masked)
	}

	cleanedFallback := FormatProxyError(`probe_12_0 握手异常 (source=ip_health, parser=ipapi)`)
	if strings.Contains(cleanedFallback, "probe_12_0") || strings.Contains(cleanedFallback, "parser=") {
		t.Fatalf("FormatProxyError leaked internal tokens: %q", cleanedFallback)
	}
}
