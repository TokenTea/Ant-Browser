package proxy

import (
	"encoding/base64"
	"fmt"
	"net"
	"strconv"
	"strings"
)

// ProxyEndpoint extracts host:port from any supported single-node config for TCP reachability probing.
func ProxyEndpoint(src string) (string, error) {
	return proxyEndpoint(src)
}

// proxyEndpoint extracts host:port from any supported single-node config for TCP reachability probing.
func proxyEndpoint(src string) (string, error) {
	src = strings.TrimSpace(src)
	if src == "" {
		return "", fmt.Errorf("代理配置为空")
	}
	if strings.EqualFold(src, "direct://") {
		return "", fmt.Errorf("直连模式无上游代理端口")
	}
	mapping, err := proxyConfigToMapping(src)
	if err != nil {
		return "", err
	}
	server := strings.Trim(strings.TrimSpace(getMapString(mapping, "server")), "[]")
	port := getMapInt(mapping, "port")
	if port <= 0 {
		if ports := getMapString(mapping, "ports"); ports != "" {
			port = parsePortRangeStart(ports)
		}
	}
	if server == "" || port <= 0 {
		return "", fmt.Errorf("无法解析代理地址与端口")
	}
	return net.JoinHostPort(server, strconv.Itoa(port)), nil
}

func splitHostPortLenient(hostport string) (string, int, error) {
	hostport = strings.TrimSpace(hostport)
	if hostport == "" {
		return "", 0, fmt.Errorf("缺少代理地址")
	}
	if host, portText, err := net.SplitHostPort(hostport); err == nil {
		trimmedPort := strings.TrimSpace(portText)
		port, convErr := strconv.Atoi(trimmedPort)
		if convErr != nil || port <= 0 || port > 65535 {
			return "", 0, fmt.Errorf("代理端口无效: %s", portText)
		}
		return strings.Trim(strings.TrimSpace(host), "[]"), port, nil
	}
	idx := strings.LastIndex(hostport, ":")
	if idx <= 0 || idx == len(hostport)-1 {
		return "", 0, fmt.Errorf("无法解析代理地址: %s", hostport)
	}
	host := strings.Trim(strings.TrimSpace(hostport[:idx]), "[]")
	portText := strings.TrimSpace(hostport[idx+1:])
	port, err := strconv.Atoi(portText)
	if host == "" || err != nil || port <= 0 || port > 65535 {
		return "", 0, fmt.Errorf("无法解析代理地址: %s", hostport)
	}
	return host, port, nil
}

func toStringMap(input interface{}) map[string]interface{} {
	switch v := input.(type) {
	case map[string]interface{}:
		return v
	case map[interface{}]interface{}:
		out := map[string]interface{}{}
		for k, val := range v {
			out[fmt.Sprint(k)] = val
		}
		return out
	}
	return nil
}

func getMapString(m map[string]interface{}, key string) string {
	v, ok := m[key]
	if !ok || v == nil {
		return ""
	}
	switch s := v.(type) {
	case string:
		return strings.TrimSpace(s)
	case int:
		return strconv.Itoa(s)
	case int64:
		return strconv.FormatInt(s, 10)
	case float64:
		return strconv.Itoa(int(s))
	case bool:
		if s {
			return "true"
		}
		return "false"
	}
	return strings.TrimSpace(fmt.Sprint(v))
}

func getMapInt(m map[string]interface{}, key string) int {
	v, ok := m[key]
	if !ok {
		return 0
	}
	switch s := v.(type) {
	case int:
		return s
	case int64:
		return int(s)
	case float64:
		return int(s)
	case string:
		trimmed := strings.TrimSpace(s)
		if trimmed == "" {
			return 0
		}
		value, err := strconv.Atoi(trimmed)
		if err != nil {
			return 0
		}
		return value
	}
	return 0
}

func getMapBool(m map[string]interface{}, key string) bool {
	v, ok := m[key]
	if !ok {
		return false
	}
	switch s := v.(type) {
	case bool:
		return s
	case string:
		return strings.ToLower(strings.TrimSpace(s)) == "true"
	case int:
		return s != 0
	case float64:
		return int(s) != 0
	}
	return false
}

func firstNonEmptyMapString(m map[string]interface{}, keys ...string) string {
	for _, key := range keys {
		if value := getMapString(m, key); value != "" {
			return value
		}
	}
	return ""
}

func parsePortRangeStart(portRange string) int {
	portRange = strings.TrimSpace(portRange)
	if portRange == "" {
		return 0
	}
	head := portRange
	if idx := strings.IndexAny(portRange, "-~"); idx > 0 {
		head = portRange[:idx]
	}
	port, err := strconv.Atoi(strings.TrimSpace(head))
	if err != nil || port <= 0 {
		return 0
	}
	return port
}

func decodeBase64String(raw string) ([]byte, error) {
	if raw == "" {
		return nil, fmt.Errorf("base64 内容为空")
	}
	raw = strings.NewReplacer("\r", "", "\n", "", " ", "").Replace(raw)
	if data, err := base64.StdEncoding.DecodeString(raw); err == nil {
		return data, nil
	}
	if data, err := base64.RawStdEncoding.DecodeString(raw); err == nil {
		return data, nil
	}
	if data, err := base64.URLEncoding.DecodeString(raw); err == nil {
		return data, nil
	}
	if data, err := base64.RawURLEncoding.DecodeString(raw); err == nil {
		return data, nil
	}
	return nil, fmt.Errorf("base64 解析失败")
}
