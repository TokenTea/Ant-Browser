package proxy

import (
	"ant-chrome/backend/internal/config"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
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
		RawConfigMasked: maskProxyConfig(src),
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
	result.RawConfigMasked = maskProxyConfig(src)
	if !RequiresBridge(src, proxies, proxyId) {
		result.Engine = ProxyKernelNative
		result.Ok = true
		result.StandardProxy = maskProxyConfig(src)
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
	return strings.Contains(key, "password") || strings.Contains(key, "passwd") || strings.Contains(key, "private") || strings.Contains(key, "token") || strings.Contains(key, "auth")
}

func maskProxyConfig(src string) string {
	src = strings.TrimSpace(src)
	if src == "" {
		return ""
	}
	parsed, err := url.Parse(src)
	if err != nil || parsed.Scheme == "" {
		return src
	}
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
