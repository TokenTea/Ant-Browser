package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/logger"
	"strings"
)

func sanitizeManagedLaunchArgs(args []string) ([]string, []string) {
	return browser.SanitizeManagedLaunchArgsWithRemoved(args)
}

func logManagedLaunchArgOverrides(log *logger.Logger, profileId string, source string, managedArgs []string) {
	if log == nil || len(managedArgs) == 0 {
		return
	}
	log.Warn("忽略由系统接管的浏览器启动参数",
		logger.F("profile_id", profileId),
		logger.F("source", source),
		logger.F("managed_args", managedArgs),
	)
}

func appendUniqueString(items []string, value string) []string {
	for _, item := range items {
		if strings.EqualFold(item, value) {
			return items
		}
	}
	return append(items, value)
}

func resolveConfiguredStartTargets(startURLs []string, defaultStartURLs []string, skipDefaultStartURLs bool) []string {
	normalizedStartURLs := sanitizeLaunchTargetURLs(startURLs)
	if len(normalizedStartURLs) > 0 {
		return normalizedStartURLs
	}

	if skipDefaultStartURLs {
		return nil
	}

	return sanitizeLaunchTargetURLs(defaultStartURLs)
}

func sanitizeLaunchTargetURLs(urls []string) []string {
	if len(urls) == 0 {
		return nil
	}
	sanitizedArgs := browser.SanitizeManagedLaunchArgs(urls)
	if len(sanitizedArgs) == 0 {
		return nil
	}
	out := make([]string, 0, len(sanitizedArgs))
	for _, item := range sanitizedArgs {
		trimmed := strings.TrimSpace(item)
		if trimmed == "" || strings.HasPrefix(trimmed, "-") {
			continue
		}
		out = append(out, trimmed)
	}
	if len(out) == 0 {
		return nil
	}
	return out
}
