package proxy

import (
	"ant-chrome/backend/internal/config"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"
)

// BuildDiagnosticOptions configures offline proxy build diagnostics.
type BuildDiagnosticOptions struct {
	MihomoMgr *MihomoManager
	Config    *config.Config
}

// ProxyBuildDiagnostic holds sanitized build & runtime diagnostic metadata without launching a subprocess.
type ProxyBuildDiagnostic struct {
	ProxyId         string                 `json:"proxyId"`
	ProxyName       string                 `json:"proxyName"`
	Found           bool                   `json:"found"`
	Ok              bool                   `json:"ok"`
	Engine          string                 `json:"engine"`
	NodeKey         string                 `json:"nodeKey"`
	RawConfigMasked string                 `json:"rawConfigMasked"`
	DnsServers      string                 `json:"dnsServers"`
	DnsSummary      DnsDiagnosticSummary   `json:"dnsSummary"`
	StandardProxy   string                 `json:"standardProxy"`
	Outbounds       []interface{}          `json:"outbounds"`
	Routes          []interface{}          `json:"routes"`
	Inbound         map[string]interface{} `json:"inbound"`
	Outbound        map[string]interface{} `json:"outbound"`
	Runtime         ProxyRuntimeDiagnostic `json:"runtime"`
	Errors          []string               `json:"errors"`
}

// ProxyRuntimeDiagnostic describes the shared Mihomo runtime files and slot state.
type ProxyRuntimeDiagnostic struct {
	WorkDir     string            `json:"workDir"`
	ConfigPath  string            `json:"configPath"`
	StderrPath  string            `json:"stderrPath"`
	LogPath     string            `json:"logPath"`
	ErrorPath   string            `json:"errorPath"`
	RecentLogs  map[string]string `json:"recentLogs"`
	BridgeAlive bool              `json:"bridgeAlive"`
	BridgePort  int               `json:"bridgePort"`
	LastError   string            `json:"lastError"`
}

// BuildProxyDiagnostic validates and inspects a proxy or multi-hop chain without mutating runtime state.
func BuildProxyDiagnostic(proxyConfig string, proxies []config.BrowserProxy, proxyId string, options BuildDiagnosticOptions) ProxyBuildDiagnostic {
	proxyId = strings.TrimSpace(proxyId)
	item, found := findProxyForDiagnostic(proxies, proxyId)
	src := strings.TrimSpace(proxyConfig)
	if proxyId != "" && found {
		src = strings.TrimSpace(item.ProxyConfig)
	}

	result := ProxyBuildDiagnostic{
		ProxyId:         proxyId,
		Found:           found || proxyId == "",
		RawConfigMasked: MaskProxyConfig(src),
		DnsServers:      item.DnsServers,
		DnsSummary:      buildDnsDiagnosticSummary(item.DnsServers),
	}
	if found {
		result.ProxyName = item.ProxyName
	}
	if proxyId != "" && !found && src == "" {
		result.Errors = append(result.Errors, fmt.Sprintf("代理池节点已不存在: %s", proxyId))
		return result
	}
	if src == "" {
		result.Engine = "empty"
		result.Ok = true
		return result
	}
	if strings.EqualFold(src, "direct://") {
		result.Engine = "direct"
		result.Ok = true
		return result
	}

	src = normalizeNodeScheme(src)
	result.RawConfigMasked = MaskProxyConfig(src)
	if !RequiresBridge(src, proxies, proxyId) {
		result.Engine = ProxyKernelNative
		result.Ok = true
		result.StandardProxy = MaskProxyConfig(src)
		return result
	}

	result.Engine = ProxyKernelMihomo
	dnsServers := BridgeDNSServers(options.Config, src, proxies, proxyId)
	result.NodeKey = ComputeTargetBridgeKey(src, proxies, dnsServers)

	_, mappings, _, err := BuildMihomoProxiesForTarget(sanitizeMihomoIdentifier(result.NodeKey, 12, "diag"), src, proxies, proxyId)
	if err != nil {
		result.Errors = append(result.Errors, err.Error())
		return result
	}
	result.Ok = true
	if len(mappings) > 0 {
		result.Outbound = sanitizeDiagnosticMap(mappings[len(mappings)-1])
		for _, m := range mappings {
			result.Outbounds = append(result.Outbounds, sanitizeDiagnosticMap(m))
		}
	}
	if options.MihomoMgr != nil {
		workDir := options.MihomoMgr.WorkDir()
		rt := ProxyRuntimeDiagnostic{
			WorkDir:    workDir,
			ConfigPath: filepath.Join(workDir, "config.yaml"),
			LogPath:    filepath.Join(workDir, "mihomo.log"),
			RecentLogs: map[string]string{},
		}
		if tail := readLogTail(rt.LogPath, 2000); tail != "" {
			rt.RecentLogs["log"] = tail
		}
		if port, alive := options.MihomoMgr.GetActiveSlotPort(result.NodeKey); alive {
			rt.BridgeAlive = true
			rt.BridgePort = port
		}
		result.Runtime = rt
	}
	return result
}

func readLogTail(path string, maxBytes int64) string {
	if strings.TrimSpace(path) == "" || maxBytes <= 0 {
		return ""
	}
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.Size() == 0 {
		return ""
	}
	start := int64(0)
	if info.Size() > maxBytes {
		start = info.Size() - maxBytes
	}
	if _, err := f.Seek(start, 0); err != nil {
		return ""
	}
	buf := make([]byte, info.Size()-start)
	n, err := f.Read(buf)
	if err != nil && n == 0 {
		return ""
	}
	return strings.TrimSpace(string(buf[:n]))
}

func findProxyForDiagnostic(proxies []config.BrowserProxy, proxyId string) (config.BrowserProxy, bool) {
	if strings.TrimSpace(proxyId) == "" {
		return config.BrowserProxy{}, false
	}
	for _, item := range proxies {
		if strings.EqualFold(item.ProxyId, proxyId) {
			return item, true
		}
	}
	return config.BrowserProxy{}, false
}

func sanitizeDiagnosticMap(src map[string]interface{}) map[string]interface{} {
	out := make(map[string]interface{}, len(src))
	for key, value := range src {
		if isSensitiveDiagnosticKey(key) {
			out[key] = "***"
			continue
		}
		out[key] = sanitizeDiagnosticValue(value)
	}
	return out
}

func sanitizeDiagnosticValue(value interface{}) interface{} {
	switch item := value.(type) {
	case map[string]interface{}:
		return sanitizeDiagnosticMap(item)
	case []interface{}:
		out := make([]interface{}, len(item))
		for i, v := range item {
			out[i] = sanitizeDiagnosticValue(v)
		}
		return out
	case []map[string]interface{}:
		out := make([]interface{}, len(item))
		for i, v := range item {
			out[i] = sanitizeDiagnosticMap(v)
		}
		return out
	default:
		return value
	}
}

func isSensitiveDiagnosticKey(key string) bool {
	key = strings.ToLower(strings.TrimSpace(key))
	return strings.Contains(key, "password") || strings.Contains(key, "passwd") || strings.Contains(key, "private") || strings.Contains(key, "token") || strings.Contains(key, "auth") || key == "uuid" || key == "secret" || key == "psk" || key == "pwd"
}

// MaskProxyConfig masks credentials inside URI and YAML proxy configs for safe logging/diagnostics.
func MaskProxyConfig(src string) string {
	src = strings.TrimSpace(src)
	if src == "" {
		return ""
	}
	if parsed, err := url.Parse(src); err == nil && parsed.Scheme != "" {
		if parsed.User != nil {
			username := parsed.User.Username()
			if username == "" {
				username = "***"
			}
			parsed.User = url.UserPassword(username, "***")
		}
		query := parsed.Query()
		for key := range query {
			if isSensitiveDiagnosticKey(key) {
				query.Set(key, "***")
			}
		}
		parsed.RawQuery = query.Encode()
		return strings.ReplaceAll(parsed.String(), "%2A%2A%2A", "***")
	}
	lines := strings.Split(src, "\n")
	for i, line := range lines {
		colonIdx := strings.IndexByte(line, ':')
		if colonIdx <= 0 {
			continue
		}
		keyPart := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(line[:colonIdx]), "-"))
		if isSensitiveDiagnosticKey(keyPart) {
			lines[i] = line[:colonIdx+1] + " ***"
		}
	}
	return strings.Join(lines, "\n")
}

var (
	reEmbeddedURLCreds = regexp.MustCompile(`(?i)\b((?:https?|socks5h?)://)([^/\s"'@:]+):([^/\s"'@]+)@`)
	reProbeToken       = regexp.MustCompile(`\bprobe_\d+_\d+\b`)
	reParserMetaTail   = regexp.MustCompile(`\s*\(?source=[^,)]+,\s*parser=[^)]+\)?`)
	reHTTPGetPrefix    = regexp.MustCompile(`^(?:Get|Post|Head)\s+"https?://[^"]+":\s*`)
)

func redactEmbeddedProxyURLCreds(raw string) string {
	return reEmbeddedURLCreds.ReplaceAllString(raw, `${1}${2}:***@`)
}

// FormatProxyError normalizes internal Go/Mihomo network errors by adding concise
// Chinese troubleshooting hints while ALWAYS preserving the raw masked error message.
func FormatProxyError(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	cleaned := redactEmbeddedProxyURLCreds(MaskProxyConfig(trimmed))
	cleaned = reParserMetaTail.ReplaceAllString(cleaned, "")
	cleaned = reProbeToken.ReplaceAllString(cleaned, "节点")
	cleaned = strings.TrimSpace(cleaned)
	if cleaned == "" {
		return "代理连接异常"
	}

	rawBody := strings.TrimSpace(reHTTPGetPrefix.ReplaceAllString(cleaned, ""))
	if rawBody == "" {
		rawBody = cleaned
	}
	lower := strings.ToLower(rawBody)

	hint := ""
	switch {
	case strings.Contains(lower, "an error occurred in the delay test"):
		hint = "测速连接失败（节点不可达、握手失败或认证异常）"
	case strings.Contains(lower, "proxy not found"):
		hint = "代理节点未加载到测速内核"
	case strings.Contains(lower, "context canceled"):
		hint = "测速已取消"
	case strings.Contains(lower, "context deadline exceeded") ||
		strings.Contains(lower, "i/o timeout") ||
		strings.Contains(lower, "client.timeout") ||
		strings.Contains(lower, "timeout"):
		hint = "连接超时（请检查节点可用性或代理链路）"
	case strings.Contains(lower, "connection refused"):
		hint = "连接被目标拒绝（请检查代理地址与端口是否已启动）"
	case strings.Contains(lower, "no such host") || strings.Contains(lower, "lookup "):
		hint = "域名解析失败（请检查服务器地址或 DNS）"
	case strings.Contains(lower, "connection reset") ||
		strings.Contains(lower, "broken pipe") ||
		strings.Contains(lower, "unexpected eof") ||
		lower == "eof" ||
		strings.HasSuffix(lower, ": eof"):
		hint = "连接被远程重置或意外中断（请检查协议与认证配置）"
	case strings.Contains(lower, "tls:") || strings.Contains(lower, "x509:"):
		hint = "TLS 握手失败（请检查证书、SNI 或伪装配置）"
	case strings.Contains(lower, "proxyconnect") ||
		strings.Contains(lower, "authentication") ||
		strings.Contains(lower, "407 proxy") ||
		strings.Contains(lower, "invalid user"):
		hint = "代理连接或认证失败（请检查账号密码与协议配置）"
	case strings.Contains(lower, "unsupported") || strings.Contains(lower, "不支持"):
		hint = "当前代理协议不支持"
	}

	if hint != "" {
		return hint + ": " + cleaned
	}
	if utf8.RuneCountInString(cleaned) > 1024 {
		runes := []rune(cleaned)
		return string(runes[:1021]) + "..."
	}
	return cleaned
}
