package browser

import (
	"path/filepath"
	"strings"
)

const (
	// CoreEngineAuto 表示未显式指定驱动类型，由应用按静态特征或默认策略推断。
	CoreEngineAuto                = ""
	CoreEngineFingerprintChromium = "fingerprint-chromium"
	CoreEngineAliasmodeChromium   = "aliasmode-chromium"
	CoreEngineVanillaChromium     = "vanilla-chromium"

	CoreEngineSourceManual   = "manual"
	CoreEngineSourceDetected = "detected"
	CoreEngineSourceDefault  = "default"
)

// NormalizeCoreEngineType 归一化前端/存储传入的内核驱动类型。
// 未识别或自动识别值统一归一为空串，确保降级安全。
func NormalizeCoreEngineType(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "auto", "default":
		return CoreEngineAuto
	case CoreEngineFingerprintChromium, "fingerprint", "adryfish", "fp":
		return CoreEngineFingerprintChromium
	case CoreEngineAliasmodeChromium, "aliasmode":
		return CoreEngineAliasmodeChromium
	case CoreEngineVanillaChromium, "vanilla", "native", "chromium", "chrome":
		return CoreEngineVanillaChromium
	default:
		return CoreEngineAuto
	}
}

// DetectCoreEngineType 解析内核实际生效的驱动类型及判定来源。
// 优先使用显式配置；否则零子进程静态识别路径/名称特征，默认兜底 fingerprint-chromium。
func DetectCoreEngineType(core Core) (effective string, source string) {
	if explicit := NormalizeCoreEngineType(core.EngineType); explicit != "" {
		return explicit, CoreEngineSourceManual
	}

	normalizedName := strings.ToLower(strings.TrimSpace(core.CoreName))
	normalizedPath := strings.ToLower(filepath.ToSlash(strings.TrimSpace(core.CorePath)))
	combined := normalizedName + " " + normalizedPath

	if strings.Contains(combined, "aliasmode") {
		return CoreEngineAliasmodeChromium, CoreEngineSourceDetected
	}
	if strings.Contains(normalizedPath, "google/chrome/application") ||
		strings.Contains(normalizedPath, "microsoft/edge/application") ||
		strings.Contains(combined, "msedge") ||
		strings.Contains(combined, "microsoft edge") ||
		strings.Contains(combined, "vanilla") ||
		strings.Contains(normalizedName, "原生") {
		return CoreEngineVanillaChromium, CoreEngineSourceDetected
	}
	return CoreEngineFingerprintChromium, CoreEngineSourceDefault
}

// CoreEngineDisplayName 返回驱动的简明展示名称。
func CoreEngineDisplayName(engineType string) string {
	switch NormalizeCoreEngineType(engineType) {
	case CoreEngineAliasmodeChromium:
		return "Aliasmode Chromium"
	case CoreEngineVanillaChromium:
		return "Vanilla Chromium (原生)"
	default:
		return "Fingerprint Chromium"
	}
}
