package browser

import (
	"fmt"
	"strings"
)

const (
	RestoreLastSessionFollow   = ""
	RestoreLastSessionEnabled  = "enabled"
	RestoreLastSessionDisabled = "disabled"
)

const (
	ProxyModeFixed   = "fixed"
	ProxyModeDynamic = "dynamic"
	ProxyModeLocal   = "local"
)

func normalizeMemoryLimitMB(value int) int {
	if value <= 0 {
		return 0
	}
	return value
}

func NormalizeRestoreLastSessionMode(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "", "follow", "default", "inherit":
		return RestoreLastSessionFollow
	case "on", "true", "enabled", "enable":
		return RestoreLastSessionEnabled
	case "off", "false", "disabled", "disable":
		return RestoreLastSessionDisabled
	default:
		return RestoreLastSessionFollow
	}
}

func NormalizeProxyMode(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case ProxyModeDynamic:
		return ProxyModeDynamic
	case ProxyModeLocal:
		return ProxyModeLocal
	default:
		return ProxyModeFixed
	}
}

func NormalizeProxyGroupName(value string) string {
	return strings.TrimSpace(value)
}

func IsDynamicProxyMode(value string) bool {
	return NormalizeProxyMode(value) == ProxyModeDynamic
}

type resolvedProfileProxyInput struct {
	ProxyMode        string
	ProxyGroupName   string
	ProxyId          string
	ProxyConfig      string
	SelectedProxy    Proxy
	HasSelectedProxy bool
	FallbackToDirect bool
}

func (m *Manager) resolveProfileProxyInput(input ProfileInput) (resolvedProfileProxyInput, error) {
	proxyId := strings.TrimSpace(input.ProxyId)
	proxyConfig := strings.TrimSpace(input.ProxyConfig)
	mode := strings.ToLower(strings.TrimSpace(input.ProxyMode))
	if mode == "" {
		if proxyId == "" && proxyConfig != "" {
			mode = ProxyModeLocal
		} else {
			mode = ProxyModeFixed
		}
	}
	mode = NormalizeProxyMode(mode)
	groupName := NormalizeProxyGroupName(input.ProxyGroupName)

	if mode == ProxyModeDynamic {
		if proxyId != "" || proxyConfig != "" {
			return resolvedProfileProxyInput{}, fmt.Errorf("动态代理模式不能绑定固定 proxyId 或本地 proxyConfig")
		}
		return resolvedProfileProxyInput{
			ProxyMode:      mode,
			ProxyGroupName: groupName,
		}, nil
	}

	if mode == ProxyModeLocal {
		if proxyConfig == "" {
			return resolvedProfileProxyInput{}, fmt.Errorf("本地代理地址不能为空")
		}
		return resolvedProfileProxyInput{
			ProxyMode:   mode,
			ProxyConfig: proxyConfig,
		}, nil
	}

	if proxyId != "" {
		if proxyItem, ok := m.GetProxyByID(proxyId); ok {
			return resolvedProfileProxyInput{
				ProxyMode:        ProxyModeFixed,
				ProxyId:          strings.TrimSpace(proxyItem.ProxyId),
				ProxyConfig:      strings.TrimSpace(proxyItem.ProxyConfig),
				SelectedProxy:    proxyItem,
				HasSelectedProxy: true,
			}, nil
		}
		return resolvedProfileProxyInput{}, fmt.Errorf("代理ID不存在（proxy id not found: %s）。请重新选择代理后再保存（不会自动降级为代理配置或直连）", proxyId)
	}

	if proxyConfig != "" {
		return resolvedProfileProxyInput{
			ProxyMode:   ProxyModeFixed,
			ProxyId:     "",
			ProxyConfig: proxyConfig,
		}, nil
	}

	return resolvedProfileProxyInput{
		ProxyMode:        ProxyModeFixed,
		ProxyId:          "",
		ProxyConfig:      "",
		FallbackToDirect: true,
	}, nil
}

var effectiveRuntimeFingerprintArgs = []string{
	"--disable-non-proxied-udp",
}

func upgradeLegacyMinimalFingerprintArgs(args []string) []string {
	if !isLegacyMinimalFingerprintArgs(args) {
		return append([]string{}, args...)
	}
	out := append([]string{}, args...)
	for _, defaultArg := range effectiveRuntimeFingerprintArgs {
		if !fingerprintArgContains(out, defaultArg) {
			out = append(out, defaultArg)
		}
	}
	return out
}

func isLegacyMinimalFingerprintArgs(args []string) bool {
	if len(args) != 2 {
		return false
	}
	hasBrand := false
	hasPlatform := false
	for _, arg := range args {
		trimmed := strings.TrimSpace(arg)
		if strings.HasPrefix(trimmed, "--fingerprint-brand=") {
			hasBrand = true
		}
		if strings.HasPrefix(trimmed, "--fingerprint-platform=") {
			hasPlatform = true
		}
	}
	return hasBrand && hasPlatform
}

func fingerprintArgContains(args []string, expected string) bool {
	for _, arg := range args {
		if strings.TrimSpace(arg) == expected {
			return true
		}
	}
	return false
}

// FingerprintSeedForProfileID deterministically maps a profile ID to a 32-bit positive seed in [1, 2147483647].
func FingerprintSeedForProfileID(profileID string) int {
	var seed uint32
	for _, char := range profileID {
		seed = (seed << 5) - seed + uint32(char)
	}
	masked := int(seed & 0x7fffffff)
	if masked == 0 {
		return 1
	}
	return masked
}

// ArgsHaveFingerprintSeed reports whether args already specify a non-empty --fingerprint= value.
func ArgsHaveFingerprintSeed(args []string) bool {
	for i := len(args) - 1; i >= 0; i-- {
		trimmed := strings.TrimSpace(args[i])
		if strings.HasPrefix(strings.ToLower(trimmed), "--fingerprint=") {
			return strings.TrimSpace(trimmed[len("--fingerprint="):]) != ""
		}
	}
	return false
}

// EnsureExplicitFingerprintSeed pins a 32-bit seed derived from sourceProfileID when no explicit seed is present.
func EnsureExplicitFingerprintSeed(args []string, sourceProfileID string) []string {
	out := append([]string{}, args...)
	if ArgsHaveFingerprintSeed(out) {
		return out
	}
	if strings.TrimSpace(sourceProfileID) == "" {
		return out
	}
	return append(out, fmt.Sprintf("--fingerprint=%d", FingerprintSeedForProfileID(sourceProfileID)))
}
