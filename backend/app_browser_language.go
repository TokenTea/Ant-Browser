package backend

import (
	"ant-chrome/backend/internal/browser"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

const (
	browserLangArg              = "--lang"
	browserAcceptLangArg        = "--accept-lang"
	browserTimezoneArg          = "--timezone"
	browserAliasmodeLocaleArg   = "--fingerprint-locale"
	browserAliasmodeTimezoneArg = "--fingerprint-timezone"
	browserDefaultEncoding      = "UTF-8"
)

func normalizeBrowserLanguageArgs(args []string) []string {
	if len(args) == 0 {
		return args
	}

	normalized := append([]string{}, args...)
	lang := browserLastNonEmptyArgValue(normalized, browserLangArg, browserAliasmodeLocaleArg)
	acceptLang := browserLastNonEmptyArgValue(normalized, browserAcceptLangArg)

	if lang != "" && acceptLang == "" {
		normalized = append(normalized, fmt.Sprintf("%s=%s", browserAcceptLangArg, buildAcceptLanguage(lang)))
	}
	if lang == "" && acceptLang != "" {
		if inferredLang := browserLangFromAcceptLanguage(acceptLang); inferredLang != "" {
			normalized = append(normalized, fmt.Sprintf("%s=%s", browserLangArg, inferredLang))
		}
	}
	return normalized
}

func resolveBrowserWebRTCPolicyFromArgs(args []string) string {
	return resolveBrowserWebRTCPolicyForEngine(args, "")
}

func resolveBrowserWebRTCPolicyForEngine(args []string, engineType string) string {
	normalizedEngine := browser.NormalizeCoreEngineType(engineType)
	allowAliasmodeUDPFlag := strings.TrimSpace(engineType) == "" || normalizedEngine == browser.CoreEngineAliasmodeChromium

	policy := ""
	for _, raw := range args {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			continue
		}
		lower := strings.ToLower(trimmed)
		switch {
		case lower == "--disable-non-proxied-udp":
			policy = "disable_non_proxied_udp"
		case strings.HasPrefix(lower, "--webrtc-ip-handling-policy="):
			if val := strings.TrimSpace(trimmed[len("--webrtc-ip-handling-policy="):]); val != "" {
				policy = val
			}
		case strings.HasPrefix(lower, "--force-webrtc-ip-handling-policy="):
			if val := strings.TrimSpace(trimmed[len("--force-webrtc-ip-handling-policy="):]); val != "" {
				policy = val
			}
		case allowAliasmodeUDPFlag && strings.HasPrefix(lower, "--fingerprint-webrtc-udp="):
			val := strings.ToLower(strings.TrimSpace(trimmed[len("--fingerprint-webrtc-udp="):]))
			switch val {
			case "block":
				policy = "disable_non_proxied_udp"
			case "direct", "allow":
				policy = ""
			case "proxy":
				// Keep an active disable_non_proxied_udp policy so non-proxied UDP stays blocked.
			}
		}
	}
	return policy
}

func writeBrowserLanguagePreferences(userDataDir string, args []string) error {
	return writeBrowserLanguagePreferencesForEngine(userDataDir, args, "")
}

func writeBrowserLanguagePreferencesForEngine(userDataDir string, args []string, engineType string) error {
	lang := browserLastNonEmptyArgValue(args, browserLangArg, browserAliasmodeLocaleArg)
	acceptLang := browserLastNonEmptyArgValue(args, browserAcceptLangArg)
	timezone := browserLastNonEmptyArgValue(args, browserTimezoneArg, browserAliasmodeTimezoneArg)
	webrtcPolicy := resolveBrowserWebRTCPolicyForEngine(args, engineType)
	if acceptLang == "" && lang != "" {
		acceptLang = buildAcceptLanguage(lang)
	}
	if lang == "" && acceptLang != "" {
		lang = browserLangFromAcceptLanguage(acceptLang)
	}
	if err := writeBrowserProfilePreferencesFile(userDataDir, lang, acceptLang, webrtcPolicy); err != nil {
		return err
	}
	return writeBrowserLocalStateLocale(userDataDir, lang, timezone)
}

func writeBrowserProfilePreferencesFile(userDataDir string, lang string, acceptLang string, webrtcPolicy string) error {
	profileDir, err := browser.ResolveChromeProfileDir(userDataDir)
	if err != nil {
		return err
	}
	prefsPath := filepath.Join(profileDir, "Preferences")

	hasLanguageOrWebRTC := lang != "" || acceptLang != "" || webrtcPolicy != ""
	prefs := map[string]interface{}{}
	data, readErr := os.ReadFile(prefsPath)
	if readErr != nil {
		if !os.IsNotExist(readErr) {
			return readErr
		}
		if !hasLanguageOrWebRTC {
			return nil
		}
	} else if len(strings.TrimSpace(string(data))) > 0 {
		if err := json.Unmarshal(data, &prefs); err != nil {
			return fmt.Errorf("解析浏览器偏好失败: %w", err)
		}
		if prefs == nil {
			prefs = map[string]interface{}{}
		}
	}

	if !hasLanguageOrWebRTC {
		webrtc, ok := prefs["webrtc"].(map[string]interface{})
		if !ok {
			return nil
		}
		if _, hasPolicy := webrtc["ip_handling_policy"]; !hasPolicy {
			return nil
		}
		delete(webrtc, "ip_handling_policy")
		if len(webrtc) == 0 {
			delete(prefs, "webrtc")
		} else {
			prefs["webrtc"] = webrtc
		}
		return writeJSONMapFile(prefsPath, prefs)
	}

	if err := os.MkdirAll(profileDir, 0o755); err != nil {
		return err
	}

	if acceptLang != "" {
		intl, _ := prefs["intl"].(map[string]interface{})
		if intl == nil {
			intl = map[string]interface{}{}
		}
		intl["accept_languages"] = acceptLang
		intl["selected_languages"] = acceptLang
		prefs["intl"] = intl
	}

	if lang != "" {
		spellcheck, _ := prefs["spellcheck"].(map[string]interface{})
		if spellcheck == nil {
			spellcheck = map[string]interface{}{}
		}
		spellcheck["dictionaries"] = []string{lang}
		prefs["spellcheck"] = spellcheck
	}

	if webrtcPolicy != "" {
		webrtc, _ := prefs["webrtc"].(map[string]interface{})
		if webrtc == nil {
			webrtc = map[string]interface{}{}
		}
		webrtc["ip_handling_policy"] = webrtcPolicy
		prefs["webrtc"] = webrtc
	} else if webrtc, ok := prefs["webrtc"].(map[string]interface{}); ok {
		if _, hasPolicy := webrtc["ip_handling_policy"]; hasPolicy {
			delete(webrtc, "ip_handling_policy")
			if len(webrtc) == 0 {
				delete(prefs, "webrtc")
			} else {
				prefs["webrtc"] = webrtc
			}
		}
	}

	webkit, _ := prefs["webkit"].(map[string]interface{})
	if webkit == nil {
		webkit = map[string]interface{}{}
	}
	webprefs, _ := webkit["webprefs"].(map[string]interface{})
	if webprefs == nil {
		webprefs = map[string]interface{}{}
	}
	webprefs["default_encoding"] = browserDefaultEncoding
	webkit["webprefs"] = webprefs
	prefs["webkit"] = webkit

	return writeJSONMapFile(prefsPath, prefs)
}

func writeJSONMapFile(path string, payload map[string]interface{}) error {
	data, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	tmpFile, err := os.CreateTemp(dir, ".tmp-json-*")
	if err != nil {
		return os.WriteFile(path, append(data, '\n'), 0o644)
	}
	tmpPath := tmpFile.Name()
	if _, err := tmpFile.Write(append(data, '\n')); err != nil {
		_ = tmpFile.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmpFile.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		_ = os.Remove(tmpPath)
		return os.WriteFile(path, append(data, '\n'), 0o644)
	}
	return nil
}

func writeBrowserLocalStateLocale(userDataDir string, lang string, timezone string) error {
	lang = strings.TrimSpace(lang)
	countryCode := resolveLocaleCountryCode(lang, timezone)
	if lang == "" && countryCode == "" {
		return nil
	}
	if err := os.MkdirAll(userDataDir, 0o755); err != nil {
		return err
	}

	localStatePath := filepath.Join(userDataDir, "Local State")
	state := map[string]interface{}{}
	if data, err := os.ReadFile(localStatePath); err == nil && len(strings.TrimSpace(string(data))) > 0 {
		if err := json.Unmarshal(data, &state); err != nil {
			return fmt.Errorf("解析浏览器 Local State 失败: %w", err)
		}
		if state == nil {
			state = map[string]interface{}{}
		}
	} else if err != nil && !os.IsNotExist(err) {
		return err
	}

	if lang != "" {
		intl, _ := state["intl"].(map[string]interface{})
		if intl == nil {
			intl = map[string]interface{}{}
		}
		intl["app_locale"] = lang
		state["intl"] = intl
	}
	if countryCode != "" {
		state["variations_country"] = strings.ToLower(countryCode)
	}
	return writeJSONMapFile(localStatePath, state)
}

func resolveLocaleCountryCode(lang string, timezone string) string {
	parts := strings.FieldsFunc(strings.TrimSpace(lang), func(r rune) bool { return r == '-' || r == '_' })
	for i := len(parts) - 1; i >= 1; i-- {
		token := strings.TrimSpace(parts[i])
		if len(token) == 2 && isASCIIAlpha(token) {
			return strings.ToUpper(token)
		}
	}
	return inferCountryCodeFromTimezone(timezone)
}

func isASCIIAlpha(value string) bool {
	if value == "" {
		return false
	}
	for i := 0; i < len(value); i++ {
		c := value[i]
		if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) {
			return false
		}
	}
	return true
}

func browserArgValue(args []string, key string) string {
	key = strings.ToLower(strings.TrimSpace(key))
	prefix := key + "="
	for i := len(args) - 1; i >= 0; i-- {
		arg := strings.TrimSpace(args[i])
		lower := strings.ToLower(arg)
		if strings.HasPrefix(lower, prefix) {
			return strings.TrimSpace(arg[len(prefix):])
		}
	}
	return ""
}

func browserLastArgValue(args []string, keys ...string) string {
	if len(keys) == 0 {
		return ""
	}
	prefixes := make([]string, 0, len(keys))
	for _, key := range keys {
		trimmed := strings.ToLower(strings.TrimSpace(key))
		if trimmed != "" {
			prefixes = append(prefixes, trimmed+"=")
		}
	}
	for i := len(args) - 1; i >= 0; i-- {
		arg := strings.TrimSpace(args[i])
		lower := strings.ToLower(arg)
		for _, prefix := range prefixes {
			if strings.HasPrefix(lower, prefix) {
				return strings.TrimSpace(arg[len(prefix):])
			}
		}
	}
	return ""
}

func browserLastNonEmptyArgValue(args []string, keys ...string) string {
	if len(keys) == 0 {
		return ""
	}
	prefixes := make([]string, 0, len(keys))
	for _, key := range keys {
		trimmed := strings.ToLower(strings.TrimSpace(key))
		if trimmed != "" {
			prefixes = append(prefixes, trimmed+"=")
		}
	}
	for i := len(args) - 1; i >= 0; i-- {
		arg := strings.TrimSpace(args[i])
		lower := strings.ToLower(arg)
		for _, prefix := range prefixes {
			if strings.HasPrefix(lower, prefix) {
				if value := strings.TrimSpace(arg[len(prefix):]); value != "" {
					return value
				}
			}
		}
	}
	return ""
}

func browserArgsHaveFingerprintSeed(args []string) bool {
	return browser.ArgsHaveFingerprintSeed(args)
}

func browserFingerprintSeedForProfileID(profileID string) int {
	return browser.FingerprintSeedForProfileID(profileID)
}

func ensureExplicitFingerprintSeed(args []string, sourceProfileID string) []string {
	return browser.EnsureExplicitFingerprintSeed(args, sourceProfileID)
}

func buildAcceptLanguage(lang string) string {
	lang = strings.TrimSpace(lang)
	if lang == "" {
		return ""
	}
	base := strings.FieldsFunc(lang, func(r rune) bool { return r == '-' || r == '_' })[0]
	if base == "" || strings.EqualFold(base, lang) {
		return lang
	}
	return lang + "," + base
}

func browserLangFromAcceptLanguage(acceptLang string) string {
	for _, part := range strings.Split(acceptLang, ",") {
		value := strings.TrimSpace(strings.Split(part, ";")[0])
		if value != "" {
			return value
		}
	}
	return ""
}
