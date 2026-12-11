package backend

import (
	"ant-chrome/backend/internal/config"
	"time"
)

const (
	defaultBrowserStartReadyTimeout = 3 * time.Second
	defaultBrowserStartStableWindow = 1200 * time.Millisecond
)

func browserStartReadyTimeoutMillis(cfg *config.Config) int {
	fallback := int(defaultBrowserStartReadyTimeout / time.Millisecond)
	if cfg == nil {
		return fallback
	}
	if cfg.Browser.StartReadyTimeoutMs > 0 {
		return cfg.Browser.StartReadyTimeoutMs
	}
	return fallback
}

func browserStartStableWindowMillis(cfg *config.Config) int {
	fallback := int(defaultBrowserStartStableWindow / time.Millisecond)
	if cfg == nil {
		return fallback
	}
	if cfg.Browser.StartStableWindowMs > 0 {
		return cfg.Browser.StartStableWindowMs
	}
	return fallback
}
