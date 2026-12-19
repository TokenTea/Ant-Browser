package proxy

import (
	"fmt"
	"sort"
	"strings"

	"gopkg.in/yaml.v3"
)

const (
	BridgeSchemeHTTP   = "http"
	BridgeSchemeSOCKS5 = "socks5"
)

func normalizeBridgeScheme(scheme string) string {
	switch strings.ToLower(strings.TrimSpace(scheme)) {
	case BridgeSchemeSOCKS5, "socks":
		return BridgeSchemeSOCKS5
	default:
		return BridgeSchemeHTTP
	}
}

func formatBridgeProxyURL(scheme string, port int) string {
	return fmt.Sprintf("%s://127.0.0.1:%d", normalizeBridgeScheme(scheme), port)
}

type mihomoYAMLConfig struct {
	Mode               string           `yaml:"mode"`
	LogLevel           string           `yaml:"log-level"`
	ExternalController string           `yaml:"external-controller"`
	Secret             string           `yaml:"secret"`
	IPv6               bool             `yaml:"ipv6"`
	AllowLan           bool             `yaml:"allow-lan"`
	UnifiedDelay       bool             `yaml:"unified-delay"`
	TCPConcurrent      bool             `yaml:"tcp-concurrent"`
	FindProcessMode    string           `yaml:"find-process-mode"`
	Profile            mihomoYAMLProf   `yaml:"profile"`
	DNS                map[string]any   `yaml:"dns"`
	Proxies            []map[string]any `yaml:"proxies"`
	Listeners          []mihomoListener `yaml:"listeners"`
	Rules              []string         `yaml:"rules"`
}

type mihomoYAMLProf struct {
	StoreSelected bool `yaml:"store-selected"`
	StoreFakeIP   bool `yaml:"store-fake-ip"`
}

type mihomoListener struct {
	Name   string `yaml:"name"`
	Type   string `yaml:"type"`
	Listen string `yaml:"listen"`
	Port   int    `yaml:"port"`
	UDP    bool   `yaml:"udp"`
	Proxy  string `yaml:"proxy"`
}

func renderMihomoConfigYAML(
	ctrlAddr string,
	ctrlSecret string,
	customDNS string,
	slots map[string]*MihomoListenerSlot,
	tempProbes map[string][]map[string]any,
) ([]byte, error) {
	dnsCfg := effectiveMihomoDNSConfig(customDNS, slots)

	out := mihomoYAMLConfig{
		Mode:               "rule",
		LogLevel:           "warning",
		ExternalController: ctrlAddr,
		Secret:             ctrlSecret,
		IPv6:               false,
		AllowLan:           false,
		UnifiedDelay:       true,
		TCPConcurrent:      true,
		FindProcessMode:    "off",
		Profile: mihomoYAMLProf{
			StoreSelected: false,
			StoreFakeIP:   false,
		},
		DNS:       dnsCfg,
		Proxies:   make([]map[string]any, 0),
		Listeners: make([]mihomoListener, 0),
		Rules:     []string{"MATCH,DIRECT"},
	}

	seenProxies := make(map[string]struct{})
	addProxy := func(item map[string]any) {
		name := strings.TrimSpace(getMapString(item, "name"))
		if name == "" {
			return
		}
		if _, dup := seenProxies[name]; dup {
			return
		}
		seenProxies[name] = struct{}{}
		out.Proxies = append(out.Proxies, item)
	}

	slotKeys := make([]string, 0, len(slots))
	for k := range slots {
		slotKeys = append(slotKeys, k)
	}
	sort.Strings(slotKeys)

	for _, key := range slotKeys {
		slot := slots[key]
		if slot == nil || slot.Port <= 0 || slot.EntryProxyName == "" {
			continue
		}
		for _, p := range slot.ProxyMappings {
			addProxy(p)
		}
		out.Listeners = append(out.Listeners, mihomoListener{
			Name:   slot.ListenerName,
			Type:   "mixed",
			Listen: "127.0.0.1",
			Port:   slot.Port,
			UDP:    true,
			Proxy:  slot.EntryProxyName,
		})
	}

	probeKeys := make([]string, 0, len(tempProbes))
	for k := range tempProbes {
		probeKeys = append(probeKeys, k)
	}
	sort.Strings(probeKeys)
	for _, key := range probeKeys {
		for _, p := range tempProbes[key] {
			addProxy(p)
		}
	}

	return yaml.Marshal(out)
}
