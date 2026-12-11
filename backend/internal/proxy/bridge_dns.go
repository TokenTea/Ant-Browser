package proxy

import (
	"net"
	"net/url"
	"strconv"
	"strings"

	"ant-chrome/backend/internal/config"

	"gopkg.in/yaml.v3"
)

type clashBridgeDNS struct {
	Enable                *bool
	IPv6                  *bool
	UseHosts              *bool
	DefaultNameserver     []string
	Nameserver            []string
	Fallback              []string
	ProxyServerNameserver []string
	FallbackFilter        map[string]interface{}
}

func (c clashBridgeDNS) hasServers() bool {
	return len(c.Nameserver) > 0 || len(c.ProxyServerNameserver) > 0 ||
		len(c.DefaultNameserver) > 0 || len(c.Fallback) > 0
}

type DnsDiagnosticSummary struct {
	HasConfig                  bool     `json:"hasConfig"`
	SourceFormat               string   `json:"sourceFormat"`
	EnhancedMode               string   `json:"enhancedMode"`
	NameserverCount            int      `json:"nameserverCount"`
	FallbackCount              int      `json:"fallbackCount"`
	ProxyServerNameserverCount int      `json:"proxyServerNameserverCount"`
	Unsupported                []string `json:"unsupported"`
}

func buildDnsDiagnosticSummary(raw string) DnsDiagnosticSummary {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return DnsDiagnosticSummary{}
	}
	summary := DnsDiagnosticSummary{HasConfig: true, SourceFormat: "list"}
	cfg := parseClashBridgeDNS(raw)
	if strings.Contains(strings.ToLower(raw), "dns:") {
		summary.SourceFormat = "clash"
	}
	summary.NameserverCount = len(cfg.Nameserver)
	summary.FallbackCount = len(cfg.Fallback)
	summary.ProxyServerNameserverCount = len(cfg.ProxyServerNameserver)
	return summary
}

// BridgeDNSServers returns effective custom/subscription DNS text.
func BridgeDNSServers(cfg *config.Config, proxyConfig string, proxies []config.BrowserProxy, proxyId string) string {
	if custom := config.BridgeCustomDNSValue(cfg); custom != "" {
		return custom
	}
	return proxyDNSServersFor(proxyConfig, proxies, proxyId)
}

func proxyDNSServersFor(proxyConfig string, proxies []config.BrowserProxy, proxyId string) string {
	proxyId = strings.TrimSpace(proxyId)
	if proxyId != "" {
		for _, item := range proxies {
			if strings.EqualFold(strings.TrimSpace(item.ProxyId), proxyId) {
				return strings.TrimSpace(item.DnsServers)
			}
		}
	}
	src := strings.TrimSpace(proxyConfig)
	if src == "" {
		return ""
	}
	for _, item := range proxies {
		if strings.TrimSpace(item.ProxyConfig) == src {
			return strings.TrimSpace(item.DnsServers)
		}
	}
	return ""
}

func parseClashBridgeDNS(raw string) clashBridgeDNS {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return clashBridgeDNS{}
	}

	var wrapper struct {
		DNS map[string]interface{} `yaml:"dns"`
	}
	if err := yaml.Unmarshal([]byte(raw), &wrapper); err == nil && len(wrapper.DNS) > 0 {
		cfg := clashBridgeDNS{
			Enable:                boolYAMLValue(wrapper.DNS["enable"]),
			IPv6:                  boolYAMLValue(wrapper.DNS["ipv6"]),
			UseHosts:              boolYAMLValue(wrapper.DNS["use-hosts"]),
			DefaultNameserver:     stringListYAMLValue(wrapper.DNS["default-nameserver"]),
			Nameserver:            stringListYAMLValue(wrapper.DNS["nameserver"]),
			Fallback:              stringListYAMLValue(wrapper.DNS["fallback"]),
			ProxyServerNameserver: stringListYAMLValue(wrapper.DNS["proxy-server-nameserver"]),
		}
		if filter, ok := wrapper.DNS["fallback-filter"].(map[string]interface{}); ok {
			cfg.FallbackFilter = filter
		}
		if cfg.Enable != nil && !*cfg.Enable {
			return clashBridgeDNS{}
		}
		if cfg.hasServers() {
			return cfg
		}
	}

	list := splitDNSList(raw)
	if len(list) == 0 {
		return clashBridgeDNS{}
	}
	return clashBridgeDNS{Nameserver: list}
}

func boolYAMLValue(value interface{}) *bool {
	switch typed := value.(type) {
	case bool:
		return &typed
	case string:
		parsed, err := strconv.ParseBool(strings.TrimSpace(typed))
		if err == nil {
			return &parsed
		}
	}
	return nil
}

func stringListYAMLValue(value interface{}) []string {
	switch typed := value.(type) {
	case string:
		return splitDNSList(typed)
	case []string:
		return trimDNSList(typed)
	case []interface{}:
		list := make([]string, 0, len(typed))
		for _, item := range typed {
			if text, ok := item.(string); ok {
				list = append(list, text)
			}
		}
		return trimDNSList(list)
	}
	return nil
}

func splitDNSList(raw string) []string {
	parts := strings.FieldsFunc(raw, func(char rune) bool {
		return char == ',' || char == '\n' || char == '\r'
	})
	return trimDNSList(parts)
}

func trimDNSList(items []string) []string {
	list := make([]string, 0, len(items))
	for _, item := range items {
		item = strings.TrimSpace(item)
		if item != "" {
			list = append(list, item)
		}
	}
	return list
}

func buildMihomoDNSConfig(raw string) map[string]interface{} {
	cfg := parseClashBridgeDNS(raw)
	cfg.DefaultNameserver = usableDNSList(cfg.DefaultNameserver)
	cfg.Nameserver = usableDNSList(cfg.Nameserver)
	cfg.Fallback = usableDNSList(cfg.Fallback)
	cfg.ProxyServerNameserver = usableDNSList(cfg.ProxyServerNameserver)
	if !cfg.hasServers() {
		return nil
	}
	dns := map[string]interface{}{
		"enable": true,
		"ipv6":   false,
	}
	if cfg.Enable != nil {
		dns["enable"] = *cfg.Enable
	}
	if cfg.IPv6 != nil {
		dns["ipv6"] = *cfg.IPv6
	}
	if cfg.UseHosts != nil {
		dns["use-hosts"] = *cfg.UseHosts
	}
	if len(cfg.DefaultNameserver) > 0 {
		dns["default-nameserver"] = cfg.DefaultNameserver
	}
	if len(cfg.Nameserver) > 0 {
		dns["nameserver"] = cfg.Nameserver
	}
	if len(cfg.Fallback) > 0 {
		dns["fallback"] = cfg.Fallback
	}
	if len(cfg.ProxyServerNameserver) > 0 {
		dns["proxy-server-nameserver"] = cfg.ProxyServerNameserver
	}
	if len(cfg.FallbackFilter) > 0 {
		dns["fallback-filter"] = cfg.FallbackFilter
	}
	return dns
}

func isValidDNSServerString(raw string) bool {
	value := strings.TrimSpace(raw)
	if value == "" {
		return false
	}
	lower := strings.ToLower(value)
	if strings.HasPrefix(lower, "https://") {
		parsed, err := url.Parse(value)
		return err == nil && parsed.Hostname() != ""
	}
	if strings.HasPrefix(lower, "tls://") {
		host, _ := splitDNSHostPort(value[len("tls://"):])
		return host != "" && (isIPHost(host) || strings.Contains(host, "."))
	}
	if idx := strings.IndexByte(value, '#'); idx >= 0 {
		value = value[:idx]
	}
	if strings.HasPrefix(strings.ToLower(value), "udp://") {
		value = value[len("udp://"):]
	}
	host, _ := splitDNSHostPort(value)
	if host == "" || strings.Contains(host, "://") {
		return false
	}
	return isIPHost(host) || strings.Contains(host, ".")
}

func usableDNSList(list []string) []string {
	out := make([]string, 0, len(list))
	for _, item := range list {
		if isValidDNSServerString(item) {
			out = append(out, item)
		}
	}
	return out
}

func HasUsableDNS(raw string) bool {
	cfg := parseClashBridgeDNS(raw)
	return len(usableDNSList(cfg.DefaultNameserver)) > 0 ||
		len(usableDNSList(cfg.Nameserver)) > 0 ||
		len(usableDNSList(cfg.Fallback)) > 0 ||
		len(usableDNSList(cfg.ProxyServerNameserver)) > 0
}

func splitDNSHostPort(value string) (string, string) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", ""
	}
	if strings.HasPrefix(value, "[") {
		if host, port, err := net.SplitHostPort(value); err == nil {
			return host, port
		}
		return strings.Trim(value, "[]"), ""
	}
	if strings.Count(value, ":") == 1 {
		if host, port, err := net.SplitHostPort(value); err == nil {
			return host, port
		}
	}
	return value, ""
}

func isIPHost(host string) bool {
	host = strings.Trim(strings.TrimSpace(host), "[]")
	if host == "" {
		return false
	}
	return net.ParseIP(host) != nil
}
