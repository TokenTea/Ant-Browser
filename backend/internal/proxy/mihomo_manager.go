package proxy

import (
	"ant-chrome/backend/internal/apppath"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/fsutil"
	"ant-chrome/backend/internal/logger"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	mihomoIdleSlotTTL         = 45 * time.Second
	mihomoIdleCleanupInterval = 15 * time.Second
)

// MihomoListenerSlot describes a persistent local mixed-port listener inside the single mihomo.exe process.
type MihomoListenerSlot struct {
	Key            string
	ListenerName   string
	Port           int
	EntryProxyName string
	ProxyMappings  []map[string]any
	RefCount       int
	LastUsedAt     time.Time
}

type mihomoProcess struct {
	cmd  *exec.Cmd
	pid  int
	done chan struct{}
}

// MihomoManager manages one shared background mihomo.exe process for all listeners and delay checks.
type MihomoManager struct {
	Config       *config.Config
	AppRoot      string
	OnBridgeDied func(key string, err error)

	mu          sync.Mutex
	opMu        sync.Mutex
	proc        *mihomoProcess
	ctrlAddr    string
	ctrlSecret  string
	ctrlClient  *mihomoControllerClient
	slots       map[string]*MihomoListenerSlot
	tempProbes  map[string][]map[string]any
	probeSeq    atomic.Uint64
	stopCh      chan struct{}
	stopOnce    sync.Once
	stopping    bool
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
	proxyURL, _, err := m.ensureBridgeContext(context.Background(), proxyConfig, proxies, proxyID, false)
	return proxyURL, err
}

// EnsureBridgeContext ensures a local mixed listener exists with cancellation support.
func (m *MihomoManager) EnsureBridgeContext(ctx context.Context, proxyConfig string, proxies []config.BrowserProxy, proxyID string) (string, error) {
	proxyURL, _, err := m.ensureBridgeContext(ctx, proxyConfig, proxies, proxyID, false)
	return proxyURL, err
}

// AcquireBridge increments RefCount on the listener slot and returns its proxy URL and slot key.
func (m *MihomoManager) AcquireBridge(proxyConfig string, proxies []config.BrowserProxy, proxyID string) (string, string, error) {
	return m.ensureBridgeContext(context.Background(), proxyConfig, proxies, proxyID, true)
}

func (m *MihomoManager) ensureBridgeContext(
	ctx context.Context,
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

	src := strings.TrimSpace(resolveProxyConfig(proxyConfig, proxies, proxyID))
	if src == "" {
		return "", "", fmt.Errorf("代理配置为空")
	}
	if strings.EqualFold(src, "direct://") {
		return "direct://", "", nil
	}

	key := ComputeTargetBridgeKey(src, proxies, BridgeDNSServers(m.Config, src, proxies, proxyID))
	shortKey := sanitizeMihomoIdentifier(key, 12, "slot")

	m.opMu.Lock()
	defer m.opMu.Unlock()

	if err := ctx.Err(); err != nil {
		return "", "", err
	}

	m.mu.Lock()
	existing := m.slots[key]
	if existing != nil && existing.Port > 0 && m.isRunningLocked() {
		if pin {
			existing.RefCount++
		}
		existing.LastUsedAt = time.Now()
		port := existing.Port
		m.mu.Unlock()
		if err := waitTCPPortReadyContext(ctx, "127.0.0.1", port, 800*time.Millisecond); err == nil {
			logger.New("Mihomo").Info("复用 mihomo 监听端口",
				logger.F("key", shortKey),
				logger.F("port", port),
			)
			return fmt.Sprintf("http://127.0.0.1:%d", port), key, nil
		}
		// Port stopped responding: fall through to allocate a fresh port and reload.
		m.mu.Lock()
	}

	entryName, mappings, _, err := BuildMihomoProxiesForTarget(shortKey, src, proxies, proxyID)
	if err != nil {
		m.mu.Unlock()
		return "", "", err
	}

	var port int
	if existing != nil && existing.Port > 0 {
		// Re-allocate if port failed above; otherwise reuse stable port.
		if waitTCPPortReadyContext(ctx, "127.0.0.1", existing.Port, 100*time.Millisecond) != nil {
			port, err = nextAvailablePort()
		} else {
			port = existing.Port
		}
	} else {
		port, err = nextAvailablePort()
	}
	if err != nil {
		m.mu.Unlock()
		return "", "", err
	}

	refCount := 0
	if existing != nil {
		refCount = existing.RefCount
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
		RefCount:       refCount,
		LastUsedAt:     time.Now(),
	}
	m.slots[key] = slot
	m.mu.Unlock()

	if err := m.syncAndReloadLocked(ctx, []string{entryName}); err != nil {
		m.rollbackNewOrFailedSlot(key, existing)
		return "", "", err
	}

	if err := waitTCPPortReadyContext(ctx, "127.0.0.1", port, 3*time.Second); err != nil {
		// Retry once on a fresh port in case the chosen port had an OS bind conflict.
		freshPort, portErr := nextAvailablePort()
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
			m.rollbackNewOrFailedSlot(key, existing)
			return "", "", fmt.Errorf("mihomo 监听端口 127.0.0.1:%d 未就绪: %w", port, err)
		}
	}

	logger.New("Mihomo").Info("mihomo 监听槽位就绪",
		logger.F("key", shortKey),
		logger.F("port", port),
		logger.F("entry_proxy", entryName),
	)
	return fmt.Sprintf("http://127.0.0.1:%d", port), key, nil
}

func (m *MihomoManager) rollbackNewOrFailedSlot(key string, previous *MihomoListenerSlot) {
	m.mu.Lock()
	if previous == nil {
		delete(m.slots, key)
	} else {
		m.slots[key] = previous
	}
	m.mu.Unlock()
	_ = m.syncAndReloadLocked(context.Background(), nil)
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
	remainingSlots := len(m.slots)
	remainingProbes := len(m.tempProbes)
	m.mu.Unlock()

	if remainingSlots == 0 && remainingProbes == 0 {
		return
	}
	_ = m.syncAndReloadLocked(context.Background(), nil)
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
		hasSlots := len(m.slots) > 0
		hasOtherProbes := len(m.tempProbes) > 0
		m.mu.Unlock()
		if hasSlots || hasOtherProbes {
			_ = m.syncAndReloadLocked(context.Background(), nil)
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

func (m *MihomoManager) syncAndReloadLocked(ctx context.Context, expectedProxies []string) error {
	if ctx == nil {
		ctx = context.Background()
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
		ctrlPort, portErr := nextAvailablePort()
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

	if !running {
		if err := m.startProcessLocked(ctx, binaryPath, cfgPath, workDir, ctrlAddr, client); err != nil {
			return err
		}
	} else {
		if err := client.ReloadConfig(ctx, cfgPath); err != nil {
			// Process may have died between check and reload; restart once.
			if startErr := m.startProcessLocked(ctx, binaryPath, cfgPath, workDir, ctrlAddr, client); startErr != nil {
				return fmt.Errorf("mihomo 热重载失败: %w", err)
			}
		}
	}

	if len(expectedProxies) > 0 {
		loadedProxies, err := client.Proxies(ctx)
		if err != nil {
			return fmt.Errorf("校验 mihomo 加载代理列表失败: %w", err)
		}
		for _, name := range expectedProxies {
			if _, ok := loadedProxies[name]; !ok {
				return fmt.Errorf("mihomo 未加载目标节点 (%s)，请检查节点字段与配置合法性；日志: %s", name, filepath.Join(workDir, "mihomo.log"))
			}
		}
	}
	return nil
}

func (m *MihomoManager) startProcessLocked(
	ctx context.Context,
	binaryPath string,
	cfgPath string,
	workDir string,
	ctrlAddr string,
	client *mihomoControllerClient,
) error {
	logPath := filepath.Join(workDir, "mihomo.log")
	logFile, err := os.Create(logPath)
	if err != nil {
		return fmt.Errorf("创建 mihomo 日志失败: %w", err)
	}

	cmd := exec.Command(binaryPath, "-f", cfgPath, "-d", workDir)
	hideWindow(cmd)
	cmd.Dir = workDir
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
	if m.proc != nil && m.proc.cmd != nil && m.proc.cmd.Process != nil {
		_ = m.proc.cmd.Process.Kill()
	}
	m.proc = p
	m.mu.Unlock()

	go m.watchProcess(p)

	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		if err := ctx.Err(); err != nil {
			return err
		}
		select {
		case <-p.done:
			return fmt.Errorf("mihomo 进程提前退出: %s", readLogTail(logPath, 500))
		default:
		}
		if _, err := client.Version(ctx); err == nil {
			logger.New("Mihomo").Info("mihomo 主进程已启动",
				logger.F("pid", p.pid),
				logger.F("controller", ctrlAddr),
			)
			return nil
		}
		timer := time.NewTimer(80 * time.Millisecond)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}
	_ = cmd.Process.Kill()
	return fmt.Errorf("mihomo 控制器超时未就绪 (%s): %s", ctrlAddr, readLogTail(logPath, 500))
}

func (m *MihomoManager) watchProcess(p *mihomoProcess) {
	err := p.cmd.Wait()
	close(p.done)

	m.mu.Lock()
	unexpected := !m.stopping && m.proc == p
	var affectedKeys []string
	if unexpected {
		m.proc = nil
		for key, slot := range m.slots {
			if slot != nil && slot.RefCount > 0 {
				affectedKeys = append(affectedKeys, key)
			}
		}
	}
	cb := m.OnBridgeDied
	m.mu.Unlock()

	if unexpected && cb != nil {
		sort.Strings(affectedKeys)
		if err == nil {
			err = errors.New("mihomo 进程意外退出")
		}
		for _, key := range affectedKeys {
			cb(key, err)
		}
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
	hasWork := len(m.slots) > 0 || len(m.tempProbes) > 0
	running := m.isRunningLocked()
	m.mu.Unlock()

	if !removed || !running {
		return
	}
	if hasWork {
		_ = m.syncAndReloadLocked(context.Background(), nil)
	}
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
