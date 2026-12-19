package singleinstance

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	singleInstanceLockFile        = "app-instance.lock"
	maxSingleInstanceMessageBytes = 64 * 1024
	singleInstanceDialTimeout     = 500 * time.Millisecond
	singleInstanceServerReadWait  = 2 * time.Second
	singleInstanceActivationWait  = 3 * time.Second
	singleInstanceClientDeadline  = singleInstanceServerReadWait + singleInstanceActivationWait + time.Second
)

type singleInstanceLockInfo struct {
	PID  int    `json:"pid"`
	Addr string `json:"addr"`
}

type Guard struct {
	lockPath   string
	lock       *singleInstanceFileLock
	listener   net.Listener
	activation chan ActivationRequest
}

type ActivationRequest struct {
	OpenURL string
	done    chan struct{}
}

type singleInstanceMessage struct {
	Action  string `json:"action"`
	OpenURL string `json:"openUrl,omitempty"`
}

func (r ActivationRequest) Complete() {
	if r.done != nil {
		close(r.done)
	}
}

func (g *Guard) Activations() <-chan ActivationRequest {
	if g == nil {
		return nil
	}
	return g.activation
}

func Acquire(appRoot string) (*Guard, bool, error) {
	return AcquireWithPayload(appRoot, "")
}

func AcquireWithPayload(appRoot string, openURL string) (*Guard, bool, error) {
	stateRoot := singleInstanceStateRoot(appRoot)
	if err := os.MkdirAll(stateRoot, 0o755); err != nil {
		return nil, false, fmt.Errorf("准备单实例状态目录失败: %w", err)
	}

	lockPath := filepath.Join(stateRoot, singleInstanceLockFile)
	for attempt := 0; attempt < 3; attempt++ {
		listener, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			return nil, false, fmt.Errorf("启动单实例监听失败: %w", err)
		}

		lock, acquired, err := tryLockSingleInstanceFile(lockPath)
		if err != nil {
			_ = listener.Close()
			return nil, false, fmt.Errorf("创建单实例锁失败: %w", err)
		}
		if acquired {
			info := singleInstanceLockInfo{PID: os.Getpid(), Addr: listener.Addr().String()}
			if encodeErr := writeSingleInstanceLockInfo(lock.file, info); encodeErr != nil {
				_ = lock.Close()
				_ = listener.Close()
				return nil, false, fmt.Errorf("写入单实例锁失败: %w", encodeErr)
			}
			guard := &Guard{
				lockPath:   lockPath,
				lock:       lock,
				listener:   listener,
				activation: make(chan ActivationRequest, 8),
			}
			go guard.serve()
			return guard, true, nil
		}

		_ = listener.Close()
		if signalExistingSingleInstance(lockPath, openURL) {
			return nil, false, nil
		}
		if attempt < 2 {
			time.Sleep(100 * time.Millisecond)
		}
	}

	return nil, false, fmt.Errorf("单实例锁被占用且无法唤醒已有应用")
}

func writeSingleInstanceLockInfo(file *os.File, info singleInstanceLockInfo) error {
	if file == nil {
		return fmt.Errorf("单实例锁文件未打开")
	}
	if err := file.Truncate(0); err != nil {
		return err
	}
	if _, err := file.Seek(0, 0); err != nil {
		return err
	}
	if err := json.NewEncoder(file).Encode(info); err != nil {
		return err
	}
	return file.Sync()
}

func buildSingleInstanceMessagePayload(openURL string) ([]byte, error) {
	trimmedURL := strings.TrimSpace(openURL)
	var payload []byte
	if trimmedURL == "" {
		payload = []byte("activate\n")
	} else {
		raw, err := json.Marshal(singleInstanceMessage{
			Action:  "activate",
			OpenURL: trimmedURL,
		})
		if err != nil {
			return nil, err
		}
		payload = append(raw, '\n')
	}
	if len(payload) > maxSingleInstanceMessageBytes {
		return nil, fmt.Errorf("单实例激活消息超过大小限制 (%d bytes)", maxSingleInstanceMessageBytes)
	}
	return payload, nil
}

func parseSingleInstanceMessageLine(raw string) (string, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", false
	}
	if trimmed == "activate" {
		return "", true
	}
	if !strings.HasPrefix(trimmed, "{") {
		return "", false
	}
	var msg singleInstanceMessage
	if err := json.Unmarshal([]byte(trimmed), &msg); err != nil {
		return "", false
	}
	if strings.TrimSpace(msg.Action) != "activate" {
		return "", false
	}
	return strings.TrimSpace(msg.OpenURL), true
}

func signalExistingSingleInstance(lockPath string, openURL string) bool {
	payload, payloadErr := buildSingleInstanceMessagePayload(openURL)
	if payloadErr != nil {
		log.Printf("构造单实例唤醒消息失败: %v", payloadErr)
		return false
	}
	for attempt := 0; attempt < 5; attempt++ {
		info, err := readSingleInstanceLock(lockPath)
		if err == nil && strings.TrimSpace(info.Addr) != "" {
			grantExistingSingleInstanceForeground(info.PID)
			conn, dialErr := net.DialTimeout("tcp", info.Addr, singleInstanceDialTimeout)
			if dialErr == nil {
				_ = conn.SetDeadline(time.Now().Add(singleInstanceClientDeadline))
				_, writeErr := conn.Write(payload)
				var resp string
				var readErr error
				if writeErr == nil {
					resp, readErr = bufio.NewReader(conn).ReadString('\n')
				}
				_ = conn.Close()
				if writeErr == nil && readErr == nil && strings.TrimSpace(resp) == "ok" {
					ActivateExistingWindow(info.PID)
					return true
				}
			}
			ActivateExistingWindow(info.PID)
		}
		time.Sleep(120 * time.Millisecond)
	}
	return false
}

func readSingleInstanceLock(lockPath string) (singleInstanceLockInfo, error) {
	var info singleInstanceLockInfo
	data, err := os.ReadFile(lockPath)
	if err != nil {
		return info, err
	}
	if err := json.Unmarshal(data, &info); err != nil {
		return info, err
	}
	return info, nil
}

func (g *Guard) serve() {
	for {
		conn, err := g.listener.Accept()
		if err != nil {
			return
		}
		go g.handleConn(conn)
	}
}

func (g *Guard) handleConn(conn net.Conn) {
	defer conn.Close()
	_ = conn.SetReadDeadline(time.Now().Add(singleInstanceServerReadWait))
	reader := bufio.NewReader(io.LimitReader(conn, maxSingleInstanceMessageBytes+1))
	line, err := reader.ReadString('\n')
	if err != nil || len(line) > maxSingleInstanceMessageBytes {
		return
	}
	openURL, ok := parseSingleInstanceMessageLine(line)
	if !ok {
		return
	}
	done := make(chan struct{})
	select {
	case g.activation <- ActivationRequest{OpenURL: openURL, done: done}:
		select {
		case <-done:
		case <-time.After(singleInstanceActivationWait):
		}
	default:
	}
	_, _ = conn.Write([]byte("ok\n"))
}

func (g *Guard) Close() {
	if g == nil {
		return
	}
	if err := g.listener.Close(); err != nil {
		log.Printf("关闭单实例监听失败: %v", err)
	}
	if g.lock != nil {
		if err := g.lock.Close(); err != nil {
			log.Printf("释放单实例锁失败: %v", err)
		}
	}
	_ = os.Remove(g.lockPath)
}
