package proxy

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"ant-chrome/backend/internal/config"
)

func resolveTestMihomoBinary(t *testing.T) string {
	t.Helper()
	abs, err := filepath.Abs(filepath.Join("..", "..", "..", "bin", "mihomo.exe"))
	if err != nil {
		t.Fatalf("resolve mihomo path: %v", err)
	}
	if _, err := os.Stat(abs); err != nil {
		t.Skipf("bin/mihomo.exe not present (%s): %v", abs, err)
	}
	return abs
}

// startMockHTTPProxy starts a local HTTP CONNECT / GET proxy server for end-to-end single-process Mihomo verification.
func startMockHTTPProxy(t *testing.T, expectedUser, expectedPass string, hitCounter *atomic.Int32) string {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if expectedUser != "" {
			auth := r.Header.Get("Proxy-Authorization")
			if auth == "" {
				w.Header().Set("Proxy-Authenticate", `Basic realm="mock"`)
				w.WriteHeader(http.StatusProxyAuthRequired)
				return
			}
		}
		if hitCounter != nil {
			hitCounter.Add(1)
		}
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
	t.Cleanup(srv.Close)
	u, _ := url.Parse(srv.URL)
	if expectedUser != "" {
		u.User = url.UserPassword(expectedUser, expectedPass)
	}
	return u.String()
}

func TestMihomoManagerSingleProcessMultiListenerAndChainAndSpeedTest(t *testing.T) {
	mihomoPath := resolveTestMihomoBinary(t)

	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/generate_204" {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ant-browser-ok"))
	}))
	t.Cleanup(target.Close)

	var hop1Hits, hop2Hits atomic.Int32
	upstream1 := startMockHTTPProxy(t, "u1", "p1", &hop1Hits)
	upstream2 := startMockHTTPProxy(t, "u2", "p2", &hop2Hits)

	root := t.TempDir()
	cfg := config.DefaultConfig()
	cfg.Browser.UserDataRoot = filepath.Join(root, "data")
	cfg.Browser.MihomoBinaryPath = mihomoPath

	mgr := NewMihomoManager(cfg, root)
	t.Cleanup(mgr.StopAll)

	proxies := []config.BrowserProxy{
		{ProxyId: "n1", ProxyName: "Node 1", ProxyConfig: upstream1},
		{ProxyId: "n2", ProxyName: "Node 2", ProxyConfig: upstream2},
		{ProxyId: "chain1", ProxyName: "Chain 1->2", ProxyConfig: "chain://n1,n2"},
	}

	// 1. Acquire listener for authenticated single node n1
	addr1, key1, err := mgr.AcquireBridge("", proxies, "n1")
	if err != nil {
		t.Fatalf("AcquireBridge n1 error: %v", err)
	}
	pidAfterFirst := mgr.proc.pid
	if pidAfterFirst <= 0 {
		t.Fatalf("invalid mihomo PID: %d", pidAfterFirst)
	}

	// 2. Acquire listener for multi-hop chain://n1,n2 on the SAME mihomo.exe process via hot-reload
	addrChain, keyChain, err := mgr.AcquireBridge("", proxies, "chain1")
	if err != nil {
		t.Fatalf("AcquireBridge chain1 error: %v", err)
	}
	if addrChain == addr1 {
		t.Fatalf("expected distinct local listener ports for n1 and chain1, got both %s", addr1)
	}
	if mgr.proc.pid != pidAfterFirst {
		t.Fatalf("expected single mihomo.exe PID %d, but respawned PID %d", pidAfterFirst, mgr.proc.pid)
	}

	// Verify both listeners forward real HTTP traffic while coexisting
	client1, err := buildHTTPProxyClient(addr1, 5*time.Second)
	if err != nil {
		t.Fatalf("build client1 error: %v", err)
	}
	resp1, err := client1.Get(target.URL)
	if err != nil {
		t.Fatalf("GET via listener 1 failed: %v", err)
	}
	body1, _ := io.ReadAll(resp1.Body)
	_ = resp1.Body.Close()
	if string(body1) != "ant-browser-ok" {
		t.Fatalf("unexpected body1: %q", string(body1))
	}

	hop1Hits.Store(0)
	hop2Hits.Store(0)
	clientChain, err := buildHTTPProxyClient(addrChain, 5*time.Second)
	if err != nil {
		t.Fatalf("build clientChain error: %v", err)
	}
	respChain, err := clientChain.Get(target.URL)
	if err != nil {
		t.Fatalf("GET via chain listener failed: %v", err)
	}
	bodyChain, _ := io.ReadAll(respChain.Body)
	_ = respChain.Body.Close()
	if string(bodyChain) != "ant-browser-ok" {
		t.Fatalf("unexpected bodyChain: %q", string(bodyChain))
	}
	if hop1Hits.Load() < 1 || hop2Hits.Load() < 1 {
		t.Fatalf("expected traffic to traverse both hops (hop1=%d, hop2=%d)", hop1Hits.Load(), hop2Hits.Load())
	}

	// 3. Batch delay test on single nodes + chain simultaneously using single reload
	batchRes := BatchSpeedTest(
		context.Background(),
		[]string{"n1", "n2", "chain1"},
		proxies,
		mgr,
		&SpeedTestConfig{Timeout: 5 * time.Second, URLs: []string{target.URL + "/generate_204"}},
		3,
	)
	for _, id := range []string{"n1", "n2", "chain1"} {
		res, ok := batchRes[id]
		if !ok || !res.Ok {
			t.Fatalf("batch speed test failed for %s: %+v", id, res)
		}
		if res.Engine != ProxyKernelMihomo {
			t.Fatalf("engine for %s = %q, want mihomo", id, res.Engine)
		}
	}
	if mgr.proc.pid != pidAfterFirst {
		t.Fatalf("expected batch delay to reuse PID %d, got %d", pidAfterFirst, mgr.proc.pid)
	}

	// Release n1 listener and verify chain1 stays alive and working!
	mgr.ReleaseBridge(key1)
	mgr.ReclaimBridgeIfIdle(key1)

	respChain2, err := clientChain.Get(target.URL)
	if err != nil {
		t.Fatalf("chain1 broke after releasing n1: %v", err)
	}
	_ = respChain2.Body.Close()
	mgr.ReleaseBridge(keyChain)
	mgr.ReclaimBridgeIfIdle(keyChain)

	// Diagnostic sanity check
	diag := BuildProxyDiagnostic("", proxies, "chain1", BuildDiagnosticOptions{MihomoMgr: mgr, Config: cfg})
	if !diag.Ok || diag.Engine != ProxyKernelMihomo || len(diag.Outbounds) != 2 {
		t.Fatalf("unexpected chain diagnostic: %+v", diag)
	}
	if !strings.Contains(diag.RawConfigMasked, "chain://") {
		t.Fatalf("expected masked chain config in diagnostic, got %q", diag.RawConfigMasked)
	}
}
