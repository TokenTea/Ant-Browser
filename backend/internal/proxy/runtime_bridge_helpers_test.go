package proxy

import (
	"errors"
	"net"
	"strconv"
	"strings"
	"testing"
	"time"
)

type stubListener struct {
	addr *net.TCPAddr
}

func (s *stubListener) Accept() (net.Conn, error) { return nil, errors.New("not implemented") }
func (s *stubListener) Close() error              { return nil }
func (s *stubListener) Addr() net.Addr            { return s.addr }

type stubPacketConn struct {
	addr *net.UDPAddr
}

func (s *stubPacketConn) ReadFrom([]byte) (int, net.Addr, error) {
	return 0, nil, errors.New("not implemented")
}
func (s *stubPacketConn) WriteTo([]byte, net.Addr) (int, error) {
	return 0, errors.New("not implemented")
}
func (s *stubPacketConn) Close() error                       { return nil }
func (s *stubPacketConn) LocalAddr() net.Addr                { return s.addr }
func (s *stubPacketConn) SetDeadline(time.Time) error        { return nil }
func (s *stubPacketConn) SetReadDeadline(time.Time) error    { return nil }
func (s *stubPacketConn) SetWriteDeadline(time.Time) error   { return nil }

func parseStubAddrPort(addr string) int {
	_, portStr, err := net.SplitHostPort(addr)
	if err != nil {
		return 0
	}
	port, _ := strconv.Atoi(portStr)
	return port
}

func TestComputeBridgeKeyIncludesDNS(t *testing.T) {
	proxyConfig := "  vless://example.com:443  "
	key1 := ComputeBridgeKey(proxyConfig, "1.1.1.1")
	if key1 == "" {
		t.Fatal("bridge key is empty")
	}
	if key1 == ComputeBridgeKey(proxyConfig, "8.8.8.8") {
		t.Fatal("bridge key ignored DNS settings")
	}
	if key1 == ComputeBridgeKey(proxyConfig, "") {
		t.Fatal("bridge key ignored empty DNS vs configured DNS")
	}
}

func TestNextAvailablePortEscapesDisjointWindowsUDPExclusionBlock(t *testing.T) {
	// Simulate Windows TCP ephemeral cursor walking inside a 500-port UDP exclusion block (53498..53997),
	// while UDP ephemeral cursor skips that block and returns 54100.
	nextTCP := 53498
	nextUDP := 54100
	listenTCP := func(addr string) (net.Listener, error) {
		port := parseStubAddrPort(addr)
		if port == 0 {
			port = nextTCP
			nextTCP++
		}
		return &stubListener{addr: &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: port}}, nil
	}
	listenUDP := func(addr string) (net.PacketConn, error) {
		port := parseStubAddrPort(addr)
		if port == 0 {
			port = nextUDP
			nextUDP++
		}
		if port >= 53498 && port <= 53997 {
			return nil, errors.New("bind: An attempt was made to access a socket in a way forbidden by its access permissions")
		}
		return &stubPacketConn{addr: &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: port}}, nil
	}

	got, err := nextAvailablePortWithBinders(16, listenTCP, listenUDP, func() int { return 30000 }, nil)
	if err != nil {
		t.Fatalf("nextAvailablePortWithBinders error: %v", err)
	}
	if got != 54100 {
		t.Fatalf("allocated port = %d, want 54100 from UDP-first fallback", got)
	}
}

func TestNextAvailablePortFallsBackToRandomWhenBothEphemeralCursorsBlocked(t *testing.T) {
	nextTCP := 53500 // UDP-excluded range
	nextUDP := 50100 // TCP-excluded range
	listenTCP := func(addr string) (net.Listener, error) {
		port := parseStubAddrPort(addr)
		if port == 0 {
			port = nextTCP
			nextTCP++
		}
		if port >= 50060 && port <= 50359 {
			return nil, errors.New("tcp excluded")
		}
		return &stubListener{addr: &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: port}}, nil
	}
	listenUDP := func(addr string) (net.PacketConn, error) {
		port := parseStubAddrPort(addr)
		if port == 0 {
			port = nextUDP
			nextUDP++
		}
		if port >= 53498 && port <= 53997 {
			return nil, errors.New("udp excluded")
		}
		return &stubPacketConn{addr: &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: port}}, nil
	}

	candidates := []int{53600, 50120, 32123}
	idx := 0
	got, err := nextAvailablePortWithBinders(8, listenTCP, listenUDP, func() int {
		p := candidates[idx]
		if idx+1 < len(candidates) {
			idx++
		}
		return p
	}, nil)
	if err != nil {
		t.Fatalf("nextAvailablePortWithBinders error: %v", err)
	}
	if got != 32123 {
		t.Fatalf("allocated port = %d, want 32123 from random fallback", got)
	}
}

func TestNextAvailablePortSkipsExcludedReservedPorts(t *testing.T) {
	nextTCP := 54100
	nextUDP := 54101
	listenTCP := func(addr string) (net.Listener, error) {
		port := parseStubAddrPort(addr)
		if port == 0 {
			port = nextTCP
			nextTCP++
		}
		return &stubListener{addr: &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: port}}, nil
	}
	listenUDP := func(addr string) (net.PacketConn, error) {
		port := parseStubAddrPort(addr)
		if port == 0 {
			port = nextUDP
			nextUDP++
		}
		return &stubPacketConn{addr: &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: port}}, nil
	}

	excluded := map[int]struct{}{
		54100: {},
		54101: {},
		54102: {},
		33000: {},
	}
	candidates := []int{33000, 33001}
	idx := 0
	got, err := nextAvailablePortWithBinders(8, listenTCP, listenUDP, func() int {
		p := candidates[idx]
		if idx+1 < len(candidates) {
			idx++
		}
		return p
	}, excluded)
	if err != nil {
		t.Fatalf("nextAvailablePortWithBinders error: %v", err)
	}
	if _, wasExcluded := excluded[got]; wasExcluded {
		t.Fatalf("allocated excluded port %d", got)
	}
	if got != 54103 && got != 33001 {
		t.Fatalf("allocated port = %d, want non-excluded port (54103 or 33001)", got)
	}
}

func TestNextAvailablePortReturnsRetryErrorWhenAllAttemptsFail(t *testing.T) {
	failTCP := func(string) (net.Listener, error) { return nil, errors.New("tcp unavailable") }
	failUDP := func(string) (net.PacketConn, error) { return nil, errors.New("udp unavailable") }

	_, err := nextAvailablePortWithBinders(4, failTCP, failUDP, func() int { return 31000 }, nil)
	if err == nil || !strings.Contains(err.Error(), "已重试 4 次") {
		t.Fatalf("error = %v, want retry count message", err)
	}
}

func TestNextAvailablePortRealStressAllocation(t *testing.T) {
	for i := 0; i < 40; i++ {
		port, err := nextAvailablePort()
		if err != nil {
			t.Fatalf("iteration %d: nextAvailablePort failed: %v", i, err)
		}
		if port <= 0 || port > 65535 {
			t.Fatalf("iteration %d: invalid port %d", i, port)
		}
	}
}
