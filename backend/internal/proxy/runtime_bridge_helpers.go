package proxy

import (
	"ant-chrome/backend/internal/fsutil"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"math/rand/v2"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

func computeNodeKey(src string) string {
	h := sha256.Sum256([]byte(strings.TrimSpace(src)))
	return hex.EncodeToString(h[:])
}

// ComputeBridgeKey computes a stable, deterministic cache key for a proxy config and DNS setting.
func ComputeBridgeKey(proxyConfig string, dnsServers string) string {
	src := normalizeNodeScheme(proxyConfig)
	dns := strings.TrimSpace(dnsServers)
	if dns == "" {
		return computeNodeKey(src + "\x00mihomo")
	}
	return computeNodeKey(src + "\x00" + dns + "\x00mihomo")
}

func normalizeNodeScheme(src string) string {
	return strings.TrimSpace(src)
}

func resolveEnvPath(path string, appRoot string) string {
	path = fsutil.NormalizePathInput(path)
	if path == "" {
		return ""
	}
	if filepath.IsAbs(path) {
		return path
	}
	if appRoot != "" {
		candidate := filepath.Join(appRoot, path)
		if _, err := os.Stat(candidate); err == nil {
			return candidate
		}
	}
	if exePath, err := os.Executable(); err == nil {
		candidate := filepath.Join(filepath.Dir(exePath), path)
		if _, err := os.Stat(candidate); err == nil {
			return candidate
		}
	}
	if cwd, err := os.Getwd(); err == nil {
		candidate := filepath.Join(cwd, path)
		if _, err := os.Stat(candidate); err == nil {
			return candidate
		}
	}
	return path
}

func waitTCPPortReadyContext(ctx context.Context, host string, port int, timeout time.Duration) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	deadline := time.Now().Add(timeout)
	address := net.JoinHostPort(host, strconv.Itoa(port))
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		probeTimeout := 200 * time.Millisecond
		if remaining := time.Until(deadline); remaining > 0 && remaining < probeTimeout {
			probeTimeout = remaining
		}
		dialer := &net.Dialer{Timeout: probeTimeout}
		conn, err := dialer.DialContext(ctx, "tcp", address)
		if err == nil {
			_ = conn.Close()
			return nil
		}
		if ctxErr := ctx.Err(); ctxErr != nil {
			return ctxErr
		}
		if time.Now().After(deadline) {
			return err
		}
		pause := 80 * time.Millisecond
		if remaining := time.Until(deadline); remaining > 0 && remaining < pause {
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
		case <-timer.C:
		}
	}
}

const (
	defaultPortAllocRetries = 32
	randomPortRangeMin      = 20000
	randomPortRangeMax      = 60000
)

// nextAvailablePort allocates a free local TCP+UDP port on 127.0.0.1 (Mihomo mixed listeners bind both when udp=true).
func nextAvailablePort() (int, error) {
	return nextAvailablePortExcluding(nil)
}

func nextAvailablePortExcluding(excluded map[int]struct{}) (int, error) {
	return nextAvailablePortWithRetryExcluding(defaultPortAllocRetries, excluded)
}

func nextAvailablePortWithRetry(maxRetries int) (int, error) {
	return nextAvailablePortWithRetryExcluding(maxRetries, nil)
}

func nextAvailablePortWithRetryExcluding(maxRetries int, excluded map[int]struct{}) (int, error) {
	return nextAvailablePortWithBinders(
		maxRetries,
		func(addr string) (net.Listener, error) { return net.Listen("tcp", addr) },
		func(addr string) (net.PacketConn, error) { return net.ListenPacket("udp", addr) },
		func() int { return randomPortRangeMin + rand.IntN(randomPortRangeMax-randomPortRangeMin+1) },
		excluded,
	)
}

// nextAvailablePortWithBinders handles Windows environments where TCP and UDP excluded port ranges
// (e.g. Hyper-V/WSL2/WinNAT reservations) are disjoint and span hundreds of consecutive ports:
// initial attempts try both TCP-first and UDP-first ephemeral allocation so a UDP-only exclusion
// block is skipped immediately; subsequent retries probe random unprivileged ports outside the
// sequential OS ephemeral cursor. Ports in excluded are never returned.
func nextAvailablePortWithBinders(
	maxRetries int,
	listenTCP func(addr string) (net.Listener, error),
	listenUDP func(addr string) (net.PacketConn, error),
	randPort func() int,
	excluded map[int]struct{},
) (int, error) {
	isExcluded := func(port int) bool {
		if len(excluded) == 0 {
			return false
		}
		_, blocked := excluded[port]
		return blocked
	}

	tryTCPFirst := func() (int, bool) {
		listener, err := listenTCP("127.0.0.1:0")
		if err != nil {
			return 0, false
		}
		tcpAddr, ok := listener.Addr().(*net.TCPAddr)
		if !ok || tcpAddr.Port <= 0 || isExcluded(tcpAddr.Port) {
			_ = listener.Close()
			return 0, false
		}
		port := tcpAddr.Port
		udpConn, udpErr := listenUDP(fmt.Sprintf("127.0.0.1:%d", port))
		_ = listener.Close()
		if udpErr != nil {
			return 0, false
		}
		_ = udpConn.Close()
		return port, true
	}

	tryUDPFirst := func() (int, bool) {
		udpConn, err := listenUDP("127.0.0.1:0")
		if err != nil {
			return 0, false
		}
		udpAddr, ok := udpConn.LocalAddr().(*net.UDPAddr)
		if !ok || udpAddr.Port <= 0 || isExcluded(udpAddr.Port) {
			_ = udpConn.Close()
			return 0, false
		}
		port := udpAddr.Port
		listener, tcpErr := listenTCP(fmt.Sprintf("127.0.0.1:%d", port))
		_ = udpConn.Close()
		if tcpErr != nil {
			return 0, false
		}
		_ = listener.Close()
		return port, true
	}

	trySpecificPort := func(port int) (int, bool) {
		if port <= 0 || port > 65535 || isExcluded(port) {
			return 0, false
		}
		addr := fmt.Sprintf("127.0.0.1:%d", port)
		listener, tcpErr := listenTCP(addr)
		if tcpErr != nil {
			return 0, false
		}
		udpConn, udpErr := listenUDP(addr)
		_ = listener.Close()
		if udpErr != nil {
			return 0, false
		}
		_ = udpConn.Close()
		return port, true
	}

	triedRandom := make(map[int]struct{})
	for i := 0; i < maxRetries; i++ {
		if i < 2 || randPort == nil {
			if port, ok := tryTCPFirst(); ok {
				return port, nil
			}
			if port, ok := tryUDPFirst(); ok {
				return port, nil
			}
			continue
		}
		candidate := randPort()
		if _, seen := triedRandom[candidate]; seen {
			continue
		}
		triedRandom[candidate] = struct{}{}
		if port, ok := trySpecificPort(candidate); ok {
			return port, nil
		}
	}
	return 0, fmt.Errorf("无法分配可用本地端口，已重试 %d 次", maxRetries)
}
