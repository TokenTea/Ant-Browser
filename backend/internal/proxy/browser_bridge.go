package proxy

import (
	"fmt"
	"net/url"
	"strconv"
	"strings"
)

type directProxyBridgeSpec struct {
	Scheme   string
	Server   string
	Port     int
	Username string
	Password string
}

// RequiresLocalProxyBridgeForBrowser returns true for http/https/socks5 proxies with credentials,
// because Chromium --proxy-server silently drops embedded username/password credentials.
func RequiresLocalProxyBridgeForBrowser(src string) bool {
	spec, err := parseDirectProxyBridgeSpec(src)
	return err == nil && spec != nil
}

func parseDirectProxyBridgeSpec(src string) (*directProxyBridgeSpec, error) {
	raw := strings.TrimSpace(src)
	if raw == "" {
		return nil, nil
	}
	lowerRaw := strings.ToLower(raw)
	if !strings.HasPrefix(lowerRaw, "http://") &&
		!strings.HasPrefix(lowerRaw, "https://") &&
		!strings.HasPrefix(lowerRaw, "socks5://") &&
		!strings.HasPrefix(lowerRaw, "socks5h://") {
		return nil, nil
	}
	normalized := raw
	if strings.HasPrefix(lowerRaw, "socks5h://") {
		normalized = "socks5://" + raw[len("socks5h://"):]
	}

	parsed, err := url.Parse(normalized)
	if err != nil {
		return nil, fmt.Errorf("代理地址解析失败: %w", err)
	}

	scheme := strings.ToLower(strings.TrimSpace(parsed.Scheme))
	switch scheme {
	case "socks5", "http", "https":
		if parsed.User == nil {
			return nil, nil
		}
		username := strings.TrimSpace(parsed.User.Username())
		if username == "" {
			return nil, nil
		}
		server := strings.TrimSpace(parsed.Hostname())
		if server == "" {
			return nil, fmt.Errorf("代理地址缺少主机名")
		}
		port, err := strconv.Atoi(parsed.Port())
		if err != nil || port < 1 || port > 65535 {
			return nil, fmt.Errorf("代理端口无效")
		}
		password, _ := parsed.User.Password()
		return &directProxyBridgeSpec{
			Scheme:   scheme,
			Server:   server,
			Port:     port,
			Username: username,
			Password: password,
		}, nil
	default:
		return nil, nil
	}
}
