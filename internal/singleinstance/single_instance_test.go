package singleinstance

import (
	"bufio"
	"net"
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
