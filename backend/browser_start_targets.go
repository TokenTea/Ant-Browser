package backend

import (
	"ant-chrome/backend/internal/config"
)

func browserLightStartEnabled(cfg *config.Config) bool {
	if cfg == nil || cfg.Browser.LightStartEnabled == nil {
		return true
	}
	return *cfg.Browser.LightStartEnabled
}

func resolveConfiguredStartTargets(startURLs []string, defaultStartURLs []string, skipDefaultStartURLs bool) []string {
	normalizedStartURLs := normalizeNonEmptyStrings(startURLs)
	if len(normalizedStartURLs) > 0 {
		return normalizedStartURLs
	}

	if skipDefaultStartURLs {
		return nil
	}

	return normalizeNonEmptyStrings(defaultStartURLs)
}
