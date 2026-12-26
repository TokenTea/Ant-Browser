package proxy

import (
	"ant-chrome/backend/internal/apppath"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/fsutil"
	"ant-chrome/backend/internal/logger"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	mihomoIdleSlotTTL                 = 45 * time.Second
	mihomoIdleCleanupInterval         = 15 * time.Second
	mihomoAutoRestartMaxAttempts      = 3
	mihomoAutoRestartWindow           = 60 * time.Second
	mihomoExpectedProxiesReadyTimeout = 3 * time.Second
	mihomoExpectedProxiesPollInterval = 40 * time.Millisecond
)

var mihomoAutoRestartBackoffs = []time.Duration{
	200 * time.Millisecond,
	600 * time.Millisecond,
	1500 * time.Millisecond,
}

var sanitizedProxyEnvKeys = map[string]struct{}{
	"HTTP_PROXY":  {},
	"HTTPS_PROXY": {},
	"ALL_PROXY":   {},
	"NO_PROXY":    {},
	"FTP_PROXY":   {},
}

func buildSanitizedProxyProcessEnv(baseEnv []string) []string {
	if len(baseEnv) == 0 {
		return nil
	}
	filtered := make([]string, 0, len(baseEnv))
	for _, entry := range baseEnv {
		key, _, hasEq := strings.Cut(entry, "=")
		if hasEq {
			if _, drop := sanitizedProxyEnvKeys[strings.ToUpper(strings.TrimSpace(key))]; drop {
				continue
			}
		}
		filtered = append(filtered, entry)
	}
	return filtered
}

// MihomoListenerSlot describes a persistent local mixed-port listener inside the single mihomo.exe process.
type MihomoListenerSlot struct {
	Key            string
	ListenerName   string
	Port           int
	EntryProxyName string
	ProxyMappings  []map[string]any
	DNSServers     string
	RefCount       int
	LastUsedAt     time.Time
}

type mihomoProcess struct {
	cmd   *exec.Cmd
	pid   int
	done  chan struct{}
	ready bool
}

// MihomoManager manages one shared background mihomo.exe process for all listeners and delay checks.
type MihomoManager struct {
	Config            *config.Config
	AppRoot           string
	OnBridgeDied      func(key string, err error)
	OnBridgeRecovered func(keys []string)

	mu             sync.Mutex
	opMu           sync.Mutex
	proc           *mihomoProcess
	ctrlAddr       string
	ctrlSecret     string
	ctrlClient     *mihomoControllerClient
	slots          map[string]*MihomoListenerSlot
	tempProbes     map[string][]map[string]any
	probeSeq       atomic.Uint64
	restartHistory []time.Time
	recovering     bool
	stopCh         chan struct{}
	stopOnce       sync.Once
	stopping       bool
}

// NewMihomoManager creates the single-process Mihomo engine manager.
func NewMihomoManager(cfg *config.Config, appRoot string) *MihomoManager {
	mgr := &MihomoManager{
		Config:     cfg,
		AppRoot:    strings.TrimSpace(appRoot),
		slots:      make(map[string]*MihomoListenerSlot),
		tempProbes: make(map[string][]map[string]any),
		stopCh:     make(chan struct{}),
	}
	go mgr.cleanupLoop()
	return mgr
}

// EnsureBridge ensures a local mixed listener exists for the proxy/chain target and returns http://127.0.0.1:<port>.
func (m *MihomoManager) EnsureBridge(proxyConfig string, proxies []config.BrowserProxy, proxyID string) (string, error) {
	proxyURL, _, err := m.ensureBridgeContextWithScheme(context.Background(), BridgeSchemeHTTP, proxyConfig, proxies, proxyID, false)
	return proxyURL, err
}

// EnsureBridgeContext ensures a local mixed listener exists with cancellation support.
func (m *MihomoManager) EnsureBridgeContext(ctx context.Context, proxyConfig string, proxies []config.BrowserProxy, proxyID string) (string, error) {
	proxyURL, _, err := m.ensureBridgeContextWithScheme(ctx, BridgeSchemeHTTP, proxyConfig, proxies, proxyID, false)
	return proxyURL, err
}

// AcquireBridge increments RefCount on the listener slot and returns its http://127.0.0.1:<port> URL and slot key.
func (m *MihomoManager) AcquireBridge(proxyConfig string, proxies []config.BrowserProxy, proxyID string) (string, string, error) {
	return m.ensureBridgeContextWithScheme(context.Background(), BridgeSchemeHTTP, proxyConfig, proxies, proxyID, true)
}

// AcquireBridgeWithScheme increments RefCount on the mixed UDP listener slot and returns its URL with the requested scheme ("http" or "socks5").
func (m *MihomoManager) AcquireBridgeWithScheme(scheme string, proxyConfig string, proxies []config.BrowserProxy, proxyID string) (string, string, error) {
	return m.ensureBridgeContextWithScheme(context.Background(), scheme, proxyConfig, proxies, proxyID, true)
}

// AcquireBridgeContextWithScheme is the context-aware variant of AcquireBridgeWithScheme.
func (m *MihomoManager) AcquireBridgeContextWithScheme(ctx context.Context, scheme string, proxyConfig string, proxies []config.BrowserProxy, proxyID string) (string, string, error) {
	return m.ensureBridgeContextWithScheme(ctx, scheme, proxyConfig, proxies, proxyID, true)
}

func (m *MihomoManager) ensureBridgeContext(
	ctx context.Context,
	proxyConfig string,
	proxies []config.BrowserProxy,
	proxyID string,
	pin bool,
) (string, string, error) {
	return m.ensureBridgeContextWithScheme(ctx, BridgeSchemeHTTP, proxyConfig, proxies, proxyID, pin)
}

func (m *MihomoManager) ensureBridgeContextWithScheme(
	ctx context.Context,
	scheme string,
	proxyConfig string,
	proxies []config.BrowserProxy,
	proxyID string,
	pin bool,
) (string, string, error) {
	if m == nil {
		return "", "", fmt.Errorf("Mihomo 管理器未初始化")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return "", "", err
	}

	scheme = normalizeBridgeScheme(scheme)

	src := strings.TrimSpace(resolveProxyConfig(proxyConfig, proxies, proxyID))
	if src == "" {
		return "", "", fmt.Errorf("代理配置为空")
	}
	if strings.EqualFold(src, "direct://") {
		return "direct://", "", nil
	}

	dnsServers := BridgeDNSServers(m.Config, src, proxies, proxyID)
	key := ComputeTargetBridgeKey(src, proxies, dnsServers)
	shortKey := sanitizeMihomoIdentifier(key, 12, "slot")

	m.opMu.Lock()
	defer m.opMu.Unlock()

	if err := ctx.Err(); err != nil {
		return "", "", err
	}

	var prevSnapshot *MihomoListenerSlot
	m.mu.Lock()
	existing := m.slots[key]
	if existing != nil {
		cp := *existing
		prevSnapshot = &cp
	}
	if existing != nil && existing.Port > 0 && m.isRunningLocked() {
		recentlyUsed := !existing.LastUsedAt.IsZero() && time.Since(existing.LastUsedAt) < 10*time.Second
		port := existing.Port
		if recentlyUsed {
			if pin {
				existing.RefCount++
			}
			existing.LastUsedAt = time.Now()
			m.mu.Unlock()
			logger.New("Mihomo").Info("复用 mihomo 监听端口",
				logger.F("key", shortKey),
				logger.F("port", port),
			)
			return formatBridgeProxyURL(scheme, port), key, nil
		}
		m.mu.Unlock()
		if waitTCPPortReadyContext(ctx, "127.0.0.1", port, 800*time.Millisecond) == nil {
			m.mu.Lock()
			if slot := m.slots[key]; slot != nil {
				if pin {
					slot.RefCount++
				}
				slot.LastUsedAt = time.Now()
				port = slot.Port
			}
			m.mu.Unlock()
			logger.New("Mihomo").Info("复用 mihomo 监听端口",
				logger.F("key", shortKey),
				logger.F("port", port),
			)
			return formatBridgeProxyURL(scheme, port), key, nil
		}
		// Port stopped responding: fall through to allocate a fresh port and reload.
	} else {
		m.mu.Unlock()
	}

	entryName, mappings, _, err := BuildMihomoProxiesForTarget(shortKey, src, proxies, proxyID)
	if err != nil {
		return "", "", err
	}

	port := 0
	if prevSnapshot != nil && prevSnapshot.Port > 0 {
		if waitTCPPortReadyContext(ctx, "127.0.0.1", prevSnapshot.Port, 100*time.Millisecond) == nil {
			port = prevSnapshot.Port
		}
	}
	if port <= 0 {
		m.mu.Lock()
		reserved := m.reservedPortsLocked()
		m.mu.Unlock()
		port, err = nextAvailablePortExcluding(reserved)
		if err != nil {
			return "", "", err
		}
	}

	m.mu.Lock()
	refCount := 0
	if prev := m.slots[key]; prev != nil {
		refCount = prev.RefCount
	} else if prevSnapshot != nil {
		refCount = prevSnapshot.RefCount
	}
	if pin {
		refCount++
	}
	slot := &MihomoListenerSlot{
		Key:            key,
		ListenerName:   "ln_" + shortKey,
		Port:           port,
		EntryProxyName: entryName,
		ProxyMappings:  mappings,
		DNSServers:     dnsServers,
		RefCount:       refCount,
		LastUsedAt:     time.Now(),
	}
	m.slots[key] = slot
	m.mu.Unlock()

	if err := m.syncAndReloadLocked(ctx, []string{entryName}); err != nil {
		m.rollbackNewOrFailedSlot(key, prevSnapshot)
		return "", "", err
	}

	if err := waitTCPPortReadyContext(ctx, "127.0.0.1", port, 3*time.Second); err != nil {
		// Retry once on a fresh port in case the chosen port had an OS bind conflict.
		m.mu.Lock()
		reserved := m.reservedPortsLocked(port)
		m.mu.Unlock()
		freshPort, portErr := nextAvailablePortExcluding(reserved)
		if portErr == nil {
			m.mu.Lock()
			if s := m.slots[key]; s != nil {
				s.Port = freshPort
				port = freshPort
			}
			m.mu.Unlock()
			if reloadErr := m.syncAndReloadLocked(ctx, []string{entryName}); reloadErr == nil {
				err = waitTCPPortReadyContext(ctx, "127.0.0.1", port, 3*time.Second)
			} else {
				err = reloadErr
			}
		}
		if err != nil {
			m.rollbackNewOrFailedSlot(key, prevSnapshot)
			return "", "", fmt.Errorf("mihomo 监听端口 127.0.0.1:%d 未就绪: %w", port, err)
		}
	}

	logger.New("Mihomo").Info("mihomo 监听槽位就绪",
		logger.F("key", shortKey),
		logger.F("port", port),
		logger.F("entry_proxy", entryName),
	)
	return formatBridgeProxyURL(scheme, port), key, nil
}

func (m *MihomoManager) reloadAfterSlotChange(reason string) {
	if err := m.syncAndReloadLocked(context.Background(), nil); err != nil {
		logger.New("Mihomo").Warn("mihomo 热重载失败",
			logger.F("reason", reason),
			logger.F("error", err),
		)
	}
}

func (m *MihomoManager) rollbackNewOrFailedSlot(key string, previous *MihomoListenerSlot) {
	m.mu.Lock()
	if previous == nil {
		delete(m.slots, key)
	} else {
		m.slots[key] = previous
	}
	running := m.isRunningLocked()
	m.mu.Unlock()
	if !running {
		return
	}
	m.reloadAfterSlotChange("rollback_slot")
}

func (m *MihomoManager) reservedPortsLocked(extra ...int) map[int]struct{} {
	reserved := make(map[int]struct{}, len(m.slots)+len(extra)+1)
	if m.ctrlAddr != "" {
		if _, portStr, err := net.SplitHostPort(m.ctrlAddr); err == nil {
			if p, convErr := strconv.Atoi(portStr); convErr == nil && p > 0 {
				reserved[p] = struct{}{}
			}
		}
	}
	for _, slot := range m.slots {
		if slot != nil && slot.Port > 0 {
			reserved[slot.Port] = struct{}{}
		}
	}
	for _, p := range extra {
		if p > 0 {
			reserved[p] = struct{}{}
		}
	}
	return reserved
}

// ComputeTargetBridgeKey hashes normalized target config, resolved chain hops (if chain://), and DNS.
func ComputeTargetBridgeKey(src string, proxies []config.BrowserProxy, dnsServers string) string {
	src = strings.TrimSpace(src)
	if IsChainProxyConfig(src) {
		if hops, err := ResolveChainHops(src, proxies); err == nil {
			parts := make([]string, 0, len(hops)+1)
			parts = append(parts, src)
			for _, hop := range hops {
				parts = append(parts, hop.ProxyId+"="+strings.TrimSpace(hop.ProxyConfig))
			}
			return ComputeBridgeKey(strings.Join(parts, "|"), dnsServers)
		}
	}
	return ComputeBridgeKey(src, dnsServers)
}

// ReleaseBridge decrements RefCount when a browser profile stops or releases a temporary probe.
func (m *MihomoManager) ReleaseBridge(key string) {
	key = strings.TrimSpace(key)
	if m == nil || key == "" {
		return
	}
	m.mu.Lock()
	slot := m.slots[key]
	if slot != nil {
		if slot.RefCount > 0 {
			slot.RefCount--
		}
		slot.LastUsedAt = time.Now()
	}
	m.mu.Unlock()
}

// BatchBridgeSlotResult represents one slot result returned by EnsureBatchBridgesContext.
type BatchBridgeSlotResult struct {
	ProxyURL string
	Key      string
	Err      error
}

// EnsureBatchBridgesContext ensures listeners for multiple bridge-requiring proxies using a single mihomo reload.
func (m *MihomoManager) EnsureBatchBridgesContext(
	ctx context.Context,
	proxyIDs []string,
	proxies []config.BrowserProxy,
	pin bool,
) map[string]BatchBridgeSlotResult {
	results := make(map[string]BatchBridgeSlotResult, len(proxyIDs))
	if m == nil || len(proxyIDs) == 0 {
		return results
	}
	if ctx == nil {
		ctx = context.Background()
	}

	type pendingTarget struct {
		proxyID    string
		key        string
		shortKey   string
		entryName  string
		mappings   []map[string]any
		dnsServers string
		port       int
		previous   *MihomoListenerSlot
	}

	m.opMu.Lock()
	defer m.opMu.Unlock()

	if err := ctx.Err(); err != nil {
		for _, id := range proxyIDs {
			results[id] = BatchBridgeSlotResult{Err: err}
		}
		return results
	}

	now := time.Now()
	newSlotsByKey := make(map[string]*pendingTarget)
	newSlotRefsByKey := make(map[string]int)
	idToKey := make(map[string]string, len(proxyIDs))

	m.mu.Lock()
	running := m.isRunningLocked()
	reservedPorts := m.reservedPortsLocked()
	m.mu.Unlock()

	for _, rawID := range proxyIDs {
		id := strings.TrimSpace(rawID)
		if id == "" {
			continue
		}
		if _, seen := results[id]; seen {
			continue
		}
		if _, seen := idToKey[id]; seen {
			continue
		}
		src := strings.TrimSpace(resolveProxyConfig("", proxies, id))
		if src == "" {
			results[id] = BatchBridgeSlotResult{Err: fmt.Errorf("代理配置为空")}
			continue
		}
		if strings.EqualFold(src, "direct://") {
			results[id] = BatchBridgeSlotResult{ProxyURL: "direct://"}
			continue
		}
		dnsServers := BridgeDNSServers(m.Config, src, proxies, id)
		key := ComputeTargetBridgeKey(src, proxies, dnsServers)
		shortKey := sanitizeMihomoIdentifier(key, 12, "slot")

		m.mu.Lock()
		existing := m.slots[key]
		if existing != nil && existing.Port > 0 && running {
			if pin {
				existing.RefCount++
			}
			existing.LastUsedAt = now
			port := existing.Port
			m.mu.Unlock()
			results[id] = BatchBridgeSlotResult{
				ProxyURL: fmt.Sprintf("http://127.0.0.1:%d", port),
				Key:      key,
			}
			continue
		}
		m.mu.Unlock()

		if _, planned := newSlotsByKey[key]; planned {
			if pin {
				newSlotRefsByKey[key]++
			}
			idToKey[id] = key
			continue
		}

		entryName, mappings, _, err := BuildMihomoProxiesForTarget(shortKey, src, proxies, id)
		if err != nil {
			results[id] = BatchBridgeSlotResult{Err: err}
			continue
		}
		port, portErr := nextAvailablePortExcluding(reservedPorts)
		if portErr != nil {
			results[id] = BatchBridgeSlotResult{Err: portErr}
			continue
		}
		reservedPorts[port] = struct{}{}
		newSlotsByKey[key] = &pendingTarget{
			proxyID:    id,
			key:        key,
			shortKey:   shortKey,
			entryName:  entryName,
			mappings:   mappings,
			dnsServers: dnsServers,
			port:       port,
			previous:   existing,
		}
		if pin {
			newSlotRefsByKey[key] = 1
		}
		idToKey[id] = key
	}

	if len(newSlotsByKey) == 0 {
		return results
	}

	expectedNames := make([]string, 0, len(newSlotsByKey))
	m.mu.Lock()
	for key, item := range newSlotsByKey {
		refCount := newSlotRefsByKey[key]
		if item.previous != nil {
			refCount += item.previous.RefCount
		}
		m.slots[key] = &MihomoListenerSlot{
			Key:            key,
			ListenerName:   "ln_" + item.shortKey,
			Port:           item.port,
			EntryProxyName: item.entryName,
			ProxyMappings:  item.mappings,
			DNSServers:     item.dnsServers,
			RefCount:       refCount,
			LastUsedAt:     now,
		}
		expectedNames = append(expectedNames, item.entryName)
	}
	m.mu.Unlock()

	if err := m.syncAndReloadLocked(ctx, expectedNames); err != nil {
		m.mu.Lock()
		for key, item := range newSlotsByKey {
			if item.previous == nil {
				delete(m.slots, key)
			} else {
				m.slots[key] = item.previous
			}
		}
		runningAfterErr := m.isRunningLocked()
		m.mu.Unlock()
		if runningAfterErr {
			m.reloadAfterSlotChange("rollback_batch_slots")
		}
		for id := range idToKey {
			results[id] = BatchBridgeSlotResult{Err: err}
		}
		return results
	}

	slotErrs := make(map[string]error, len(newSlotsByKey))
	var verifyMu sync.Mutex
	var verifyWG sync.WaitGroup
	for key, item := range newSlotsByKey {
		verifyWG.Add(1)
		go func(k string, p int) {
			defer verifyWG.Done()
			err := waitTCPPortReadyContext(ctx, "127.0.0.1", p, 3*time.Second)
			if err != nil {
				verifyMu.Lock()
				slotErrs[k] = fmt.Errorf("mihomo 监听端口 127.0.0.1:%d 未就绪: %w", p, err)
				verifyMu.Unlock()
			}
		}(key, item.port)
	}
	verifyWG.Wait()

	if len(slotErrs) > 0 {
		m.mu.Lock()
		for k := range slotErrs {
			if prev := newSlotsByKey[k].previous; prev == nil {
				delete(m.slots, k)
			} else {
				m.slots[k] = prev
			}
		}
		m.mu.Unlock()
		m.reloadAfterSlotChange("rollback_batch_slots")
	}

	for id, key := range idToKey {
		if err := slotErrs[key]; err != nil {
			results[id] = BatchBridgeSlotResult{Err: err}
			continue
		}
		results[id] = BatchBridgeSlotResult{
			ProxyURL: fmt.Sprintf("http://127.0.0.1:%d", newSlotsByKey[key].port),
			Key:      key,
		}
	}
	return results
}

// ReleaseAndReclaimIdleBridges releases a batch of keys and triggers at most one reload for reclaimed slots.
func (m *MihomoManager) ReleaseAndReclaimIdleBridges(keys []string) {
	if m == nil || len(keys) == 0 {
		return
	}
	m.opMu.Lock()
	defer m.opMu.Unlock()

	now := time.Now()
	removed := false
	m.mu.Lock()
	for _, rawKey := range keys {
		key := strings.TrimSpace(rawKey)
		if key == "" {
			continue
		}
		slot := m.slots[key]
		if slot == nil {
			continue
		}
		if slot.RefCount > 0 {
			slot.RefCount--
		}
		slot.LastUsedAt = now
		if slot.RefCount <= 0 {
			delete(m.slots, key)
			removed = true
		}
	}
	running := m.isRunningLocked()
	m.mu.Unlock()

	if !removed || !running {
		return
	}
	m.reloadAfterSlotChange("reclaim_idle_batch")
}

// ReclaimBridgeIfIdle immediately frees an unreferenced temporary probe slot.
func (m *MihomoManager) ReclaimBridgeIfIdle(key string) {
	key = strings.TrimSpace(key)
	if m == nil || key == "" {
		return
	}
	m.opMu.Lock()
	defer m.opMu.Unlock()

	m.mu.Lock()
	slot := m.slots[key]
	if slot == nil || slot.RefCount > 0 {
		m.mu.Unlock()
		return
	}
	delete(m.slots, key)
	running := m.isRunningLocked()
	m.mu.Unlock()

	if !running {
		return
	}
	m.reloadAfterSlotChange("reclaim_idle_slot")
}

// GetActiveSlotPort returns the bound port if the bridge key currently has a live slot.
func (m *MihomoManager) GetActiveSlotPort(key string) (int, bool) {
	if m == nil || strings.TrimSpace(key) == "" {
		return 0, false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	slot := m.slots[strings.TrimSpace(key)]
	if slot == nil || slot.Port <= 0 || !m.isRunningLocked() {
		return 0, false
	}
	return slot.Port, true
}

// WorkDir returns the shared mihomo work directory path.
func (m *MihomoManager) WorkDir() string {
	return m.resolveWorkdir()
}

// BatchTestDelay tests delay for one or more proxies/chains via a single config reload and concurrent /delay queries.
func (m *MihomoManager) BatchTestDelay(
	ctx context.Context,
	proxyIDs []string,
	proxies []config.BrowserProxy,
	testURL string,
	timeout time.Duration,
	concurrency int,
) map[string]TestResult {
	results := make(map[string]TestResult, len(proxyIDs))
	if len(proxyIDs) == 0 {
		return results
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if strings.TrimSpace(testURL) == "" {
		testURL = DefaultSpeedTestURL
	}
	if timeout <= 0 {
		timeout = 3 * time.Second
	}
	if concurrency <= 0 {
		concurrency = 5
	}
	if concurrency > len(proxyIDs) {
		concurrency = len(proxyIDs)
	}

	batchKey := fmt.Sprintf("probe_%d", m.probeSeq.Add(1))
	type probeTarget struct {
		proxyID   string
		entryName string
	}
	targets := make([]probeTarget, 0, len(proxyIDs))
	probeMappings := make([]map[string]any, 0, len(proxyIDs))

	seenIDs := make(map[string]struct{}, len(proxyIDs))
	for i, rawID := range proxyIDs {
		id := strings.TrimSpace(rawID)
		if id == "" {
			continue
		}
		if _, dup := seenIDs[id]; dup {
			continue
		}
		seenIDs[id] = struct{}{}

		src := strings.TrimSpace(resolveProxyConfig("", proxies, id))
		if src == "" {
			results[id] = TestResult{ProxyId: id, Ok: false, Engine: ProxyKernelMihomo, Error: "代理配置为空"}
			continue
		}
		if strings.EqualFold(src, "direct://") {
			results[id] = TestResult{ProxyId: id, Ok: true, LatencyMs: 0, Engine: "direct"}
			continue
		}
		targetKey := fmt.Sprintf("%s_%d", batchKey, i)
		entryName, mappings, _, err := BuildMihomoProxiesForTarget(targetKey, src, proxies, id)
		if err != nil {
			results[id] = TestResult{ProxyId: id, Ok: false, Engine: ProxyKernelMihomo, Error: err.Error()}
			continue
		}
		probeMappings = append(probeMappings, mappings...)
		targets = append(targets, probeTarget{proxyID: id, entryName: entryName})
	}

	if len(targets) == 0 {
		return results
	}

	m.opMu.Lock()
	m.mu.Lock()
	m.tempProbes[batchKey] = probeMappings
	m.mu.Unlock()

	expectedNames := make([]string, 0, len(targets))
	for _, t := range targets {
		expectedNames = append(expectedNames, t.entryName)
	}
	reloadErr := m.syncAndReloadLocked(ctx, expectedNames)
	client := m.ctrlClient
	m.opMu.Unlock()

	defer func() {
		m.opMu.Lock()
		m.mu.Lock()
		delete(m.tempProbes, batchKey)
		running := m.isRunningLocked()
		m.mu.Unlock()
		if running {
			m.reloadAfterSlotChange("cleanup_temp_probes")
		}
		m.opMu.Unlock()
	}()

	if reloadErr != nil || client == nil {
		errMsg := "mihomo 测速配置加载失败"
		if reloadErr != nil {
			errMsg = reloadErr.Error()
		}
		for _, t := range targets {
			results[t.proxyID] = TestResult{ProxyId: t.proxyID, Ok: false, Engine: ProxyKernelMihomo, Error: errMsg}
		}
		return results
	}

	var resMu sync.Mutex
	jobs := make(chan probeTarget, len(targets))
	var wg sync.WaitGroup
	for w := 0; w < concurrency; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for t := range jobs {
				if ctx.Err() != nil {
					resMu.Lock()
					results[t.proxyID] = TestResult{ProxyId: t.proxyID, Ok: false, Engine: ProxyKernelMihomo, Error: ctx.Err().Error()}
					resMu.Unlock()
					continue
				}
				delay, err := client.Delay(ctx, t.entryName, testURL, timeout)
				resMu.Lock()
				if err != nil {
					results[t.proxyID] = TestResult{ProxyId: t.proxyID, Ok: false, Engine: ProxyKernelMihomo, Error: err.Error()}
				} else {
					results[t.proxyID] = TestResult{ProxyId: t.proxyID, Ok: true, LatencyMs: delay, Engine: ProxyKernelMihomo}
				}
				resMu.Unlock()
			}
		}()
	}
	for _, t := range targets {
		jobs <- t
	}
	close(jobs)
	wg.Wait()
	return results
}

func (m *MihomoManager) isStopSignaled() bool {
	if m == nil || m.stopCh == nil {
		return false
	}
	select {
	case <-m.stopCh:
		return true
	default:
		return false
	}
}

func (m *MihomoManager) withStopCancel(ctx context.Context) (context.Context, context.CancelFunc) {
	if ctx == nil {
		ctx = context.Background()
	}
	if m == nil || m.stopCh == nil {
		return context.WithCancel(ctx)
	}
	opCtx, cancel := context.WithCancel(ctx)
	go func() {
		select {
		case <-m.stopCh:
			cancel()
		case <-opCtx.Done():
		}
	}()
	return opCtx, cancel
}

func (m *MihomoManager) syncAndReloadLocked(ctx context.Context, expectedProxies []string) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if m.isStopSignaled() {
		return fmt.Errorf("mihomo 管理器已停止")
	}
	binaryPath, err := m.ResolveBinaryPath()
	if err != nil {
		return err
	}
	workDir := m.resolveWorkdir()
	if err := os.MkdirAll(workDir, 0o755); err != nil {
		return fmt.Errorf("创建 mihomo 工作目录失败: %w", err)
	}

	m.mu.Lock()
	if m.stopping {
		m.mu.Unlock()
		return fmt.Errorf("mihomo 管理器已停止")
	}
	if m.ctrlAddr == "" {
		ctrlPort, portErr := nextAvailablePortExcluding(m.reservedPortsLocked())
		if portErr != nil {
			m.mu.Unlock()
			return portErr
		}
		m.ctrlAddr = fmt.Sprintf("127.0.0.1:%d", ctrlPort)
		m.ctrlSecret = generateRandomHex(16)
		m.ctrlClient = newMihomoControllerClient(m.ctrlAddr, m.ctrlSecret)
	}
	customDNS := config.BridgeCustomDNSValue(m.Config)
	yamlBytes, err := renderMihomoConfigYAML(m.ctrlAddr, m.ctrlSecret, customDNS, m.slots, m.tempProbes)
	running := m.isRunningLocked()
	client := m.ctrlClient
	ctrlAddr := m.ctrlAddr
	m.mu.Unlock()

	if err != nil {
		return fmt.Errorf("生成 mihomo 配置失败: %w", err)
	}

	cfgPath := filepath.Join(workDir, "config.yaml")
	if err := os.WriteFile(cfgPath, yamlBytes, 0o644); err != nil {
		return fmt.Errorf("写入 mihomo 配置失败: %w", err)
	}

	opCtx, cancelOp := m.withStopCancel(ctx)
	defer cancelOp()

	if !running {
		if err := m.startProcessLocked(opCtx, binaryPath, cfgPath, workDir, ctrlAddr, client); err != nil {
			if m.isStopSignaled() {
				return fmt.Errorf("mihomo 管理器已停止")
			}
			return err
		}
	} else {
		if err := client.ReloadConfig(opCtx, cfgPath); err != nil {
			if m.isStopSignaled() {
				return fmt.Errorf("mihomo 管理器已停止")
			}
			// Never kill a healthy shared Mihomo process merely because one caller canceled its own context.
			if ctxErr := ctx.Err(); ctxErr != nil {
				return ctxErr
			}
			// Process may have died between check and reload; restart once.
			if startErr := m.startProcessLocked(opCtx, binaryPath, cfgPath, workDir, ctrlAddr, client); startErr != nil {
				if m.isStopSignaled() {
					return fmt.Errorf("mihomo 管理器已停止")
				}
				return fmt.Errorf("mihomo 热重载失败: %w (重启失败: %v)", err, startErr)
			}
		}
	}

	if len(expectedProxies) > 0 {
		m.mu.Lock()
		var procDone <-chan struct{}
		if m.proc != nil {
			procDone = m.proc.done
		}
		m.mu.Unlock()
		if err := waitExpectedProxiesLoaded(
			opCtx,
			client.Proxies,
			expectedProxies,
			procDone,
			workDir,
			mihomoExpectedProxiesReadyTimeout,
			mihomoExpectedProxiesPollInterval,
		); err != nil {
			if m.isStopSignaled() {
				return fmt.Errorf("mihomo 管理器已停止")
			}
			return err
		}
	}
	return nil
}

// waitExpectedProxiesLoaded polls Mihomo /proxies until all expected proxy names are loaded.
// Mihomo's hub.ApplyConfig starts the external controller (/version) before executor.ApplyConfig
// finishes registering proxies, so cold starts can briefly observe an incomplete proxy list.
func waitExpectedProxiesLoaded(
	ctx context.Context,
	fetchProxies func(context.Context) (map[string]json.RawMessage, error),
	expectedProxies []string,
	procDone <-chan struct{},
	workDir string,
	timeout time.Duration,
	pollInterval time.Duration,
) error {
	if len(expectedProxies) == 0 {
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if timeout <= 0 {
		timeout = mihomoExpectedProxiesReadyTimeout
	}
	if pollInterval <= 0 {
		pollInterval = mihomoExpectedProxiesPollInterval
	}

	logPath := filepath.Join(workDir, "mihomo.log")
	deadline := time.Now().Add(timeout)
	pollCtx, cancelPoll := context.WithDeadline(ctx, deadline)
	defer cancelPoll()

	var lastErr error
	gotProxyList := false
	missingName := expectedProxies[0]

	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		select {
		case <-procDone:
			return fmt.Errorf("mihomo 进程提前退出: %s", readLogTail(logPath, 500))
		default:
		}

		loadedProxies, err := fetchProxies(pollCtx)
		if err == nil {
			gotProxyList = true
			missingName = ""
			for _, name := range expectedProxies {
				if _, ok := loadedProxies[name]; !ok {
					missingName = name
					break
				}
			}
			if missingName == "" {
				return nil
			}
		} else {
			lastErr = err
		}

		if err := ctx.Err(); err != nil {
			return err
		}
		select {
		case <-procDone:
			return fmt.Errorf("mihomo 进程提前退出: %s", readLogTail(logPath, 500))
		default:
		}

		remaining := time.Until(deadline)
		if remaining <= 0 {
			if !gotProxyList && lastErr != nil {
				return fmt.Errorf("校验 mihomo 加载代理列表失败: %w", lastErr)
			}
			return fmt.Errorf("mihomo 未加载目标节点 (%s)，请检查节点字段与配置合法性；日志: %s", missingName, logPath)
		}

		pause := pollInterval
		if remaining < pause {
			pause = remaining
		}
		timer := time.NewTimer(pause)
		select {
		case <-ctx.Done():
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
			return ctx.Err()
		case <-procDone:
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
			return fmt.Errorf("mihomo 进程提前退出: %s", readLogTail(logPath, 500))
		case <-timer.C:
		}
	}
}

func (m *MihomoManager) startProcessLocked(
	ctx context.Context,
	binaryPath string,
	cfgPath string,
	workDir string,
	ctrlAddr string,
	client *mihomoControllerClient,
) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if m.isStopSignaled() {
		return fmt.Errorf("mihomo 管理器已停止")
	}
	if err := ctx.Err(); err != nil {
		return err
	}

	// Stop and reap any previous process before creating a fresh log file and rebinding ctrlAddr/slots.
	m.mu.Lock()
	if m.stopping {
		m.mu.Unlock()
		return fmt.Errorf("mihomo 管理器已停止")
	}
	oldProc := m.proc
	m.proc = nil
	m.mu.Unlock()
	if oldProc != nil && oldProc.cmd != nil && oldProc.cmd.Process != nil {
		_ = oldProc.cmd.Process.Kill()
		if oldProc.done != nil {
			select {
			case <-oldProc.done:
			case <-time.After(3 * time.Second):
			}
		}
	}

	logPath := filepath.Join(workDir, "mihomo.log")
	logFile, err := os.Create(logPath)
	if err != nil {
		return fmt.Errorf("创建 mihomo 日志失败: %w", err)
	}

	cmd := exec.Command(binaryPath, "-f", cfgPath, "-d", workDir)
	hideWindow(cmd)
	cmd.Dir = workDir
	cmd.Env = buildSanitizedProxyProcessEnv(os.Environ())
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	if err := cmd.Start(); err != nil {
		_ = logFile.Close()
		return fmt.Errorf("mihomo 启动失败: %w", err)
	}
	_ = logFile.Close()

	p := &mihomoProcess{
		cmd:  cmd,
		pid:  cmd.Process.Pid,
		done: make(chan struct{}),
	}
	m.mu.Lock()
	m.proc = p
	m.mu.Unlock()

	go m.watchProcess(p)

	abortStart := func() {
		m.mu.Lock()
		if m.proc == p {
			m.proc = nil
		}
		m.mu.Unlock()
		_ = cmd.Process.Kill()
		<-p.done
	}

	deadline := time.Now().Add(8 * time.Second)
	stopCtx, cancelStop := m.withStopCancel(ctx)
	defer cancelStop()
	startCtx, cancelStart := context.WithDeadline(stopCtx, deadline)
	defer cancelStart()

	for time.Now().Before(deadline) {
		if m.isStopSignaled() {
			abortStart()
			return fmt.Errorf("mihomo 管理器已停止")
		}
		if err := ctx.Err(); err != nil {
			abortStart()
			return err
		}
		select {
		case <-p.done:
			return fmt.Errorf("mihomo 进程提前退出: %s", readLogTail(logPath, 500))
		default:
		}
		if _, err := client.Version(startCtx); err == nil {
			m.mu.Lock()
			if m.stopping {
				m.mu.Unlock()
				abortStart()
				return fmt.Errorf("mihomo 管理器已停止")
			}
			if m.proc != p {
				m.mu.Unlock()
				return fmt.Errorf("mihomo 进程提前退出: %s", readLogTail(logPath, 500))
			}
			select {
			case <-p.done:
				m.proc = nil
				m.mu.Unlock()
				return fmt.Errorf("mihomo 进程提前退出: %s", readLogTail(logPath, 500))
			default:
			}
			p.ready = true
			m.mu.Unlock()
			logger.New("Mihomo").Info("mihomo 主进程已启动",
				logger.F("pid", p.pid),
				logger.F("controller", ctrlAddr),
			)
			return nil
		}
		timer := time.NewTimer(80 * time.Millisecond)
		select {
		case <-stopCtx.Done():
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
			abortStart()
			if m.isStopSignaled() {
				return fmt.Errorf("mihomo 管理器已停止")
			}
			return ctx.Err()
		case <-p.done:
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
			return fmt.Errorf("mihomo 进程提前退出: %s", readLogTail(logPath, 500))
		case <-timer.C:
		}
	}
	abortStart()
	return fmt.Errorf("mihomo 控制器超时未就绪 (%s): %s", ctrlAddr, readLogTail(logPath, 500))
}

func (m *MihomoManager) watchProcess(p *mihomoProcess) {
	err := p.cmd.Wait()
	close(p.done)

	m.mu.Lock()
	wasCurrent := m.proc == p
	if wasCurrent {
		m.proc = nil
	}
	// Only processes that passed startup readiness may trigger background auto-recovery;
	// cold-start crashes/aborts are handled synchronously by startProcessLocked and its caller.
	unexpected := !m.stopping && wasCurrent && p.ready
	startRecovery := false
	var affectedKeys []string
	if unexpected {
		for key, slot := range m.slots {
			if slot != nil && slot.RefCount > 0 {
				affectedKeys = append(affectedKeys, key)
			}
		}
		if len(affectedKeys) > 0 && !m.recovering {
			m.recovering = true
			startRecovery = true
		}
	}
	m.mu.Unlock()

	if startRecovery {
		sort.Strings(affectedKeys)
		if err == nil {
			err = errors.New("mihomo 进程意外退出")
		}
		go m.recoverProcessAfterUnexpectedExit(err, affectedKeys)
	}
}

func (m *MihomoManager) recoverProcessAfterUnexpectedExit(cause error, affectedKeys []string) {
	log := logger.New("Mihomo")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		select {
		case <-m.stopCh:
			cancel()
		case <-ctx.Done():
		}
	}()

	recovered := false
	var lastErr error = cause

	defer func() {
		m.mu.Lock()
		if !recovered {
			m.recovering = false
		}
		stopping := m.stopping
		cb := m.OnBridgeDied
		m.mu.Unlock()

		if recovered || stopping || cb == nil {
			return
		}
		finalErr := fmt.Errorf("mihomo 进程异常退出且自动恢复失败: %w", lastErr)
		for _, key := range affectedKeys {
			cb(key, finalErr)
		}
	}()

	for attempt := 0; attempt < mihomoAutoRestartMaxAttempts; attempt++ {
		now := time.Now()
		cutoff := now.Add(-mihomoAutoRestartWindow)

		m.mu.Lock()
		if m.stopping {
			m.mu.Unlock()
			return
		}
		pruned := make([]time.Time, 0, len(m.restartHistory)+1)
		for _, ts := range m.restartHistory {
			if ts.After(cutoff) {
				pruned = append(pruned, ts)
			}
		}
		if len(pruned) >= mihomoAutoRestartMaxAttempts {
			m.restartHistory = pruned
			m.mu.Unlock()
			log.Error("mihomo 意外退出频繁，触发自动恢复熔断",
				logger.F("window_seconds", int(mihomoAutoRestartWindow.Seconds())),
				logger.F("max_attempts", mihomoAutoRestartMaxAttempts),
				logger.F("error", lastErr),
			)
			return
		}
		m.restartHistory = append(pruned, now)
		attemptIndex := len(m.restartHistory) - 1
		m.mu.Unlock()

		backoff := mihomoAutoRestartBackoffs[minInt(attemptIndex, len(mihomoAutoRestartBackoffs)-1)]
		timer := time.NewTimer(backoff)
		select {
		case <-m.stopCh:
			timer.Stop()
			return
		case <-timer.C:
		}

		m.opMu.Lock()
		m.mu.Lock()
		if m.stopping {
			m.mu.Unlock()
			m.opMu.Unlock()
			return
		}
		activePorts := make([]int, 0, len(m.slots))
		activeKeys := make([]string, 0, len(m.slots))
		for key, slot := range m.slots {
			if slot != nil && slot.RefCount > 0 && slot.Port > 0 {
				activePorts = append(activePorts, slot.Port)
				activeKeys = append(activeKeys, key)
			}
		}
		alreadyRunning := m.isRunningLocked()
		cbRecovered := m.OnBridgeRecovered
		if len(activeKeys) == 0 {
			m.recovering = false
			m.mu.Unlock()
			m.opMu.Unlock()
			recovered = true
			return
		}
		m.mu.Unlock()

		var attemptErr error
		if !alreadyRunning {
			attemptErr = m.syncAndReloadLocked(ctx, nil)
		}
		if attemptErr == nil {
			for _, port := range activePorts {
				if portErr := waitTCPPortReadyContext(ctx, "127.0.0.1", port, 3*time.Second); portErr != nil {
					attemptErr = fmt.Errorf("mihomo 监听端口 127.0.0.1:%d 恢复未就绪: %w", port, portErr)
					break
				}
			}
		}
		m.opMu.Unlock()

		if attemptErr == nil {
			sort.Strings(activeKeys)
			m.mu.Lock()
			stillRunning := m.isRunningLocked()
			if stillRunning {
				m.recovering = false
			}
			cbRecovered = m.OnBridgeRecovered
			m.mu.Unlock()
			if stillRunning {
				log.Warn("检测到 mihomo 意外退出，已自动重启并恢复原监听端口",
					logger.F("attempt", attempt+1),
					logger.F("slot_count", len(activeKeys)),
				)
				recovered = true
				if cbRecovered != nil {
					cbRecovered(activeKeys)
				}
				return
			}
			// 新进程在返回窗口内再次退出，保持 m.recovering = true，由后续重试或失败路径统一处理，避免漏报。
			attemptErr = errors.New("mihomo 重启后立即再次退出")
		}
		lastErr = attemptErr
		log.Warn("mihomo 自动恢复尝试失败",
			logger.F("attempt", attempt+1),
			logger.F("error", attemptErr.Error()),
		)
	}
}

func (m *MihomoManager) isRunningLocked() bool {
	if m.proc == nil || m.proc.cmd == nil || m.proc.cmd.Process == nil {
		return false
	}
	select {
	case <-m.proc.done:
		return false
	default:
		return true
	}
}

func (m *MihomoManager) cleanupLoop() {
	ticker := time.NewTicker(mihomoIdleCleanupInterval)
	defer ticker.Stop()
	for {
		select {
		case <-m.stopCh:
			return
		case <-ticker.C:
			m.cleanupIdleSlots(mihomoIdleSlotTTL)
		}
	}
}

func (m *MihomoManager) cleanupIdleSlots(maxIdle time.Duration) {
	if m == nil {
		return
	}
	cutoff := time.Now().Add(-maxIdle)
	m.opMu.Lock()
	defer m.opMu.Unlock()

	m.mu.Lock()
	removed := false
	for key, slot := range m.slots {
		if slot == nil || (slot.RefCount <= 0 && !slot.LastUsedAt.IsZero() && slot.LastUsedAt.Before(cutoff)) {
			delete(m.slots, key)
			removed = true
		}
	}
	running := m.isRunningLocked()
	m.mu.Unlock()

	if !removed || !running {
		return
	}
	m.reloadAfterSlotChange("cleanup_expired_slots")
}

// StopAll shuts down the cleanup loop and kills the single mihomo.exe child process.
func (m *MihomoManager) StopAll() {
	if m == nil {
		return
	}
	m.stopOnce.Do(func() {
		close(m.stopCh)
	})
	m.opMu.Lock()
	defer m.opMu.Unlock()

	m.mu.Lock()
	m.stopping = true
	m.slots = make(map[string]*MihomoListenerSlot)
	m.tempProbes = make(map[string][]map[string]any)
	p := m.proc
	m.proc = nil
	m.mu.Unlock()

	if p != nil && p.cmd != nil && p.cmd.Process != nil {
		_ = p.cmd.Process.Kill()
		<-p.done
	}
}

// ResolveBinaryPath locates the built-in Windows bin/mihomo.exe binary.
func (m *MihomoManager) ResolveBinaryPath() (string, error) {
	if m == nil {
		return "", fmt.Errorf("Mihomo 管理器未初始化")
	}
	candidates := []string{}
	if m.Config != nil {
		if configured := strings.TrimSpace(m.Config.Browser.MihomoBinaryPath); configured != "" {
			candidates = append(candidates, resolveEnvPath(configured, m.AppRoot))
		} else if legacy := strings.TrimSpace(m.Config.Browser.ClashBinaryPath); legacy != "" {
			candidates = append(candidates, resolveEnvPath(legacy, m.AppRoot))
		}
	}
	if m.AppRoot != "" {
		candidates = append(candidates, filepath.Join(m.AppRoot, "bin", "mihomo.exe"))
	}
	if exePath, err := os.Executable(); err == nil {
		candidates = append(candidates, filepath.Join(filepath.Dir(exePath), "bin", "mihomo.exe"))
	}
	if cwd, err := os.Getwd(); err == nil {
		candidates = append(candidates, filepath.Join(cwd, "bin", "mihomo.exe"))
	}

	for _, candidate := range candidates {
		candidate = fsutil.NormalizePathInput(candidate)
		if candidate == "" {
			continue
		}
		if !filepath.IsAbs(candidate) && m.AppRoot != "" {
			candidate = apppath.Resolve(m.AppRoot, candidate)
		}
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			if err := fsutil.EnsureExecutable(candidate); err != nil {
				return "", fmt.Errorf("mihomo.exe 不可执行 (%s): %w", candidate, err)
			}
			return candidate, nil
		}
	}
	return "", fmt.Errorf("内置代理内核 bin/mihomo.exe 未找到，请检查程序完整性")
}

func (m *MihomoManager) resolveWorkdir() string {
	root := "data"
	if m != nil && m.Config != nil {
		if r := strings.TrimSpace(m.Config.Browser.UserDataRoot); r != "" {
			root = r
		}
	}
	if !filepath.IsAbs(root) && m != nil {
		root = apppath.Resolve(m.AppRoot, root)
	}
	return filepath.Join(root, "_mihomo")
}

func generateRandomHex(numBytes int) string {
	buf := make([]byte, numBytes)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(buf)
}
