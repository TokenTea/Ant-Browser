package main

import (
	"net/url"
	"strings"
)

func parseExternalURLFromArgs(args []string) string {
	for i := 0; i < len(args); i++ {
		arg := strings.TrimSpace(args[i])
		if arg == "" {
			continue
		}
		if strings.EqualFold(arg, "--open-url") {
			if i+1 < len(args) {
				if parsed := sanitizeExternalHTTPURL(args[i+1]); parsed != "" {
					return parsed
				}
				i++
			}
			continue
		}
		if len(arg) > len("--open-url=") && strings.EqualFold(arg[:len("--open-url=")], "--open-url=") {
			if parsed := sanitizeExternalHTTPURL(arg[len("--open-url="):]); parsed != "" {
				return parsed
			}
			continue
		}
		if parsed := sanitizeExternalHTTPURL(arg); parsed != "" {
			return parsed
		}
	}
	return ""
}

func sanitizeExternalHTTPURL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.ContainsAny(trimmed, "\r\n") {
		return ""
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed == nil {
		return ""
	}
	scheme := strings.ToLower(strings.TrimSpace(parsed.Scheme))
	if scheme != "http" && scheme != "https" {
		return ""
	}
	if strings.TrimSpace(parsed.Host) == "" {
		return ""
	}
	parsed.Scheme = scheme
	return parsed.String()
}
