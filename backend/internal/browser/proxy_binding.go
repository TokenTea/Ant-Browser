package browser

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

func normalizeProxyBindValue(v string) string {
	return strings.ToLower(strings.TrimSpace(v))
}

func (m *Manager) listProxyCatalog() []Proxy {
	var list []Proxy
	if m.ProxyDAO != nil {
		if loaded, err := m.ProxyDAO.List(); err == nil {
			list = loaded
		}
	} else if m.Config != nil {
		list = append([]Proxy{}, m.Config.Browser.Proxies...)
	}
	return ensureBuiltinDirectProxy(list)
}

func findProxyByID(list []Proxy, proxyID string) (Proxy, bool) {
	target := normalizeProxyBindValue(proxyID)
	if target == "" {
		return Proxy{}, false
	}
	for _, item := range list {
		if normalizeProxyBindValue(item.ProxyId) == target {
			return item, true
		}
	}
	return Proxy{}, false
}

func uniqueProxyMatch(list []Proxy, match func(Proxy) bool) (Proxy, bool) {
	var hit Proxy
	matched := 0
	for _, item := range list {
		if !match(item) {
			continue
		}
		hit = item
		matched++
		if matched > 1 {
			return Proxy{}, false
		}
	}
	return hit, matched == 1
}

// GetProxyByID 根据代理 ID 获取代理对象（优先 DAO）。
func (m *Manager) GetProxyByID(proxyID string) (Proxy, bool) {
	return findProxyByID(m.listProxyCatalog(), proxyID)
}

// BindProfileToProxy 将实例绑定到指定代理并同步绑定快照。
// syncProxyConfig=true 时会同步更新 profile.ProxyConfig。
func BindProfileToProxy(profile *Profile, proxy Proxy, syncProxyConfig bool) bool {
	if profile == nil {
		return false
	}

	changed := false
	if profile.ProxyId != strings.TrimSpace(proxy.ProxyId) {
		profile.ProxyId = strings.TrimSpace(proxy.ProxyId)
		changed = true
	}
	if syncProxyConfig {
		proxyConfig := strings.TrimSpace(proxy.ProxyConfig)
		if proxyConfig != "" && profile.ProxyConfig != proxyConfig {
			profile.ProxyConfig = proxyConfig
			changed = true
		}
	}

	sourceID := strings.TrimSpace(proxy.SourceID)
	sourceURL := strings.TrimSpace(proxy.SourceURL)
	proxyName := strings.TrimSpace(proxy.ProxyName)
	if profile.ProxyBindSourceID != sourceID {
		profile.ProxyBindSourceID = sourceID
		changed = true
	}
	if profile.ProxyBindSourceURL != sourceURL {
		profile.ProxyBindSourceURL = sourceURL
		changed = true
	}
	if profile.ProxyBindName != proxyName {
		profile.ProxyBindName = proxyName
		changed = true
	}
	// 重新绑定成功后清理失效错误态，避免前端一直显示"代理已失效"。
	if profile.ProxyBindError != "" {
		profile.ProxyBindError = ""
		changed = true
	}
	if changed {
		profile.ProxyBindUpdatedAt = time.Now().Format(time.RFC3339)
	}
	return changed
}

// ClearProfileProxyBinding 清空实例的代理绑定快照。
func ClearProfileProxyBinding(profile *Profile) bool {
	if profile == nil {
		return false
	}
	changed := false
	if profile.ProxyBindSourceID != "" {
		profile.ProxyBindSourceID = ""
		changed = true
	}
	if profile.ProxyBindSourceURL != "" {
		profile.ProxyBindSourceURL = ""
		changed = true
	}
	if profile.ProxyBindName != "" {
		profile.ProxyBindName = ""
		changed = true
	}
	// 绑定快照被整体清空时，持久化的失效错误态也必须清掉，
	// 否则动态/本地模式还会显示上一次固定代理的失效提示。
	if profile.ProxyBindError != "" {
		profile.ProxyBindError = ""
		changed = true
	}
	if changed {
		profile.ProxyBindUpdatedAt = time.Now().Format(time.RFC3339)
	}
	return changed
}

// ResolveProfileProxyBinding 尝试修复实例代理绑定。
// 返回值: changed 是否修改实例, boundInPool 是否在代理池成功定位, mode 重关联命中模式
func (m *Manager) ResolveProfileProxyBinding(profile *Profile) (bool, bool, string) {
	if profile == nil {
		return false, false, ""
	}
	return m.ResolveProfileProxyBindingWithPool(profile, m.listProxyCatalog())
}

// ResolveProfileProxyBindingWithPool 使用调用方已加载的代理池切片修复实例代理绑定，避免重复查询数据库。
func (m *Manager) ResolveProfileProxyBindingWithPool(profile *Profile, proxies []Proxy) (bool, bool, string) {
	if profile == nil || len(proxies) == 0 {
		return false, false, ""
	}

	if proxy, ok := findProxyByID(proxies, profile.ProxyId); ok {
		changed := BindProfileToProxy(profile, proxy, true)
		return changed, true, "proxy_id"
	}

	allowConfigFallback := strings.TrimSpace(profile.ProxyId) != "" ||
		strings.TrimSpace(profile.ProxyBindSourceID) != "" ||
		strings.TrimSpace(profile.ProxyBindSourceURL) != "" ||
		strings.TrimSpace(profile.ProxyBindName) != ""

	if proxy, ok, mode := matchProxyBySnapshot(profile, proxies, allowConfigFallback); ok {
		changed := BindProfileToProxy(profile, proxy, true)
		return changed, true, mode
	}

	return false, false, ""
}

func matchProxyBySnapshot(profile *Profile, proxies []Proxy, allowConfigFallback bool) (Proxy, bool, string) {
	nameKey := normalizeProxyBindValue(profile.ProxyBindName)
	sourceIDKey := normalizeProxyBindValue(profile.ProxyBindSourceID)
	sourceURLKey := normalizeProxyBindValue(profile.ProxyBindSourceURL)
	cfgKey := normalizeProxyBindValue(profile.ProxyConfig)

	if sourceIDKey != "" && nameKey != "" {
		if hit, ok := uniqueProxyMatch(proxies, func(item Proxy) bool {
			return normalizeProxyBindValue(item.SourceID) == sourceIDKey &&
				normalizeProxyBindValue(item.ProxyName) == nameKey
		}); ok {
			return hit, true, "source_id+name"
		}
	}

	if sourceURLKey != "" && nameKey != "" {
		if hit, ok := uniqueProxyMatch(proxies, func(item Proxy) bool {
			return normalizeProxyBindValue(item.SourceURL) == sourceURLKey &&
				normalizeProxyBindValue(item.ProxyName) == nameKey
		}); ok {
			return hit, true, "source_url+name"
		}
	}

	if nameKey != "" {
		if hit, ok := uniqueProxyMatch(proxies, func(item Proxy) bool {
			return normalizeProxyBindValue(item.ProxyName) == nameKey
		}); ok {
			return hit, true, "name"
		}
	}

	if sourceIDKey != "" && cfgKey != "" {
		if hit, ok := uniqueProxyMatch(proxies, func(item Proxy) bool {
			return normalizeProxyBindValue(item.SourceID) == sourceIDKey &&
				normalizeProxyBindValue(item.ProxyConfig) == cfgKey
		}); ok {
			return hit, true, "source_id+config"
		}
	}

	if sourceURLKey != "" && cfgKey != "" {
		if hit, ok := uniqueProxyMatch(proxies, func(item Proxy) bool {
			return normalizeProxyBindValue(item.SourceURL) == sourceURLKey &&
				normalizeProxyBindValue(item.ProxyConfig) == cfgKey
		}); ok {
			return hit, true, "source_url+config"
		}
	}

	if allowConfigFallback && cfgKey != "" {
		if hit, ok := uniqueProxyMatch(proxies, func(item Proxy) bool {
			return normalizeProxyBindValue(item.ProxyConfig) == cfgKey
		}); ok {
			return hit, true, "config"
		}
	}

	return Proxy{}, false, ""
}

var sensitiveFieldPattern = regexp.MustCompile(`(?im)^(\s*(?:-\s+)?["']?(?:password|pass|passwd|uuid|token|secret|psk|auth|private[-_]?key|short[-_]?id|id)["']?\s*[:=]\s*)(.+?)(\s*(?:#.*)?)$`)
var inlineJSONSecretPattern = regexp.MustCompile(`(?i)("(?:password|pass|passwd|uuid|token|secret|psk|auth|private[-_]?key|short[-_]?id|id)"\s*:\s*)("[^"]*"|[^,\}\]]+)`)

// MaskProxyConfigForDisplay 对代理 URI / JSON / YAML 进行脱敏，仅保留协议、用户名（如有）及主机端口，隐藏密码/UUID/Token。
func MaskProxyConfigForDisplay(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if strings.EqualFold(trimmed, "direct://") {
		return "direct://"
	}
	if strings.HasPrefix(strings.ToLower(trimmed), "chain://") {
		rest := strings.TrimSpace(trimmed[len("chain://"):])
		if rest == "" {
			return "chain://"
		}
		parts := strings.Split(rest, ",")
		maskedParts := make([]string, 0, len(parts))
		for _, part := range parts {
			p := strings.TrimSpace(part)
			if p == "" {
				continue
			}
			if strings.Contains(p, "://") {
				maskedParts = append(maskedParts, MaskProxyConfigForDisplay(p))
			} else {
				maskedParts = append(maskedParts, p)
			}
		}
		return "chain://" + strings.Join(maskedParts, ",")
	}

	if !strings.Contains(trimmed, "\n") && !strings.HasPrefix(trimmed, "{") && strings.Contains(trimmed, "://") {
		return maskProxyURI(trimmed)
	}

	if masked := maskStructuredProxyConfig(trimmed); masked != "" {
		return masked
	}
	return maskGenericSecretLines(trimmed)
}

func maskProxyURI(raw string) string {
	lower := strings.ToLower(raw)
	switch {
	case strings.HasPrefix(lower, "vmess://"):
		return maskVMessURI(raw)
	case strings.HasPrefix(lower, "ssr://"):
		return maskSSRURI(raw)
	case strings.HasPrefix(lower, "ss://"):
		return maskSSURI(raw)
	}

	parsed, err := url.Parse(raw)
	if err != nil || parsed == nil || strings.TrimSpace(parsed.Host) == "" {
		scheme := "proxy"
		if idx := strings.Index(raw, "://"); idx > 0 {
			scheme = strings.ToLower(strings.TrimSpace(raw[:idx]))
		}
		return scheme + "://***"
	}

	scheme := strings.ToLower(strings.TrimSpace(parsed.Scheme))
	host := parsed.Host
	userPrefix := ""
	if parsed.User != nil {
		username := parsed.User.Username()
		_, hasPass := parsed.User.Password()
		if hasPass {
			if username != "" && (scheme == "http" || scheme == "https" || strings.HasPrefix(scheme, "socks")) {
				userPrefix = username + ":***@"
			} else {
				userPrefix = "***@"
			}
		} else if username != "" {
			if scheme == "http" || scheme == "https" || strings.HasPrefix(scheme, "socks") {
				userPrefix = username + "@"
			} else {
				userPrefix = "***@"
			}
		}
	}

	return fmt.Sprintf("%s://%s%s", scheme, userPrefix, host)
}

func maskVMessURI(raw string) string {
	payload := strings.TrimSpace(raw[len("vmess://"):])
	if idx := strings.IndexAny(payload, "?#"); idx >= 0 {
		payload = payload[:idx]
	}
	decoded, err := decodeFlexibleBase64(payload)
	if err != nil {
		return "vmess://***"
	}
	var fields map[string]interface{}
	if err := json.Unmarshal(decoded, &fields); err != nil {
		return "vmess://***"
	}
	host := strings.TrimSpace(fmt.Sprint(fields["add"]))
	if fields["add"] == nil || host == "" {
		return "vmess://***"
	}
	port := strings.TrimSpace(fmt.Sprint(fields["port"]))
	if fields["port"] == nil || port == "" {
		return "vmess://" + host
	}
	return fmt.Sprintf("vmess://%s:%s", host, port)
}

func maskSSRURI(raw string) string {
	payload := strings.TrimSpace(raw[len("ssr://"):])
	decoded, err := decodeFlexibleBase64(payload)
	if err != nil {
		return "ssr://***"
	}
	parts := strings.Split(string(decoded), ":")
	if len(parts) >= 2 && strings.TrimSpace(parts[0]) != "" && strings.TrimSpace(parts[1]) != "" {
		return fmt.Sprintf("ssr://%s:%s", strings.TrimSpace(parts[0]), strings.TrimSpace(parts[1]))
	}
	return "ssr://***"
}

func maskSSURI(raw string) string {
	body := strings.TrimSpace(raw[len("ss://"):])
	if idx := strings.Index(body, "#"); idx >= 0 {
		body = body[:idx]
	}
	if idx := strings.Index(body, "?"); idx >= 0 {
		body = body[:idx]
	}
	if atIdx := strings.LastIndex(body, "@"); atIdx >= 0 {
		hostPort := strings.TrimSpace(body[atIdx+1:])
		if hostPort != "" {
			return "ss://***@" + hostPort
		}
		return "ss://***"
	}
	if decoded, err := decodeFlexibleBase64(body); err == nil {
		decStr := string(decoded)
		if atIdx := strings.LastIndex(decStr, "@"); atIdx >= 0 {
			hostPort := strings.TrimSpace(decStr[atIdx+1:])
			if hostPort != "" {
				return "ss://***@" + hostPort
			}
		}
	}
	return "ss://***"
}

func decodeFlexibleBase64(encoded string) ([]byte, error) {
	cleaned := strings.TrimSpace(encoded)
	for _, enc := range []*base64.Encoding{
		base64.StdEncoding,
		base64.RawStdEncoding,
		base64.URLEncoding,
		base64.RawURLEncoding,
	} {
		if data, err := enc.DecodeString(cleaned); err == nil {
			return data, nil
		}
	}
	return nil, fmt.Errorf("invalid base64")
}

func maskStructuredProxyConfig(raw string) string {
	var data map[string]interface{}
	var listData []map[string]interface{}

	switch {
	case strings.HasPrefix(raw, "["):
		if err := json.Unmarshal([]byte(raw), &listData); err != nil || len(listData) == 0 {
			return ""
		}
		data = listData[0]
	case strings.HasPrefix(raw, "{"):
		if err := json.Unmarshal([]byte(raw), &data); err != nil {
			return ""
		}
	default:
		if err := yaml.Unmarshal([]byte(raw), &data); err != nil || len(data) == 0 {
			if listErr := yaml.Unmarshal([]byte(raw), &listData); listErr != nil || len(listData) == 0 {
				return ""
			}
			data = listData[0]
		}
	}
	if len(data) == 0 {
		return ""
	}
	if proxiesRaw, ok := data["proxies"]; ok {
		if list, ok := proxiesRaw.([]interface{}); ok && len(list) > 0 {
			if first, ok := list[0].(map[string]interface{}); ok {
				data = first
			}
		}
	}
	proto := firstNonEmptyString(data["type"], data["protocol"])
	server := firstNonEmptyString(data["server"], data["address"], data["host"])
	port := firstNonEmptyString(data["port"], data["server_port"])
	if server != "" {
		if proto == "" {
			proto = "proxy"
		}
		if port != "" {
			return fmt.Sprintf("%s://%s:%s", strings.ToLower(proto), server, port)
		}
		return fmt.Sprintf("%s://%s", strings.ToLower(proto), server)
	}
	return ""
}

func firstNonEmptyString(values ...interface{}) string {
	for _, v := range values {
		if v == nil {
			continue
		}
		s := strings.TrimSpace(fmt.Sprint(v))
		if s != "" && s != "<nil>" {
			return s
		}
	}
	return ""
}

func maskGenericSecretLines(raw string) string {
	masked := inlineJSONSecretPattern.ReplaceAllString(raw, `${1}"***"`)
	lines := strings.Split(masked, "\n")
	for i, line := range lines {
		lines[i] = sensitiveFieldPattern.ReplaceAllString(line, "${1}***${3}")
	}
	return strings.Join(lines, "\n")
}

// FormatProfileProxySummary 生成脱敏的实例代理摘要文本，供日志、诊断与界面回显使用。
func FormatProfileProxySummary(profile *Profile) string {
	if profile == nil {
		return ""
	}
	if NormalizeProxyMode(profile.ProxyMode) == ProxyModeDynamic {
		group := strings.TrimSpace(profile.ProxyGroupName)
		if group == "" {
			return "动态代理 · 默认池随机"
		}
		return "动态代理 · " + group
	}
	if strings.EqualFold(strings.TrimSpace(profile.ProxyId), directProxyID) ||
		strings.EqualFold(strings.TrimSpace(profile.ProxyConfig), "direct://") {
		return "直连（不走代理）"
	}
	masked := MaskProxyConfigForDisplay(profile.ProxyConfig)
	bindName := strings.TrimSpace(profile.ProxyBindName)
	if bindName != "" && masked != "" {
		return fmt.Sprintf("%s (%s)", bindName, masked)
	}
	if bindName != "" {
		return bindName
	}
	if masked != "" {
		return masked
	}
	return "-"
}
