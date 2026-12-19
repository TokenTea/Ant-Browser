package backend

import (
	"testing"
	"time"
)

func TestBuildProxyLocationResolveResultUsesRawCountryCode(t *testing.T) {
	health := ProxyIPHealthResult{
		ProxyId: "proxy-1",
		Ok:      true,
		Country: "Hong Kong SAR China",
		City:    "Hong Kong",
		RawData: map[string]interface{}{
			"countryCode": "HK",
		},
	}

	result := buildProxyLocationResolveResult("proxy-1", health, "ip_health", "2026-07-20T00:00:00Z")
	if !result.Ok {
		t.Fatalf("result.Ok = false, want true: %+v", result)
	}
	if result.Lang != "zh-HK" {
		t.Fatalf("result.Lang = %q, want %q", result.Lang, "zh-HK")
	}
	if result.Timezone != "Asia/Hong_Kong" {
		t.Fatalf("result.Timezone = %q, want %q", result.Timezone, "Asia/Hong_Kong")
	}
	if result.TimezoneSource != "country" {
		t.Fatalf("result.TimezoneSource = %q, want country", result.TimezoneSource)
	}
	if result.Error != "" {
		t.Fatalf("result.Error = %q, want empty", result.Error)
	}
}

func TestBuildProxyLocationResolveResultPrefersRawTimezone(t *testing.T) {
	health := ProxyIPHealthResult{
		ProxyId: "proxy-us-west",
		Ok:      true,
		Country: "United States",
		City:    "",
		RawData: map[string]interface{}{
			"countryCode": "US",
			"timezone":    "America/Los_Angeles",
		},
	}

	result := buildProxyLocationResolveResult("proxy-us-west", health, "ip_health", "2026-07-20T00:00:00Z")
	if !result.Ok {
		t.Fatalf("result.Ok = false, want true: %+v", result)
	}
	if result.Timezone != "America/Los_Angeles" {
		t.Fatalf("result.Timezone = %q, want %q", result.Timezone, "America/Los_Angeles")
	}
	if result.TimezoneSource != "ip" {
		t.Fatalf("result.TimezoneSource = %q, want ip", result.TimezoneSource)
	}
}

func TestBuildProxyLocationResolveResultReadsNestedRawTimezone(t *testing.T) {
	health := ProxyIPHealthResult{
		ProxyId: "proxy-au-adelaide",
		Ok:      true,
		Country: "Australia",
		City:    "Adelaide",
		RawData: map[string]interface{}{
			"countryCode": "AU",
			"location": map[string]interface{}{
				"timezone": "Australia/Adelaide",
			},
		},
	}

	result := buildProxyLocationResolveResult("proxy-au-adelaide", health, "ip_health", "2026-07-20T00:00:00Z")
	if !result.Ok {
		t.Fatalf("result.Ok = false, want true: %+v", result)
	}
	if result.Timezone != "Australia/Adelaide" {
		t.Fatalf("result.Timezone = %q, want %q", result.Timezone, "Australia/Adelaide")
	}
	if result.TimezoneSource != "ip" {
		t.Fatalf("result.TimezoneSource = %q, want ip", result.TimezoneSource)
	}
}

func TestBuildProxyLocationResolveResultIgnoresInvalidRawTimezone(t *testing.T) {
	health := ProxyIPHealthResult{
		ProxyId: "proxy-us-east",
		Ok:      true,
		Country: "United States",
		RawData: map[string]interface{}{
			"countryCode": "US",
			"timezone":    "Not/A_Timezone",
		},
	}

	result := buildProxyLocationResolveResult("proxy-us-east", health, "ip_health", "2026-07-20T00:00:00Z")
	if result.Timezone != "America/New_York" {
		t.Fatalf("result.Timezone = %q, want %q", result.Timezone, "America/New_York")
	}
	if result.TimezoneSource != "country" {
		t.Fatalf("result.TimezoneSource = %q, want country", result.TimezoneSource)
	}
}

func TestDefaultProxyLocationOptionsCoverPriorityRegions(t *testing.T) {
	got := defaultProxyLocationOptions()
	seen := make(map[string]bool, len(got))
	for _, option := range got {
		seen[option.Label] = true
	}

	for _, countryCode := range []string{"US", "GB", "DE", "JP", "KR", "SG", "HK", "TW", "IN", "CA", "RU"} {
		option, ok := countryLocaleDefaults[countryCode]
		if !ok {
			t.Fatalf("countryLocaleDefaults[%q] is missing", countryCode)
		}
		if !seen[option.Label] {
			t.Errorf("default proxy location options do not include %s", countryCode)
		}
	}
}

func TestIsProxyIPHealthFresh(t *testing.T) {
	now := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)
	fresh := ProxyIPHealthResult{
		ProxyId:   "proxy-1",
		Ok:        true,
		UpdatedAt: now.Add(-10 * time.Minute).Format(time.RFC3339),
	}
	if !isProxyIPHealthFresh(fresh, now, defaultProxyLocationCacheTTL) {
		t.Fatal("10m old health result should be fresh under 30m TTL")
	}

	expired := ProxyIPHealthResult{
		ProxyId:   "proxy-1",
		Ok:        true,
		UpdatedAt: now.Add(-31 * time.Minute).Format(time.RFC3339),
	}
	if isProxyIPHealthFresh(expired, now, defaultProxyLocationCacheTTL) {
		t.Fatal("31m old health result should be expired under 30m TTL")
	}
	if isProxyIPHealthFresh(ProxyIPHealthResult{ProxyId: "proxy-1", Ok: true}, now, defaultProxyLocationCacheTTL) {
		t.Fatal("health result without UpdatedAt should not be treated as fresh")
	}
	future := ProxyIPHealthResult{
		ProxyId:   "proxy-1",
		Ok:        true,
		UpdatedAt: now.Add(2 * time.Minute).Format(time.RFC3339),
	}
	if isProxyIPHealthFresh(future, now, defaultProxyLocationCacheTTL) {
		t.Fatal("future UpdatedAt should not be treated as fresh")
	}
}

func TestBuildProxyLocationResolveResultUsesRegionFallback(t *testing.T) {
	health := ProxyIPHealthResult{
		ProxyId: "proxy-us-ca",
		Ok:      true,
		Country: "United States",
		Region:  "California",
		City:    "Fremont",
		RawData: map[string]interface{}{
			"countryCode": "US",
		},
	}
	result := buildProxyLocationResolveResult("proxy-us-ca", health, "ip_health", "2026-12-13T00:00:00Z")
	if result.Timezone != "America/Los_Angeles" || result.TimezoneSource != "region" {
		t.Fatalf("got timezone=%q source=%q, want America/Los_Angeles / region", result.Timezone, result.TimezoneSource)
	}
}

func TestTimezoneAndLangCompatibilityWithCountry(t *testing.T) {
	if !isTimezoneCompatibleWithCountry("US", "America/Los_Angeles") {
		t.Fatal("US should be compatible with America/Los_Angeles")
	}
	if !isTimezoneCompatibleWithCountry("US", "America/Kentucky/Louisville") {
		t.Fatal("exotic valid US timezone America/Kentucky/Louisville should not false-positive")
	}
	if isTimezoneCompatibleWithCountry("US", "Asia/Shanghai") {
		t.Fatal("US should not be compatible with Asia/Shanghai")
	}
	if isTimezoneCompatibleWithCountry("US", "system") {
		t.Fatal("US should not accept system timezone as compatible")
	}
	if !isLangCompatibleWithCountry("US", "en-US") {
		t.Fatal("US should be compatible with en-US")
	}
	if isLangCompatibleWithCountry("US", "zh-CN") {
		t.Fatal("US should not be compatible with zh-CN")
	}
	if isLangCompatibleWithCountry("US", "en-GB") {
		t.Fatal("US should flag en-GB region mismatch")
	}
	if !isLangCompatibleWithCountry("HK", "zh-HK") || !isLangCompatibleWithCountry("HK", "en-HK") {
		t.Fatal("HK should allow zh-HK and en-HK")
	}
	if got := inferCountryCodeFromTimezone("Asia/Tokyo"); got != "JP" {
		t.Fatalf("inferCountryCodeFromTimezone(Asia/Tokyo) = %q, want JP", got)
	}
}
