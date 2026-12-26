package fingerprintcheck

import (
	"encoding/base64"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestBuildOnlineCheckURLRoundTripAndStrictWhitelist(t *testing.T) {
	ctx := CheckContext{
		SchemaVersion: SchemaVersion,
		ProfileID:     "prof-us-1",
		ProfileName:   "US Shop </script><img src=x onerror=alert(1)>",
		EngineType:    "aliasmode-chromium",
		ChromeMajor:   160,
		UILanguage:    "en",
		Expected: ExpectedFingerprint{
			Seed:           "4242",
			Language:       "en-US",
			AcceptLanguage: "en-US,en",
			Timezone:       "America/New_York",
			WebRTCPolicy:   "disable_non_proxied_udp",
		},
		Proxy: ProxySummary{
			Configured:      true,
			Direct:          false,
			Mode:            "fixed",
			Protocol:        "socks5",
			DisplayName:     "US Node 1",
			ExpectedCountry: "US",
		},
	}

	got, err := BuildOnlineCheckURL("", ctx)
	if err != nil {
		t.Fatalf("BuildOnlineCheckURL error = %v", err)
	}
	if !strings.HasPrefix(got, DefaultOnlineCheckURL+"#ctx=") {
		t.Fatalf("url = %q, want default prefix with #ctx=", got)
	}
	parsed, err := url.Parse(got)
	if err != nil {
		t.Fatalf("parse url error = %v", err)
	}
	if parsed.RawQuery != "" {
		t.Fatalf("expected no query string so context never hits server: %q", parsed.RawQuery)
	}
	rawEncoded := strings.TrimPrefix(parsed.Fragment, "ctx=")
	decoded, err := base64.RawURLEncoding.DecodeString(rawEncoded)
	if err != nil {
		t.Fatalf("base64url decode error = %v", err)
	}
	var roundTrip CheckContext
	if err := json.Unmarshal(decoded, &roundTrip); err != nil {
		t.Fatalf("json unmarshal error = %v", err)
	}
	if roundTrip.ProfileID != ctx.ProfileID || roundTrip.Expected.Language != "en-US" || roundTrip.Proxy.ExpectedCountry != "US" {
		t.Fatalf("roundTrip mismatch: %+v", roundTrip)
	}
	for _, forbidden := range []string{"password", "secret", "proxyConfig", "sourceUrl", "userDataDir", "127.0.0.1"} {
		if strings.Contains(strings.ToLower(string(decoded)), strings.ToLower(forbidden)) {
			t.Fatalf("fragment unexpectedly contains forbidden key %q: %s", forbidden, string(decoded))
		}
	}
}

func TestNormalizeCheckBaseURLValidation(t *testing.T) {
	if got, err := NormalizeCheckBaseURL(""); err != nil || got != DefaultOnlineCheckURL {
		t.Fatalf("empty = (%q, %v)", got, err)
	}
	if got, err := NormalizeCheckBaseURL("https://check.example.com/app/#ignored"); err != nil || got != "https://check.example.com/app/" {
		t.Fatalf("custom = (%q, %v)", got, err)
	}
	for _, bad := range []string{"file:///tmp/x.html", "javascript:alert(1)", "data:text/html,hi", "not-a-url"} {
		if _, err := NormalizeCheckBaseURL(bad); err == nil {
			t.Fatalf("expected error for %q", bad)
		}
	}
}

func TestWriteOfflineCheckFileEscapesScriptAndCleansStaleFiles(t *testing.T) {
	dir := t.TempDir()
	now := time.Now()
	stalePath := filepath.Join(dir, "check-old-1.html")
	if err := os.WriteFile(stalePath, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	staleTime := now.Add(-48 * time.Hour)
	if err := os.Chtimes(stalePath, staleTime, staleTime); err != nil {
		t.Fatal(err)
	}

	ctx := CheckContext{
		ProfileID:   "prof/evil:1",
		ProfileName: "</script><script>alert(1)</script>",
		UILanguage:  "zh",
	}
	fileURL, err := writeOfflineCheckFileInDir(dir, ctx, now)
	if err != nil {
		t.Fatalf("writeOfflineCheckFileInDir error = %v", err)
	}
	if !strings.HasPrefix(fileURL, "file://") {
		t.Fatalf("fileURL = %q, want file://", fileURL)
	}
	if _, err := os.Stat(stalePath); !os.IsNotExist(err) {
		t.Fatalf("expected stale file to be cleaned up")
	}

	parsed, err := url.Parse(fileURL)
	if err != nil {
		t.Fatal(err)
	}
	pagePath := parsed.Path
	if runtime.GOOS == "windows" && len(pagePath) >= 3 && pagePath[0] == '/' && pagePath[2] == ':' {
		pagePath = strings.TrimPrefix(pagePath, "/")
	}
	contentBytes, err := os.ReadFile(filepath.FromSlash(pagePath))
	if err != nil {
		t.Fatal(err)
	}
	content := string(contentBytes)
	expectedScriptTag := `<script id="ant-check-ctx" type="application/json">` + offlineContextPlaceholder + `</script>`
	if strings.Contains(content, expectedScriptTag) {
		t.Fatalf("script tag placeholder was not replaced")
	}
	if strings.Contains(content, "</script><script>alert(1)</script>") {
		t.Fatalf("raw closing script tag leaked into offline HTML")
	}
	if !strings.Contains(content, `\u003c/script\u003e`) {
		t.Fatalf("expected escaped closing script tag in inline JSON")
	}
}

func TestIsLegacyCheckBookmarkURL(t *testing.T) {
	cases := []struct {
		url  string
		want bool
	}{
		{"ant://fingerprint-check", true},
		{"ANT://FINGERPRINT-CHECK", true},
		{"file:///D:/Tools/AntBrowser/data/fingerprint-check/p1/index.html?profileId=p1", true},
		{"file:///tmp/data/fingerprint-check/abc/index.html", true},
		{"https://fingerprint.horizon2nd.com/", false},
		{"https://tokentea.github.io/Ant-Browser/check/", false},
		{"file:///D:/other/index.html", false},
		{"", false},
	}
	for _, tc := range cases {
		if got := IsLegacyCheckBookmarkURL(tc.url); got != tc.want {
			t.Fatalf("IsLegacyCheckBookmarkURL(%q) = %v, want %v", tc.url, got, tc.want)
		}
	}
}
