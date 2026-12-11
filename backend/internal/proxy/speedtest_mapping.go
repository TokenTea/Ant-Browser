package proxy

import (
	"ant-chrome/backend/internal/config"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const ProxyKernelMihomo = "mihomo"
const ProxyKernelNative = "native"

// DetectProxyProtocol inspects a node config or URI and returns its normalized protocol name.
func DetectProxyProtocol(proxyConfig string) string {
	src := strings.TrimSpace(proxyConfig)
	l := strings.ToLower(src)
	if src == "" || strings.EqualFold(src, "direct://") {
		return "direct"
	}
	if IsChainProxyConfig(src) {
		return "chain"
	}
	if strings.HasPrefix(l, "http://") || strings.HasPrefix(l, "https://") {
		return "http"
	}
	if strings.HasPrefix(l, "socks5://") || strings.HasPrefix(l, "socks5h://") {
		return "socks5"
	}
	if nodeType := clashNodeType(src); nodeType != "" {
		return nodeType
	}
	for _, prefix := range []string{"vmess://", "vless://", "trojan://", "ss://", "ssr://", "hysteria2://", "hy2://", "hysteria://", "tuic://", "anytls://"} {
		if strings.HasPrefix(l, prefix) {
			p := strings.TrimSuffix(prefix, "://")
			if p == "hy2" {
				return "hysteria2"
			}
			return p
		}
	}
	return "unknown"
}

// ValidateProxyConfig validates a single node, direct://, standard URL, Clash YAML, or chain:// config.
func ValidateProxyConfig(proxyConfig string, proxies []config.BrowserProxy, proxyId string) (bool, string) {
	src := strings.TrimSpace(proxyConfig)
	if proxyId != "" {
		found := false
		for _, item := range proxies {
			if strings.EqualFold(item.ProxyId, proxyId) {
				if src == "" {
					src = strings.TrimSpace(item.ProxyConfig)
				}
				found = true
				break
			}
		}
		if !found && src == "" {
			return false, fmt.Sprintf("代理链路不可用：代理池节点已不存在（proxyId=%s）。请重新选择代理后再启动。", proxyId)
		}
	}
	if src == "" || strings.EqualFold(src, "direct://") {
		return true, ""
	}
	if IsChainProxyConfig(src) {
		if len(proxies) > 0 {
			if _, err := ResolveChainHops(src, proxies); err != nil {
				return false, err.Error()
			}
			// Verify each hop converts cleanly to a Mihomo mapping.
			if _, _, _, err := BuildMihomoProxiesForTarget("validate", src, proxies, ""); err != nil {
				return false, err.Error()
			}
			return true, ""
		}
		if _, err := ParseChainHopIDs(src); err != nil {
			return false, err.Error()
		}
		return true, ""
	}

	mapping, err := proxyConfigToMapping(src)
	if err != nil {
		return false, fmt.Sprintf("代理配置解析失败: %v", err)
	}
	if getMapString(mapping, "type") == "" || getMapString(mapping, "server") == "" {
		return false, "代理配置缺少必要的节点类型或服务器地址"
	}
	return true, ""
}

// RequiresBridge returns true when the target requires the built-in Mihomo bridge for browser traffic.
func RequiresBridge(proxyConfig string, proxies []config.BrowserProxy, proxyId string) bool {
	src := strings.TrimSpace(resolveProxyConfig(proxyConfig, proxies, proxyId))
	if src == "" || strings.EqualFold(src, "direct://") {
		return false
	}
	if IsChainProxyConfig(src) {
		return true
	}
	l := strings.ToLower(src)
	if strings.HasPrefix(l, "http://") || strings.HasPrefix(l, "https://") || strings.HasPrefix(l, "socks5://") {
		// Unauthenticated local HTTP/SOCKS5 proxies can pass directly to Chromium/Go net stack;
		// authenticated standard proxies must go through Mihomo because Chromium --proxy-server drops credentials.
		return RequiresLocalProxyBridgeForBrowser(src)
	}
	return true
}

func proxyConfigToMapping(src string) (map[string]any, error) {
	src = strings.TrimSpace(src)
	l := strings.ToLower(src)

	if strings.HasPrefix(l, "http://") {
		return parseStandardProxy(src, "http", false)
	}
	if strings.HasPrefix(l, "https://") {
		return parseStandardProxy(src, "http", true)
	}
	if strings.HasPrefix(l, "socks5://") || strings.HasPrefix(l, "socks5h://") {
		return parseStandardProxy(src, "socks5", false)
	}
	if strings.HasPrefix(l, "ss://") {
		return parseSSURIToMapping(src)
	}
	if strings.HasPrefix(l, "ssr://") {
		return parseSSRURIToMapping(src)
	}
	if strings.HasPrefix(l, "vmess://") {
		return parseVMessURIToMapping(src)
	}
	if strings.HasPrefix(l, "vless://") {
		return parseVLESSURIToMapping(src)
	}
	if strings.HasPrefix(l, "trojan://") {
		return parseTrojanURIToMapping(src)
	}
	if strings.HasPrefix(l, "hy2://") {
		src = "hysteria2://" + src[len("hy2://"):]
		l = "hysteria2://" + l[len("hy2://"):]
	}
	if strings.HasPrefix(l, "hysteria://") || strings.HasPrefix(l, "hysteria2://") || strings.HasPrefix(l, "tuic://") || strings.HasPrefix(l, "anytls://") {
		outbound, err := BuildSingBoxOutbound(src)
		if err != nil {
			return nil, err
		}
		return singBoxOutboundToMihomoMapping(outbound)
	}

	if strings.Contains(l, "://") && !strings.Contains(l, "type:") && !strings.HasPrefix(l, "clash://") {
		return nil, fmt.Errorf("URI 协议暂不支持: %s", l[:minInt(32, len(l))])
	}

	return parseClashYAMLToMapping(src)
}

func buildMihomoNode(src string) (map[string]interface{}, error) {
	return proxyConfigToMapping(src)
}

func parseClashYAMLToMapping(src string) (map[string]any, error) {
	payload, err := unmarshalClashPayload(src)
	if err != nil {
		return nil, fmt.Errorf("YAML 解析失败: %w", err)
	}
	node := pickClashNode(payload)
	if node == nil {
		return nil, fmt.Errorf("无法提取 Clash 节点")
	}
	nodeType := strings.ToLower(strings.TrimSpace(getMapString(node, "type")))
	if nodeType == "" {
		return nil, fmt.Errorf("Clash 节点缺少 type")
	}
	if getMapString(node, "server") == "" {
		return nil, fmt.Errorf("%s 节点缺少 server", nodeType)
	}
	if getMapInt(node, "port") == 0 && getMapString(node, "ports") == "" {
		return nil, fmt.Errorf("%s 节点缺少 port", nodeType)
	}
	cloned := cloneStringAnyMap(node)
	if _, ok := cloned["name"]; !ok || getMapString(cloned, "name") == "" {
		cloned["name"] = "mihomo-node"
	}
	return cloned, nil
}

func singBoxOutboundToMihomoMapping(outbound map[string]interface{}) (map[string]any, error) {
	proxyType := strings.ToLower(strings.TrimSpace(getMapString(outbound, "type")))
	if proxyType == "" {
		return nil, fmt.Errorf("节点缺少 type")
	}
	supported := map[string]bool{"hysteria": true, "hysteria2": true, "tuic": true, "anytls": true}
	if !supported[proxyType] {
		return nil, fmt.Errorf("无法转换节点类型为 Mihomo: %s", proxyType)
	}

	node := map[string]any{
		"name": "mihomo-node",
		"type": proxyType,
	}
	if server := getMapString(outbound, "server"); server != "" {
		node["server"] = server
	}
	if port := getMapInt(outbound, "server_port"); port > 0 {
		node["port"] = port
	}
	if ports := getMapString(outbound, "server_ports"); ports != "" {
		node["ports"] = strings.ReplaceAll(ports, ":", "-")
	}

	for _, key := range []string{"password", "uuid", "auth_str", "up_mbps", "down_mbps", "obfs", "congestion_control"} {
		if value, ok := outbound[key]; ok {
			node[key] = value
		}
	}
	if auth, ok := node["auth_str"]; ok {
		delete(node, "auth_str")
		node["auth-str"] = auth
	}
	if up, ok := node["up_mbps"]; ok {
		delete(node, "up_mbps")
		node["up"] = fmt.Sprintf("%v Mbps", up)
	}
	if down, ok := node["down_mbps"]; ok {
		delete(node, "down_mbps")
		node["down"] = fmt.Sprintf("%v Mbps", down)
	}
	if congestion, ok := node["congestion_control"]; ok {
		delete(node, "congestion_control")
		node["congestion-controller"] = congestion
	}
	if minIdleSession, ok := outbound["min_idle_session"]; ok {
		node["min-idle-session"] = minIdleSession
	}
	if obfs, ok := node["obfs"].(map[string]interface{}); ok {
		if obfsType := getMapString(obfs, "type"); obfsType != "" {
			node["obfs"] = obfsType
		}
		if obfsPassword := getMapString(obfs, "password"); obfsPassword != "" {
			node["obfs-password"] = obfsPassword
		}
	}

	if tls, ok := outbound["tls"].(map[string]interface{}); ok {
		if serverName := getMapString(tls, "server_name"); serverName != "" {
			node["sni"] = serverName
		}
		if _, exists := tls["insecure"]; exists {
			node["skip-cert-verify"] = getMapBool(tls, "insecure")
		}
		if alpn, exists := tls["alpn"]; exists {
			node["alpn"] = alpn
		}
		if utls, ok := tls["utls"].(map[string]interface{}); ok {
			if fingerprint := getMapString(utls, "fingerprint"); fingerprint != "" && proxyType == "anytls" {
				node["client-fingerprint"] = fingerprint
			}
		}
	}
	for _, key := range []string{"idle_session_check_interval", "idle_session_timeout"} {
		if value, ok := outbound[key]; ok {
			if seconds := durationSeconds(value); seconds > 0 {
				node[strings.ReplaceAll(key, "_", "-")] = seconds
			}
		}
	}
	port := getMapInt(node, "port")
	ports := strings.TrimSpace(getMapString(node, "ports"))
	if getMapString(node, "server") == "" || (port <= 0 && (proxyType != "hysteria" && proxyType != "hysteria2" || ports == "")) {
		return nil, fmt.Errorf("节点缺少 server 或 port")
	}
	return node, nil
}

func durationSeconds(value interface{}) int {
	switch item := value.(type) {
	case int:
		return item
	case int64:
		return int(item)
	case float64:
		return int(item)
	case string:
		item = strings.TrimSpace(item)
		if seconds, err := strconv.Atoi(item); err == nil {
			return seconds
		}
		if duration, err := time.ParseDuration(item); err == nil {
			return int(duration / time.Second)
		}
	}
	return 0
}

func parseStandardProxy(src string, proxyType string, tls bool) (map[string]any, error) {
	normalized := src
	if strings.HasPrefix(strings.ToLower(src), "socks5h://") {
		normalized = "socks5://" + src[len("socks5h://"):]
	}
	parsed, err := url.Parse(normalized)
	if err != nil {
		return nil, fmt.Errorf("代理地址解析失败: %w", err)
	}
	host := strings.TrimSpace(parsed.Hostname())
	port, err := strconv.Atoi(parsed.Port())
	if err != nil {
		port = 0
	}
	if host == "" || port <= 0 || port > 65535 {
		return nil, fmt.Errorf("无法解析代理地址或端口: %s", src)
	}
	username := ""
	password := ""
	if parsed.User != nil {
		username = parsed.User.Username()
		password, _ = parsed.User.Password()
	}

	mapping := map[string]any{
		"name":   uriNameOr("", host, port),
		"type":   proxyType,
		"server": host,
		"port":   port,
	}
	if proxyType == "socks5" {
		mapping["udp"] = true
	}
	if username != "" {
		mapping["username"] = username
		mapping["password"] = password
	}
	if tls {
		mapping["tls"] = true
	}
	return mapping, nil
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}
