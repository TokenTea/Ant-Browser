package backend

import (
	"encoding/base64"
	"strings"
	"testing"
)

func TestNormalizeClashSubscriptionContentSupportsSocks5hURIs(t *testing.T) {
	rawList := strings.Join([]string{
		"socks5h://127.0.0.1:1080",
		"SOCKS5H://alice:s3cr3t@ep.example.com:6616#US-Exit",
		"socks5://bob:pwd@hk.example.com:1081#HK-Exit",
	}, "\n")

	for _, tc := range []struct {
		name string
		body []byte
	}{
		{name: "plaintext", body: []byte(rawList)},
		{name: "base64", body: []byte(base64.StdEncoding.EncodeToString([]byte(rawList)))},
	} {
		t.Run(tc.name, func(t *testing.T) {
			content, payload, err := normalizeClashSubscriptionContent(tc.body)
			if err != nil {
				t.Fatalf("normalizeClashSubscriptionContent failed: %v", err)
			}
			if strings.Contains(strings.ToLower(content), "socks5h") {
				t.Fatalf("normalized YAML must not retain socks5h: %s", content)
			}
			nodes := parseClashNodes(payload)
			if len(nodes) != 3 {
				t.Fatalf("len(nodes) = %d, want 3 (content=%s)", len(nodes), content)
			}
			for i, node := range nodes {
				if got := getMapString(node.Fields, "type"); got != "socks5" {
					t.Fatalf("node[%d].type = %q, want socks5", i, got)
				}
				if udp, ok := node.Fields["udp"].(bool); !ok || !udp {
					t.Fatalf("node[%d].udp = %#v, want true", i, node.Fields["udp"])
				}
			}
			if nodes[0].Name != "导入代理 1" {
				t.Fatalf("node[0].Name = %q, want 导入代理 1", nodes[0].Name)
			}
			if nodes[1].Name != "US-Exit" || getMapString(nodes[1].Fields, "username") != "alice" || getMapString(nodes[1].Fields, "password") != "s3cr3t" {
				t.Fatalf("unexpected node[1]: %#v", nodes[1])
			}
			if nodes[2].Name != "HK-Exit" || getMapString(nodes[2].Fields, "username") != "bob" || getMapString(nodes[2].Fields, "password") != "pwd" {
				t.Fatalf("unexpected node[2]: %#v", nodes[2])
			}
		})
	}
}

func TestProxyURIToClashNodeRejectsInvalidSocks5hPort(t *testing.T) {
	if _, ok := proxyURIToClashNode("socks5h://127.0.0.1:70000", 0); ok {
		t.Fatal("expected out-of-range port to be rejected")
	}
	if _, ok := proxyURIToClashNode("socks5h://127.0.0.1:0", 0); ok {
		t.Fatal("expected zero port to be rejected")
	}
}

func TestParseClashNodesAndEndpointNormalizeSocks5h(t *testing.T) {
	payload := map[string]interface{}{
		"proxies": []interface{}{
			map[string]interface{}{
				"name":   "Remote-S5H",
				"type":   "SOCKS5H",
				"server": "ep.example.com",
				"port":   1080,
			},
		},
	}
	nodes := parseClashNodes(payload)
	if len(nodes) != 1 {
		t.Fatalf("len(nodes) = %d, want 1", len(nodes))
	}
	if got := getMapString(nodes[0].Fields, "type"); got != "socks5" {
		t.Fatalf("parseClashNodes type = %q, want socks5", got)
	}

	endpoint := clashNodeEndpoint("- name: Remote-S5H\n  type: socks5h\n  server: ep.example.com\n  port: 1080\n")
	if endpoint != "ep.example.com:1080:socks5" {
		t.Fatalf("clashNodeEndpoint = %q, want ep.example.com:1080:socks5", endpoint)
	}
}
