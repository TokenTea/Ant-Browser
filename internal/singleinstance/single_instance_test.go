package singleinstance

import (
	"bufio"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestAcquireWithPayloadForwardsOpenURL(t *testing.T) {
	tempDir := t.TempDir()
	t.Setenv("LOCALAPPDATA", tempDir)
	t.Setenv("XDG_DATA_HOME", tempDir)

	guard, primary, err := Acquire(tempDir)
	if err != nil {
		t.Fatalf("primary Acquire() error = %v", err)
	}
	if !primary {
		t.Fatalf("primary Acquire() primary = false, want true")
	}
	defer guard.Close()

	done := make(chan ActivationRequest, 1)
	go func() {
		req := <-guard.Activations()
		done <- req
		req.Complete()
	}()

	targetURL := "https://github.com/login/device"
	secondGuard, secondPrimary, err := AcquireWithPayload(tempDir, targetURL)
	if err != nil {
		t.Fatalf("secondary AcquireWithPayload() error = %v", err)
	}
	if secondPrimary {
		secondGuard.Close()
		t.Fatalf("secondary AcquireWithPayload() primary = true, want false")
	}

	select {
	case req := <-done:
		if req.OpenURL != targetURL {
			t.Fatalf("ActivationRequest.OpenURL = %q, want %q", req.OpenURL, targetURL)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for forwarded ActivationRequest")
	}
}

func TestSingleInstanceAcceptsLegacyActivateLine(t *testing.T) {
	tempDir := t.TempDir()
	t.Setenv("LOCALAPPDATA", tempDir)
	t.Setenv("XDG_DATA_HOME", tempDir)

	guard, primary, err := Acquire(tempDir)
	if err != nil || !primary {
		t.Fatalf("Acquire() failed: primary=%v err=%v", primary, err)
	}
	defer guard.Close()

	done := make(chan ActivationRequest, 1)
	go func() {
		req := <-guard.Activations()
		done <- req
		req.Complete()
	}()

	conn, err := net.DialTimeout("tcp", guard.listener.Addr().String(), time.Second)
	if err != nil {
		t.Fatalf("net.DialTimeout() error = %v", err)
	}
	defer conn.Close()

	if _, err := conn.Write([]byte("activate\n")); err != nil {
		t.Fatalf("conn.Write() error = %v", err)
	}
	resp, err := bufio.NewReader(conn).ReadString('\n')
	if err != nil {
		t.Fatalf("ReadString() error = %v", err)
	}
	if resp != "ok\n" {
		t.Fatalf("response = %q, want %q", resp, "ok\\n")
	}

	select {
	case req := <-done:
		if req.OpenURL != "" {
			t.Fatalf("legacy ActivationRequest.OpenURL = %q, want empty", req.OpenURL)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for legacy ActivationRequest")
	}
}

func TestAcquireWithPayloadForwardsOver8KBURLAndRejectsOversized(t *testing.T) {
	tempDir := t.TempDir()
	t.Setenv("LOCALAPPDATA", tempDir)
	t.Setenv("XDG_DATA_HOME", tempDir)

	guard, primary, err := Acquire(tempDir)
	if err != nil || !primary {
		t.Fatalf("Acquire() failed: primary=%v err=%v", primary, err)
	}
	defer guard.Close()

	done := make(chan ActivationRequest, 1)
	go func() {
		req := <-guard.Activations()
		done <- req
		req.Complete()
	}()

	largeURL := "https://example.com/oauth/callback?state=" + strings.Repeat("a", 16*1024)
	secondGuard, secondPrimary, err := AcquireWithPayload(tempDir, largeURL)
	if err != nil {
		t.Fatalf("AcquireWithPayload(>8KB) error = %v", err)
	}
	if secondPrimary {
		secondGuard.Close()
		t.Fatal("expected secondary instance for >8KB payload")
	}

	select {
	case req := <-done:
		if req.OpenURL != largeURL {
			t.Fatalf("forwarded URL len = %d, want %d", len(req.OpenURL), len(largeURL))
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for >8KB ActivationRequest")
	}

	// 超过 64KB 上限的负载必须被安全拒绝，不能触发激活或截断。
	oversized := `{"action":"activate","openUrl":"https://example.com/` + strings.Repeat("b", maxSingleInstanceMessageBytes+256) + "\"}\n"
	conn, dialErr := net.DialTimeout("tcp", guard.listener.Addr().String(), time.Second)
	if dialErr != nil {
		t.Fatalf("net.DialTimeout() error = %v", dialErr)
	}
	_, _ = conn.Write([]byte(oversized))
	_, _ = bufio.NewReader(conn).ReadString('\n')
	_ = conn.Close()

	select {
	case req := <-guard.Activations():
		req.Complete()
		t.Fatalf("oversized payload unexpectedly triggered activation (len=%d)", len(req.OpenURL))
	case <-time.After(150 * time.Millisecond):
	}
}

func TestAcquireWithPayloadClientDeadlineCoversSlowActivation(t *testing.T) {
	tempDir := t.TempDir()
	t.Setenv("LOCALAPPDATA", tempDir)
	t.Setenv("XDG_DATA_HOME", tempDir)

	guard, primary, err := Acquire(tempDir)
	if err != nil || !primary {
		t.Fatalf("Acquire() failed: primary=%v err=%v", primary, err)
	}
	defer guard.Close()

	done := make(chan ActivationRequest, 1)
	go func() {
		req := <-guard.Activations()
		// 模拟旧客户端 1.2s 超时场景：处理耗时 1.5s，仍在服务端 3s 上限和客户端 6s deadline 内
		time.Sleep(1500 * time.Millisecond)
		done <- req
		req.Complete()
	}()

	secondGuard, secondPrimary, err := AcquireWithPayload(tempDir, "https://example.com/slow")
	if err != nil {
		t.Fatalf("AcquireWithPayload() error = %v", err)
	}
	if secondPrimary {
		secondGuard.Close()
		t.Fatal("expected secondary instance")
	}

	select {
	case req := <-done:
		if req.OpenURL != "https://example.com/slow" {
			t.Fatalf("OpenURL = %q", req.OpenURL)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for slow ActivationRequest")
	}
}

func TestAcquireWithPayloadRetriesDuringShutdownRace(t *testing.T) {
	tempDir := t.TempDir()
	t.Setenv("LOCALAPPDATA", tempDir)
	t.Setenv("XDG_DATA_HOME", tempDir)

	stateRoot := singleInstanceStateRoot(tempDir)
	if err := os.MkdirAll(stateRoot, 0o755); err != nil {
		t.Fatal(err)
	}
	lockPath := filepath.Join(stateRoot, singleInstanceLockFile)
	lock, acquired, err := tryLockSingleInstanceFile(lockPath)
	if err != nil || !acquired {
		t.Fatalf("tryLockSingleInstanceFile() failed: acquired=%v err=%v", acquired, err)
	}

	// 模拟正在退出的主实例：锁文件仍被占用且无可用监听端口，200ms 后释放锁文件。
	go func() {
		time.Sleep(200 * time.Millisecond)
		_ = lock.Close()
	}()

	guard, primary, err := AcquireWithPayload(tempDir, "")
	if err != nil {
		t.Fatalf("AcquireWithPayload() should succeed on retry after transient lock release, got err=%v", err)
	}
	if !primary || guard == nil {
		t.Fatalf("expected retry to acquire primary lock, got primary=%v guard=%v", primary, guard)
	}
	guard.Close()
}
