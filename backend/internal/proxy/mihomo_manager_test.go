package proxy

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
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

func TestRenderMihomoConfigYAMLIncludesNodeLevelDNS(t *testing.T) {
	slots := map[string]*MihomoListenerSlot{
		"slot-1": {
			Key:            "slot-1",
			ListenerName:   "ln_slot1",
			Port:           18081,
			EntryProxyName: "p_1",
			DNSServers:     "1.1.1.1\n8.8.8.8",
			ProxyMappings: []map[string]any{
				{"name": "p_1", "type": "http", "server": "127.0.0.1", "port": 8080},
			},
		},
	}

	raw, err := renderMihomoConfigYAML("127.0.0.1:9090", "sec", "", slots, nil)
	if err != nil {
		t.Fatalf("renderMihomoConfigYAML error: %v", err)
	}
	text := string(raw)
	for _, want := range []string{"enable: true", "ipv6: false", "1.1.1.1", "8.8.8.8"} {
		if !strings.Contains(text, want) {
			t.Fatalf("expected generated mihomo yaml to contain %q, got:\n%s", want, text)
		}
	}
}

func TestBuildSanitizedProxyProcessEnvStripsProxyVars(t *testing.T) {
	base := []string{
		"PATH=C:\\Windows\\System32",
		"HTTP_PROXY=http://127.0.0.1:7890",
		"https_proxy=http://127.0.0.1:7890",
		"ALL_PROXY=socks5://127.0.0.1:7891",
		"NO_PROXY=localhost",
		"ftp_proxy=http://127.0.0.1:7890",
		"SYSTEMROOT=C:\\Windows",
	}
	got := buildSanitizedProxyProcessEnv(base)
	if len(got) != 2 || got[0] != "PATH=C:\\Windows\\System32" || got[1] != "SYSTEMROOT=C:\\Windows" {
		t.Fatalf("buildSanitizedProxyProcessEnv = %v", got)
	}
}

func TestRequiresBridgeForUnauthenticatedStandardProxiesAndAutoRecover(t *testing.T) {
	if !RequiresBridge("http://127.0.0.1:8080", nil, "") {
		t.Fatal("expected unauthenticated HTTP proxy to require Mihomo bridge")
	}
	if !RequiresBridge("socks5://127.0.0.1:1080", nil, "") {
		t.Fatal("expected unauthenticated SOCKS5 proxy to require Mihomo bridge")
	}
	if RequiresBridge("direct://", nil, "") {
		t.Fatal("direct:// must not require Mihomo bridge")
	}

	mihomoPath := resolveTestMihomoBinary(t)
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("recovered-ok"))
	}))
	t.Cleanup(target.Close)

	var hits atomic.Int32
	upstream := startMockHTTPProxy(t, "", "", &hits)

	root := t.TempDir()
	cfg := config.DefaultConfig()
	cfg.Browser.UserDataRoot = filepath.Join(root, "data")
	cfg.Browser.MihomoBinaryPath = mihomoPath

	mgr := NewMihomoManager(cfg, root)
	t.Cleanup(mgr.StopAll)

	diedCh := make(chan string, 4)
	recoveredCh := make(chan []string, 4)
	mgr.OnBridgeDied = func(key string, err error) {
		diedCh <- key
	}
	mgr.OnBridgeRecovered = func(keys []string) {
		recoveredCh <- keys
	}

	proxies := []config.BrowserProxy{
		{ProxyId: "plain", ProxyName: "Plain HTTP", ProxyConfig: upstream},
	}
	addr, key, err := mgr.AcquireBridge("", proxies, "plain")
	if err != nil {
		t.Fatalf("AcquireBridge plain error: %v", err)
	}
	t.Cleanup(func() {
		mgr.ReleaseBridge(key)
	})

	client, err := buildHTTPProxyClient(addr, 5*time.Second)
	if err != nil {
		t.Fatalf("buildHTTPProxyClient error: %v", err)
	}
	resp, err := client.Get(target.URL)
	if err != nil {
		t.Fatalf("initial GET via plain proxy failed: %v", err)
	}
	_ = resp.Body.Close()

	mgr.mu.Lock()
	oldProc := mgr.proc
	mgr.mu.Unlock()
	if oldProc == nil || oldProc.cmd == nil || oldProc.cmd.Process == nil {
		t.Fatal("expected running mihomo process before simulated crash")
	}
	oldPID := oldProc.pid
	if err := oldProc.cmd.Process.Kill(); err != nil {
		t.Fatalf("kill mihomo process failed: %v", err)
	}

	select {
	case keys := <-recoveredCh:
		if len(keys) != 1 || keys[0] != key {
			t.Fatalf("recovered keys = %v, want [%s]", keys, key)
		}
	case diedKey := <-diedCh:
		t.Fatalf("unexpected OnBridgeDied callback for %s during auto recovery", diedKey)
	case <-time.After(12 * time.Second):
		t.Fatal("timed out waiting for mihomo auto recovery")
	}

	mgr.mu.Lock()
	newProc := mgr.proc
	mgr.mu.Unlock()
	if newProc == nil || newProc.pid <= 0 || newProc.pid == oldPID {
		t.Fatalf("expected respawned mihomo PID different from %d, got %+v", oldPID, newProc)
	}

	respAfter, err := client.Get(target.URL)
	if err != nil {
		t.Fatalf("GET on original listener port %s failed after recovery: %v", addr, err)
	}
	bodyAfter, _ := io.ReadAll(respAfter.Body)
	_ = respAfter.Body.Close()
	if string(bodyAfter) != "recovered-ok" {
		t.Fatalf("body after recovery = %q, want recovered-ok", string(bodyAfter))
	}
}

func TestAcquireBridgeWithSchemeAndMixedUDPConfig(t *testing.T) {
	if BridgeSchemeHTTP != "http" || BridgeSchemeSOCKS5 != "socks5" {
		t.Fatalf("unexpected bridge scheme constants: http=%q socks5=%q", BridgeSchemeHTTP, BridgeSchemeSOCKS5)
	}

	mihomoPath := resolveTestMihomoBinary(t)
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("socks5-ok"))
	}))
	t.Cleanup(target.Close)

	var hits atomic.Int32
	upstream := startMockHTTPProxy(t, "", "", &hits)

	root := t.TempDir()
	cfg := config.DefaultConfig()
	cfg.Browser.UserDataRoot = filepath.Join(root, "data")
	cfg.Browser.MihomoBinaryPath = mihomoPath

	mgr := NewMihomoManager(cfg, root)
	t.Cleanup(mgr.StopAll)

	proxies := []config.BrowserProxy{
		{ProxyId: "n1", ProxyName: "Node 1", ProxyConfig: upstream},
	}

	httpURL, keyHTTP, err := mgr.AcquireBridge("", proxies, "n1")
	if err != nil {
		t.Fatalf("AcquireBridge error: %v", err)
	}
	t.Cleanup(func() { mgr.ReleaseBridge(keyHTTP) })
	if !strings.HasPrefix(httpURL, "http://127.0.0.1:") {
		t.Fatalf("AcquireBridge = %q, want http://127.0.0.1:<port>", httpURL)
	}

	socksURL, keySOCKS, err := mgr.AcquireBridgeWithScheme(BridgeSchemeSOCKS5, "", proxies, "n1")
	if err != nil {
		t.Fatalf("AcquireBridgeWithScheme error: %v", err)
	}
	t.Cleanup(func() { mgr.ReleaseBridge(keySOCKS) })
	if !strings.HasPrefix(socksURL, "socks5://127.0.0.1:") {
		t.Fatalf("AcquireBridgeWithScheme(socks5) = %q, want socks5://127.0.0.1:<port>", socksURL)
	}
	if keySOCKS != keyHTTP {
		t.Fatalf("expected shared mixed slot key %q, got %q", keyHTTP, keySOCKS)
	}

	// Verify generated Mihomo YAML uses type: mixed + udp: true
	cfgRaw, err := os.ReadFile(filepath.Join(mgr.WorkDir(), "config.yaml"))
	if err != nil {
		t.Fatalf("read generated mihomo config.yaml: %v", err)
	}
	cfgText := string(cfgRaw)
	if !strings.Contains(cfgText, "type: mixed") || !strings.Contains(cfgText, "udp: true") {
		t.Fatalf("expected mixed UDP listener in mihomo config.yaml:\n%s", cfgText)
	}

	// Verify SOCKS5 greeting works against the mixed listener
	parsedSocks, err := url.Parse(socksURL)
	if err != nil {
		t.Fatalf("parse socksURL: %v", err)
	}
	conn, err := net.DialTimeout("tcp", parsedSocks.Host, 3*time.Second)
	if err != nil {
		t.Fatalf("dial socks5 mixed listener %s: %v", parsedSocks.Host, err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
	if _, err := conn.Write([]byte{0x05, 0x01, 0x00}); err != nil {
		t.Fatalf("write socks5 greeting: %v", err)
	}
	reply := make([]byte, 2)
	if _, err := io.ReadFull(conn, reply); err != nil {
		t.Fatalf("read socks5 greeting reply: %v", err)
	}
	if reply[0] != 0x05 || reply[1] != 0x00 {
		t.Fatalf("unexpected socks5 greeting reply: %v", reply)
	}
}

func TestAcquireBridgeContextFallthroughDoesNotDoubleIncrementOrPolluteRollback(t *testing.T) {
	// 1. Rollback path: stale running-marked slot with closed port and invalid binary must not pollute RefCount
	root := t.TempDir()
	cfg := config.DefaultConfig()
	cfg.Browser.UserDataRoot = filepath.Join(root, "data")
	cfg.Browser.MihomoBinaryPath = filepath.Join(root, "missing-mihomo.exe")

	mgr := NewMihomoManager(cfg, root)
	t.Cleanup(mgr.StopAll)

	// Pick an unbound port to force waitTCPPortReadyContext failure
	closedPort, err := nextAvailablePort()
	if err != nil {
		t.Fatalf("nextAvailablePort: %v", err)
	}

	proxies := []config.BrowserProxy{
		{ProxyId: "n1", ProxyName: "Node 1", ProxyConfig: "http://127.0.0.1:8080"},
	}
	dnsServers := BridgeDNSServers(cfg, "http://127.0.0.1:8080", proxies, "n1")
	key := ComputeTargetBridgeKey("http://127.0.0.1:8080", proxies, dnsServers)

	doneCh := make(chan struct{})
	mgr.mu.Lock()
	mgr.proc = &mihomoProcess{
		cmd:  &exec.Cmd{Process: &os.Process{Pid: 99999}},
		done: doneCh,
	}
	mgr.slots[key] = &MihomoListenerSlot{
		Key:            key,
		ListenerName:   "ln_test",
		Port:           closedPort,
		EntryProxyName: "p_test",
		RefCount:       1,
		LastUsedAt:     time.Now().Add(-1 * time.Minute),
	}
	mgr.mu.Unlock()
	t.Cleanup(func() {
		mgr.mu.Lock()
		mgr.proc = nil
		mgr.mu.Unlock()
	})

	if _, _, err := mgr.AcquireBridgeWithScheme(BridgeSchemeHTTP, "", proxies, "n1"); err == nil {
		t.Fatal("expected AcquireBridgeWithScheme to fail when mihomo binary missing")
	}
	mgr.mu.Lock()
	rolledBack := mgr.slots[key]
	mgr.mu.Unlock()
	if rolledBack == nil || rolledBack.RefCount != 1 {
		t.Fatalf("rollback polluted RefCount: got %+v, want RefCount=1", rolledBack)
	}

	// 2. Fallthrough recreate path with real mihomo.exe: RefCount must increment by +1 (1 -> 2), never +2 (1 -> 3)
	mihomoPath := resolveTestMihomoBinary(t)
	var hits atomic.Int32
	upstream := startMockHTTPProxy(t, "", "", &hits)
	proxiesReal := []config.BrowserProxy{
		{ProxyId: "n1", ProxyName: "Node 1", ProxyConfig: upstream},
	}
	cfgReal := config.DefaultConfig()
	cfgReal.Browser.UserDataRoot = filepath.Join(t.TempDir(), "data")
	cfgReal.Browser.MihomoBinaryPath = mihomoPath
	mgrReal := NewMihomoManager(cfgReal, t.TempDir())
	t.Cleanup(mgrReal.StopAll)

	_, realKey, err := mgrReal.AcquireBridge("", proxiesReal, "n1")
	if err != nil {
		t.Fatalf("initial AcquireBridge error: %v", err)
	}
	// Simulate slot's port stopped responding and LastUsedAt > 10s ago so fast-path falls through to recreate.
	deadPort, err := nextAvailablePort()
	if err != nil {
		t.Fatalf("nextAvailablePort: %v", err)
	}
	mgrReal.mu.Lock()
	mgrReal.slots[realKey].Port = deadPort
	mgrReal.slots[realKey].LastUsedAt = time.Now().Add(-1 * time.Minute)
	mgrReal.mu.Unlock()

	if _, _, err := mgrReal.AcquireBridge("", proxiesReal, "n1"); err != nil {
		t.Fatalf("fallthrough AcquireBridge error: %v", err)
	}
	mgrReal.mu.Lock()
	gotRef := mgrReal.slots[realKey].RefCount
	mgrReal.mu.Unlock()
	if gotRef != 2 {
		t.Fatalf("fallthrough AcquireBridge RefCount = %d, want 2 (no double increment)", gotRef)
	}
}

func waitTCPPortClosed(host string, port int, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	addr := net.JoinHostPort(host, strconv.Itoa(port))
	for {
		conn, err := net.DialTimeout("tcp", addr, 50*time.Millisecond)
		if err != nil {
			return nil
		}
		_ = conn.Close()
		if time.Now().After(deadline) {
			return os.ErrDeadlineExceeded
		}
		time.Sleep(25 * time.Millisecond)
	}
}

func TestReleaseAndReclaimFinalSlotReloadsEmptyConfig(t *testing.T) {
	mihomoPath := resolveTestMihomoBinary(t)
	var hits atomic.Int32
	upstream := startMockHTTPProxy(t, "", "", &hits)

	root := t.TempDir()
	cfg := config.DefaultConfig()
	cfg.Browser.UserDataRoot = filepath.Join(root, "data")
	cfg.Browser.MihomoBinaryPath = mihomoPath

	mgr := NewMihomoManager(cfg, root)
	t.Cleanup(mgr.StopAll)

	proxies := []config.BrowserProxy{
		{ProxyId: "n1", ProxyName: "Node 1", ProxyConfig: upstream},
	}
	addr, key, err := mgr.AcquireBridge("", proxies, "n1")
	if err != nil {
		t.Fatalf("AcquireBridge error: %v", err)
	}
	parsed, err := url.Parse(addr)
	if err != nil {
		t.Fatalf("url.Parse: %v", err)
	}
	port, err := strconv.Atoi(parsed.Port())
	if err != nil {
		t.Fatalf("strconv.Atoi(%q): %v", parsed.Port(), err)
	}

	// Releasing & reclaiming the final slot must reload mihomo with empty listeners and stop listening on addr.
	mgr.ReleaseAndReclaimIdleBridges([]string{key})

	cfgRaw, err := os.ReadFile(filepath.Join(mgr.WorkDir(), "config.yaml"))
	if err != nil {
		t.Fatalf("read config.yaml: %v", err)
	}
	cfgText := string(cfgRaw)
	if !strings.Contains(cfgText, "listeners: []") || !strings.Contains(cfgText, "proxies: []") {
		t.Fatalf("expected empty listeners and proxies after final slot reclaim, got:\n%s", cfgText)
	}
	if err := waitTCPPortClosed("127.0.0.1", port, 5*time.Second); err != nil {
		t.Fatalf("expected reclaimed listener %s to stop accepting connections: %v", addr, err)
	}

	// Also verify ReclaimBridgeIfIdle reloads on final slot removal.
	addr2, key2, err := mgr.AcquireBridge("", proxies, "n1")
	if err != nil {
		t.Fatalf("second AcquireBridge error: %v", err)
	}
	parsed2, err := url.Parse(addr2)
	if err != nil {
		t.Fatalf("url.Parse(addr2): %v", err)
	}
	port2, err := strconv.Atoi(parsed2.Port())
	if err != nil {
		t.Fatalf("strconv.Atoi(%q): %v", parsed2.Port(), err)
	}
	mgr.ReleaseBridge(key2)
	mgr.ReclaimBridgeIfIdle(key2)
	cfgRaw2, err := os.ReadFile(filepath.Join(mgr.WorkDir(), "config.yaml"))
	if err != nil {
		t.Fatalf("read config.yaml after ReclaimBridgeIfIdle: %v", err)
	}
	if !strings.Contains(string(cfgRaw2), "listeners: []") {
		t.Fatalf("expected empty listeners after ReclaimBridgeIfIdle, got:\n%s", string(cfgRaw2))
	}
	if err := waitTCPPortClosed("127.0.0.1", port2, 5*time.Second); err != nil {
		t.Fatalf("expected ReclaimBridgeIfIdle listener %s to stop accepting connections: %v", addr2, err)
	}
}

func TestNextAvailablePortBindsBothTCPAndUDP(t *testing.T) {
	port, err := nextAvailablePort()
	if err != nil {
		t.Fatalf("nextAvailablePort error: %v", err)
	}
	if port <= 0 {
		t.Fatalf("nextAvailablePort returned invalid port: %d", port)
	}
	addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
	tcpLn, err := net.Listen("tcp", addr)
	if err != nil {
		t.Fatalf("expected TCP bind on %s to succeed: %v", addr, err)
	}
	defer tcpLn.Close()
	udpConn, err := net.ListenPacket("udp", addr)
	if err != nil {
		t.Fatalf("expected UDP bind on %s to succeed: %v", addr, err)
	}
	defer udpConn.Close()
}
