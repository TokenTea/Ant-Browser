package proxy

import (
	"ant-chrome/backend/internal/config"
	"fmt"
	"strings"
)

const ChainProxyPrefix = "chain://"

// IsChainProxyConfig reports whether raw uses the multi-hop chain scheme.
func IsChainProxyConfig(raw string) bool {
	return strings.HasPrefix(strings.ToLower(strings.TrimSpace(raw)), ChainProxyPrefix)
}

// ParseChainHopIDs extracts and validates ordered hop proxy IDs from a chain:// URI.
func ParseChainHopIDs(raw string) ([]string, error) {
	trimmed := strings.TrimSpace(raw)
	if !IsChainProxyConfig(trimmed) {
		return nil, fmt.Errorf("不是多跳代理链配置")
	}
	body := strings.TrimSpace(trimmed[len(ChainProxyPrefix):])
	if body == "" {
		return nil, fmt.Errorf("代理链节点列表为空")
	}
	parts := strings.Split(body, ",")
	hopIDs := make([]string, 0, len(parts))
	seen := make(map[string]struct{}, len(parts))
	for i, part := range parts {
		id := strings.TrimSpace(part)
		if id == "" {
			return nil, fmt.Errorf("代理链第 %d 跳节点 ID 不能为空", i+1)
		}
		lowerID := strings.ToLower(id)
		if _, dup := seen[lowerID]; dup {
			return nil, fmt.Errorf("代理链存在重复节点（%s），请去除自环后再保存", id)
		}
		seen[lowerID] = struct{}{}
		hopIDs = append(hopIDs, id)
	}
	if len(hopIDs) < 2 {
		return nil, fmt.Errorf("代理链至少需要 2 个节点（入口与出口）")
	}
	return hopIDs, nil
}

// FormatChainProxyConfig encodes validated hop IDs into a canonical chain:// string.
func FormatChainProxyConfig(hopIDs []string) (string, error) {
	if len(hopIDs) < 2 {
		return "", fmt.Errorf("代理链至少需要 2 个节点（入口与出口）")
	}
	cleaned := make([]string, 0, len(hopIDs))
	seen := make(map[string]struct{}, len(hopIDs))
	for i, rawID := range hopIDs {
		id := strings.TrimSpace(rawID)
		if id == "" {
			return "", fmt.Errorf("代理链第 %d 跳节点 ID 不能为空", i+1)
		}
		lowerID := strings.ToLower(id)
		if _, dup := seen[lowerID]; dup {
			return "", fmt.Errorf("代理链存在重复节点（%s），请去除自环后再保存", id)
		}
		seen[lowerID] = struct{}{}
		cleaned = append(cleaned, id)
	}
	return ChainProxyPrefix + strings.Join(cleaned, ","), nil
}

// ResolveChainHops resolves every hop ID in raw against proxies in entry -> exit order.
func ResolveChainHops(raw string, proxies []config.BrowserProxy) ([]config.BrowserProxy, error) {
	hopIDs, err := ParseChainHopIDs(raw)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]config.BrowserProxy, len(proxies))
	for _, item := range proxies {
		id := strings.TrimSpace(item.ProxyId)
		if id != "" {
			byID[strings.ToLower(id)] = item
		}
	}

	resolved := make([]config.BrowserProxy, 0, len(hopIDs))
	for i, hopID := range hopIDs {
		item, ok := byID[strings.ToLower(hopID)]
		if !ok {
			return nil, fmt.Errorf("代理链第 %d 跳节点不存在或已被删除: %s", i+1, hopID)
		}
		cfg := strings.TrimSpace(item.ProxyConfig)
		if cfg == "" {
			return nil, fmt.Errorf("代理链第 %d 跳节点配置为空: %s", i+1, hopID)
		}
		if strings.EqualFold(cfg, "direct://") {
			return nil, fmt.Errorf("代理链第 %d 跳不能使用直连节点: %s", i+1, hopID)
		}
		if IsChainProxyConfig(cfg) {
			return nil, fmt.Errorf("代理链第 %d 跳不能嵌套另一条代理链: %s", i+1, hopID)
		}
		resolved = append(resolved, item)
	}
	return resolved, nil
}

// BuildMihomoProxiesForTarget converts a single node or chain:// target into named Mihomo proxy maps.
// For chains, hop 0 dials directly and hop i (>0) sets dialer-proxy = hop i-1; the exit proxy name is returned.
func BuildMihomoProxiesForTarget(
	targetKey string,
	src string,
	proxies []config.BrowserProxy,
	proxyID string,
) (entryProxyName string, proxyMappings []map[string]any, protocol string, err error) {
	src = strings.TrimSpace(resolveProxyConfig(src, proxies, proxyID))
	if src == "" {
		return "", nil, "", fmt.Errorf("代理配置为空")
	}
	if strings.EqualFold(src, "direct://") {
		return "", nil, "direct", fmt.Errorf("直连无需 Mihomo 代理节点")
	}

	shortKey := sanitizeMihomoIdentifier(targetKey, 16, "target")
	if IsChainProxyConfig(src) {
		hops, err := ResolveChainHops(src, proxies)
		if err != nil {
			return "", nil, "chain", err
		}
		mappings := make([]map[string]any, 0, len(hops))
		prevName := ""
		for i, hop := range hops {
			hopMap, convErr := proxyConfigToMapping(hop.ProxyConfig)
			if convErr != nil {
				return "", nil, "chain", fmt.Errorf("代理链第 %d 跳（%s）解析失败: %w", i+1, hop.ProxyName, convErr)
			}
			hopName := fmt.Sprintf("ch_%s_hop_%d", shortKey, i)
			cloned := cloneStringAnyMap(hopMap)
			cloned["name"] = hopName
			delete(cloned, "dialer-proxy")
			if prevName != "" {
				cloned["dialer-proxy"] = prevName
			}
			mappings = append(mappings, cloned)
			prevName = hopName
		}
		return prevName, mappings, "chain", nil
	}

	mapping, err := proxyConfigToMapping(src)
	if err != nil {
		return "", nil, DetectProxyProtocol(src), err
	}
	proxyName := "px_" + shortKey
	cloned := cloneStringAnyMap(mapping)
	cloned["name"] = proxyName
	delete(cloned, "dialer-proxy")
	return proxyName, []map[string]any{cloned}, DetectProxyProtocol(src), nil
}

func cloneStringAnyMap(src map[string]any) map[string]any {
	if src == nil {
		return map[string]any{}
	}
	dst := make(map[string]any, len(src))
	for k, v := range src {
		dst[k] = v
	}
	return dst
}

func sanitizeMihomoIdentifier(raw string, maxLen int, fallback string) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(raw) {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r == '-' {
			b.WriteRune(r)
		}
	}
	out := b.String()
	if len(out) > maxLen {
		out = out[:maxLen]
	}
	if out == "" {
		return fallback
	}
	return out
}
