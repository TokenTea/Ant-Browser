package proxy

import (
	"ant-chrome/backend/internal/fsutil"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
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

// nextAvailablePort allocates a free local TCP+UDP port on 127.0.0.1 (Mihomo mixed listeners bind both when udp=true).
func nextAvailablePort() (int, error) {
	return nextAvailablePortWithRetry(16)
}

func nextAvailablePortWithRetry(maxRetries int) (int, error) {
	for i := 0; i < maxRetries; i++ {
		listener, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			continue
		}
		port := listener.Addr().(*net.TCPAddr).Port
		udpConn, udpErr := net.ListenPacket("udp", fmt.Sprintf("127.0.0.1:%d", port))
		_ = listener.Close()
		if udpErr != nil {
			continue
		}
		_ = udpConn.Close()
		verifyListener, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
		if err != nil {
			continue
		}
		_ = verifyListener.Close()
		return port, nil
	}
	return 0, fmt.Errorf("无法分配可用本地端口，已重试 %d 次", maxRetries)
}
