package browser

import (
	"ant-chrome/backend/internal/logger"
	"fmt"
	"sort"
	"strings"
)

func isDirectProxyRecord(item Proxy) bool {
	return strings.EqualFold(strings.TrimSpace(item.ProxyId), directProxyID) ||
		strings.EqualFold(strings.TrimSpace(item.ProxyConfig), "direct://")
}

func sanitizeDirectProxyRecords(list []Proxy) []Proxy {
	if len(list) == 0 {
		return list
	}
	sanitized := append([]Proxy(nil), list...)
	for i := range sanitized {
		if !isDirectProxyRecord(sanitized[i]) {
			continue
		}
		sanitized[i].LastTestOk = false
		sanitized[i].LastLatencyMs = -1
		sanitized[i].LastTestedAt = ""
		sanitized[i].LastTestEngine = ""
		sanitized[i].LastTestFingerprint = ""
		sanitized[i].SpeedTestFingerprint = ""
	}
	return sanitized
}

func ensureBuiltinDirectProxy(list []Proxy) []Proxy {
	sanitized := sanitizeDirectProxyRecords(list)
	for _, item := range sanitized {
		if strings.EqualFold(strings.TrimSpace(item.ProxyId), directProxyID) {
			return sanitized
		}
	}

	builtin := Proxy{
		ProxyId:       directProxyID,
		ProxyName:     `直连（不走代理）`,
		ProxyConfig:   `direct://`,
		LastLatencyMs: -1,
	}
	return append([]Proxy{builtin}, sanitized...)
}

func ListProxiesWithFallback(proxyDAO ProxyDAO, fallback []Proxy) []Proxy {
	list, err := LoadLatestProxiesWithFallback(proxyDAO, fallback)
	if err != nil {
		logger.New("BrowserProxy").Error("读取代理目录失败", logger.F("error", err))
	}
	return list
}

func LoadLatestProxiesWithFallback(proxyDAO ProxyDAO, fallback []Proxy) ([]Proxy, error) {
	if proxyDAO != nil {
		list, err := proxyDAO.List()
		if err != nil {
			return ensureBuiltinDirectProxy(nil), fmt.Errorf("读取代理目录失败: %w", err)
		}
		return ensureBuiltinDirectProxy(list), nil
	}
	return ensureBuiltinDirectProxy(append([]Proxy{}, fallback...)), nil
}

func LoadProxyGroupsWithFallback(proxyDAO ProxyDAO, fallback []Proxy) ([]string, error) {
	if proxyDAO != nil {
		groups, err := proxyDAO.ListGroups()
		if err != nil {
			return nil, fmt.Errorf("读取代理分组失败: %w", err)
		}
		return groups, nil
	}
	return proxyGroupNames(fallback), nil
}

func LoadProxiesByGroupWithFallback(proxyDAO ProxyDAO, groupName string, fallback []Proxy) ([]Proxy, error) {
	if proxyDAO != nil {
		list, err := proxyDAO.ListByGroup(groupName)
		if err != nil {
			return nil, fmt.Errorf("按分组读取代理目录失败: %w", err)
		}
		return sanitizeDirectProxyRecords(list), nil
	}

	var result []Proxy
	for _, item := range fallback {
		if item.GroupName == groupName {
			result = append(result, item)
		}
	}
	return sanitizeDirectProxyRecords(result), nil
}

func proxyGroupNames(proxies []Proxy) []string {
	seen := make(map[string]struct{})
	groups := make([]string, 0)
	for _, item := range proxies {
		name := strings.TrimSpace(item.GroupName)
		key := strings.ToLower(name)
		if key == "" {
			continue
		}
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		groups = append(groups, name)
	}
	sort.SliceStable(groups, func(i, j int) bool {
		return strings.ToLower(groups[i]) < strings.ToLower(groups[j])
	})
	return groups
}

func LatestProxiesWithFallback(proxyDAO ProxyDAO, fallback []Proxy) []Proxy {
	list, err := LoadLatestProxiesWithFallback(proxyDAO, fallback)
	if err != nil {
		logger.New("BrowserProxy").Error("读取最新代理目录失败", logger.F("error", err))
	}
	return list
}
