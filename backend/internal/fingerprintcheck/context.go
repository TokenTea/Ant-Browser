package fingerprintcheck

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	SchemaVersion            = 2
	DefaultOnlineCheckURL    = "https://fingerprint.horizon2nd.com/"
	DefaultCheckBookmarkName = "TokenT Fingerprint"
	LegacyCheckBookmarkURL   = "ant://fingerprint-check"
	OfflineCheckSentinelURL  = "ant://fingerprint-check-offline"

	offlineContextPlaceholder = "__ANT_CHECK_OFFLINE_CONTEXT__"
	tempDirName               = "ant-browser-check"
	tempRetention             = 24 * time.Hour
)

// ExpectedFingerprint is the strict whitelist of expected settings exposed to the check page.
type ExpectedFingerprint struct {
	Seed                string `json:"seed,omitempty"`
	Brand               string `json:"brand,omitempty"`
	BrandVersion        string `json:"brandVersion,omitempty"`
	Platform            string `json:"platform,omitempty"`
	PlatformVersion     string `json:"platformVersion,omitempty"`
	Language            string `json:"language,omitempty"`
	AcceptLanguage      string `json:"acceptLanguage,omitempty"`
	Timezone            string `json:"timezone,omitempty"`
	WindowSize          string `json:"windowSize,omitempty"`
	DeviceScaleFactor   string `json:"deviceScaleFactor,omitempty"`
	HardwareConcurrency string `json:"hardwareConcurrency,omitempty"`
	WebRTCPolicy        string `json:"webrtcPolicy,omitempty"`
	WebRTCUDPMode       string `json:"webrtcUdpMode,omitempty"`
	DisableSpoofing     string `json:"disableSpoofing,omitempty"`
	GPUHost             bool   `json:"gpuHost,omitempty"`
	CanvasNoise         string `json:"canvasNoise,omitempty"`
	ClientRectsNoise    string `json:"clientRectsNoise,omitempty"`
}

// ProxySummary is strictly sanitized: NEVER contains host, port, credentials, subscription URLs, or local paths.
type ProxySummary struct {
	Configured       bool   `json:"configured"`
	Direct           bool   `json:"direct"`
	Mode             string `json:"mode,omitempty"`
	Protocol         string `json:"protocol,omitempty"`
	IsChain          bool   `json:"isChain,omitempty"`
	HopCount         int    `json:"hopCount,omitempty"`
	DisplayName      string `json:"displayName,omitempty"`
	GroupName        string `json:"groupName,omitempty"`
	ExpectedCountry  string `json:"expectedCountry,omitempty"`
	ExpectedTimezone string `json:"expectedTimezone,omitempty"`
}

// CheckContext is the versioned, sanitized context passed to either the online HTTPS page (#ctx=...)
// or the embedded offline single-file HTML (__ANT_CHECK_OFFLINE_CONTEXT__).
type CheckContext struct {
	SchemaVersion int                 `json:"schemaVersion"`
	ProfileID     string              `json:"profileId,omitempty"`
	ProfileName   string              `json:"profileName,omitempty"`
	EngineType    string              `json:"engineType,omitempty"`
	ChromeMajor   int                 `json:"chromeMajor,omitempty"`
	UILanguage    string              `json:"uiLanguage"`
	GeneratedAt   string              `json:"generatedAt,omitempty"`
	Expected      ExpectedFingerprint `json:"expected"`
	Proxy         ProxySummary        `json:"proxy"`
}

// NormalizeCheckBaseURL validates an optional user-provided online check URL.
// Empty input returns DefaultOnlineCheckURL. Only http/https URLs are accepted.
func NormalizeCheckBaseURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return DefaultOnlineCheckURL, nil
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return "", fmt.Errorf("环境体检页地址格式无效: %w", err)
	}
	scheme := strings.ToLower(strings.TrimSpace(parsed.Scheme))
	if (scheme != "http" && scheme != "https") || strings.TrimSpace(parsed.Host) == "" {
		return "", fmt.Errorf("环境体检页地址必须是有效的 http:// 或 https:// URL")
	}
	parsed.Fragment = ""
	return parsed.String(), nil
}

// EncodeContextFragment serializes CheckContext as compact UTF-8 JSON and encodes it with Base64URL (no padding).
func EncodeContextFragment(ctx CheckContext) (string, error) {
	if ctx.SchemaVersion <= 0 {
		ctx.SchemaVersion = SchemaVersion
	}
	data, err := json.Marshal(ctx)
	if err != nil {
		return "", fmt.Errorf("序列化体检上下文失败: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(data), nil
}

// BuildOnlineCheckURL constructs the HTTPS URL with sanitized context placed inside the RFC 3986 fragment (#ctx=...).
func BuildOnlineCheckURL(baseURL string, ctx CheckContext) (string, error) {
	normalized, err := NormalizeCheckBaseURL(baseURL)
	if err != nil {
		return "", err
	}
	encoded, err := EncodeContextFragment(ctx)
	if err != nil {
		return "", err
	}
	return normalized + "#ctx=" + encoded, nil
}

// MarshalSafeInlineJSON produces HTML-safe JSON suitable for embedding inside a <script type="application/json"> tag.
func MarshalSafeInlineJSON(ctx CheckContext) (string, error) {
	if ctx.SchemaVersion <= 0 {
		ctx.SchemaVersion = SchemaVersion
	}
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(true)
	if err := enc.Encode(ctx); err != nil {
		return "", fmt.Errorf("序列化离线体检上下文失败: %w", err)
	}
	out := strings.TrimSpace(buf.String())
	out = strings.ReplaceAll(out, "\u2028", `\u2028`)
	out = strings.ReplaceAll(out, "\u2029", `\u2029`)
	return out, nil
}

// WriteTempOfflineCheckFile writes a sanitized offline single-file HTML report into the OS temp directory
// and removes stale files older than 24 hours.
func WriteTempOfflineCheckFile(ctx CheckContext) (string, error) {
	tempDir := filepath.Join(os.TempDir(), tempDirName)
	return writeOfflineCheckFileInDir(tempDir, ctx, time.Now())
}

func writeOfflineCheckFileInDir(tempDir string, ctx CheckContext, now time.Time) (string, error) {
	if err := os.MkdirAll(tempDir, 0o700); err != nil {
		return "", fmt.Errorf("创建离线体检临时目录失败: %w", err)
	}
	cleanupStaleTempFiles(tempDir, now, tempRetention)

	const offlineContextTag = `<script id="ant-check-ctx" type="application/json">` + offlineContextPlaceholder + `</script>`

	rawHTML := string(OfflineHTML())
	if !strings.Contains(rawHTML, offlineContextTag) {
		return "", fmt.Errorf("内嵌离线体检模板缺少上下文占位标签")
	}
	safeJSON, err := MarshalSafeInlineJSON(ctx)
	if err != nil {
		return "", err
	}
	safeTag := `<script id="ant-check-ctx" type="application/json">` + safeJSON + `</script>`
	pageHTML := strings.Replace(rawHTML, offlineContextTag, safeTag, 1)
	fileName := fmt.Sprintf("check-%s-%d.html", safeFileSegment(ctx.ProfileID), now.UnixNano())
	pagePath := filepath.Join(tempDir, fileName)
	if err := os.WriteFile(pagePath, []byte(pageHTML), 0o600); err != nil {
		return "", fmt.Errorf("写入离线体检页面失败: %w", err)
	}
	return pathToFileURL(pagePath), nil
}

func cleanupStaleTempFiles(dir string, now time.Time, maxAge time.Duration) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	cutoff := now.Add(-maxAge)
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(strings.ToLower(entry.Name()), ".html") {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		if info.ModTime().Before(cutoff) {
			_ = os.Remove(filepath.Join(dir, entry.Name()))
		}
	}
}

func pathToFileURL(filePath string) string {
	urlPath := filepath.ToSlash(filePath)
	if len(urlPath) >= 2 && urlPath[1] == ':' {
		urlPath = "/" + urlPath
	}
	return (&url.URL{Scheme: "file", Path: urlPath}).String()
}

func safeFileSegment(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "standalone"
	}
	var b strings.Builder
	for _, ch := range raw {
		if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '-' || ch == '_' {
			b.WriteRune(ch)
		} else {
			b.WriteByte('_')
		}
	}
	if b.Len() == 0 {
		return "standalone"
	}
	return b.String()
}

// IsLegacyCheckBookmarkURL returns true for legacy ant://fingerprint-check bookmarks
// and previously generated local file:///.../fingerprint-check/.../index.html bookmarks.
func IsLegacyCheckBookmarkURL(rawURL string) bool {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return false
	}
	lower := strings.ToLower(trimmed)
	if lower == LegacyCheckBookmarkURL {
		return true
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return false
	}
	if !strings.EqualFold(parsed.Scheme, "file") {
		return false
	}
	p := strings.ToLower(filepath.ToSlash(parsed.Path))
	return strings.Contains(p, "/fingerprint-check/") && strings.HasSuffix(p, "/index.html")
}

// IsLegacyCheckBookmarkName returns true for empty or built-in legacy fingerprint-check bookmark names
// so migrations can standardize them to DefaultCheckBookmarkName without overwriting custom user names.
func IsLegacyCheckBookmarkName(rawName string) bool {
	switch strings.ToLower(strings.TrimSpace(rawName)) {
	case "", "指纹检测", "环境体检", "fingerprint", "fingerprint check", "tokent fingerprint":
		return true
	default:
		return false
	}
}
