package backend

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"
	_ "time/tzdata"
)

const defaultProxyLocationCacheTTL = 30 * time.Minute

type ProxyLocationResolveResult struct {
	ProxyId        string                `json:"proxyId"`
	Ok             bool                  `json:"ok"`
	Auto           bool                  `json:"auto"`
	Source         string                `json:"source"`
	Error          string                `json:"error"`
	IP             string                `json:"ip"`
	Country        string                `json:"country"`
	Region         string                `json:"region"`
	City           string                `json:"city"`
	Timezone       string                `json:"timezone"`
	TimezoneSource string                `json:"timezoneSource"`
	Lang           string                `json:"lang"`
	Health         *ProxyIPHealthResult  `json:"health,omitempty"`
	Alternates     []ProxyLocationOption `json:"alternates,omitempty"`
	ResolvedAt     string                `json:"resolvedAt"`
}

type ProxyLocationOption struct {
	Label    string `json:"label"`
	Timezone string `json:"timezone"`
	Lang     string `json:"lang"`
}

var countryLocaleDefaults = map[string]ProxyLocationOption{
	"CN": {Label: "中国", Timezone: "Asia/Shanghai", Lang: "zh-CN"},
	"HK": {Label: "中国香港", Timezone: "Asia/Hong_Kong", Lang: "zh-HK"},
	"MO": {Label: "中国澳门", Timezone: "Asia/Macau", Lang: "zh-MO"},
	"TW": {Label: "中国台湾", Timezone: "Asia/Taipei", Lang: "zh-TW"},
	"US": {Label: "美国", Timezone: "America/New_York", Lang: "en-US"},
	"GB": {Label: "英国", Timezone: "Europe/London", Lang: "en-GB"},
	"JP": {Label: "日本", Timezone: "Asia/Tokyo", Lang: "ja-JP"},
	"KR": {Label: "韩国", Timezone: "Asia/Seoul", Lang: "ko-KR"},
	"SG": {Label: "新加坡", Timezone: "Asia/Singapore", Lang: "en-SG"},
	"DE": {Label: "德国", Timezone: "Europe/Berlin", Lang: "de-DE"},
	"FR": {Label: "法国", Timezone: "Europe/Paris", Lang: "fr-FR"},
	"NL": {Label: "荷兰", Timezone: "Europe/Amsterdam", Lang: "nl-NL"},
	"CA": {Label: "加拿大", Timezone: "America/Toronto", Lang: "en-CA"},
	"AU": {Label: "澳大利亚", Timezone: "Australia/Sydney", Lang: "en-AU"},
	"NZ": {Label: "新西兰", Timezone: "Pacific/Auckland", Lang: "en-NZ"},
	"RU": {Label: "俄罗斯", Timezone: "Europe/Moscow", Lang: "ru-RU"},
	"BR": {Label: "巴西", Timezone: "America/Sao_Paulo", Lang: "pt-BR"},
	"IN": {Label: "印度", Timezone: "Asia/Kolkata", Lang: "en-IN"},
	"MY": {Label: "马来西亚", Timezone: "Asia/Kuala_Lumpur", Lang: "ms-MY"},
	"TH": {Label: "泰国", Timezone: "Asia/Bangkok", Lang: "th-TH"},
	"VN": {Label: "越南", Timezone: "Asia/Ho_Chi_Minh", Lang: "vi-VN"},
	"ID": {Label: "印度尼西亚", Timezone: "Asia/Jakarta", Lang: "id-ID"},
	"PH": {Label: "菲律宾", Timezone: "Asia/Manila", Lang: "en-PH"},
	"TR": {Label: "土耳其", Timezone: "Europe/Istanbul", Lang: "tr-TR"},
	"AE": {Label: "阿联酋", Timezone: "Asia/Dubai", Lang: "ar-AE"},
	"SA": {Label: "沙特阿拉伯", Timezone: "Asia/Riyadh", Lang: "ar-SA"},
	"IL": {Label: "以色列", Timezone: "Asia/Jerusalem", Lang: "he-IL"},
	"PL": {Label: "波兰", Timezone: "Europe/Warsaw", Lang: "pl-PL"},
	"IT": {Label: "意大利", Timezone: "Europe/Rome", Lang: "it-IT"},
	"ES": {Label: "西班牙", Timezone: "Europe/Madrid", Lang: "es-ES"},
	"PT": {Label: "葡萄牙", Timezone: "Europe/Lisbon", Lang: "pt-PT"},
	"CH": {Label: "瑞士", Timezone: "Europe/Zurich", Lang: "de-CH"},
	"AT": {Label: "奥地利", Timezone: "Europe/Vienna", Lang: "de-AT"},
	"BE": {Label: "比利时", Timezone: "Europe/Brussels", Lang: "nl-BE"},
	"IE": {Label: "爱尔兰", Timezone: "Europe/Dublin", Lang: "en-IE"},
	"SE": {Label: "瑞典", Timezone: "Europe/Stockholm", Lang: "sv-SE"},
	"NO": {Label: "挪威", Timezone: "Europe/Oslo", Lang: "nb-NO"},
	"FI": {Label: "芬兰", Timezone: "Europe/Helsinki", Lang: "fi-FI"},
	"DK": {Label: "丹麦", Timezone: "Europe/Copenhagen", Lang: "da-DK"},
	"CZ": {Label: "捷克", Timezone: "Europe/Prague", Lang: "cs-CZ"},
	"RO": {Label: "罗马尼亚", Timezone: "Europe/Bucharest", Lang: "ro-RO"},
	"UA": {Label: "乌克兰", Timezone: "Europe/Kyiv", Lang: "uk-UA"},
	"GR": {Label: "希腊", Timezone: "Europe/Athens", Lang: "el-GR"},
	"HU": {Label: "匈牙利", Timezone: "Europe/Budapest", Lang: "hu-HU"},
	"SK": {Label: "斯洛伐克", Timezone: "Europe/Bratislava", Lang: "sk-SK"},
	"BG": {Label: "保加利亚", Timezone: "Europe/Sofia", Lang: "bg-BG"},
	"HR": {Label: "克罗地亚", Timezone: "Europe/Zagreb", Lang: "hr-HR"},
	"MX": {Label: "墨西哥", Timezone: "America/Mexico_City", Lang: "es-MX"},
	"AR": {Label: "阿根廷", Timezone: "America/Argentina/Buenos_Aires", Lang: "es-AR"},
	"CL": {Label: "智利", Timezone: "America/Santiago", Lang: "es-CL"},
	"CO": {Label: "哥伦比亚", Timezone: "America/Bogota", Lang: "es-CO"},
	"ZA": {Label: "南非", Timezone: "Africa/Johannesburg", Lang: "en-ZA"},
}

var regionTimezoneDefaults = map[string]string{
	"US|california":         "America/Los_Angeles",
	"US|ca":                 "America/Los_Angeles",
	"US|washington":         "America/Los_Angeles",
	"US|wa":                 "America/Los_Angeles",
	"US|oregon":             "America/Los_Angeles",
	"US|or":                 "America/Los_Angeles",
	"US|nevada":             "America/Los_Angeles",
	"US|nv":                 "America/Los_Angeles",
	"US|arizona":            "America/Phoenix",
	"US|az":                 "America/Phoenix",
	"US|colorado":           "America/Denver",
	"US|co":                 "America/Denver",
	"US|utah":               "America/Denver",
	"US|ut":                 "America/Denver",
	"US|texas":              "America/Chicago",
	"US|tx":                 "America/Chicago",
	"US|illinois":           "America/Chicago",
	"US|il":                 "America/Chicago",
	"US|minnesota":          "America/Chicago",
	"US|mn":                 "America/Chicago",
	"US|new york":           "America/New_York",
	"US|ny":                 "America/New_York",
	"US|virginia":           "America/New_York",
	"US|va":                 "America/New_York",
	"US|new jersey":         "America/New_York",
	"US|nj":                 "America/New_York",
	"US|florida":            "America/New_York",
	"US|fl":                 "America/New_York",
	"US|massachusetts":      "America/New_York",
	"US|ma":                 "America/New_York",
	"US|georgia":            "America/New_York",
	"US|ga":                 "America/New_York",
	"US|alaska":             "America/Anchorage",
	"US|ak":                 "America/Anchorage",
	"US|hawaii":             "Pacific/Honolulu",
	"US|hi":                 "Pacific/Honolulu",
	"CA|british columbia":   "America/Vancouver",
	"CA|bc":                 "America/Vancouver",
	"CA|alberta":            "America/Edmonton",
	"CA|ab":                 "America/Edmonton",
	"CA|manitoba":           "America/Winnipeg",
	"CA|ontario":            "America/Toronto",
	"CA|on":                 "America/Toronto",
	"CA|quebec":             "America/Toronto",
	"CA|qc":                 "America/Toronto",
	"CA|nova scotia":        "America/Halifax",
	"AU|new south wales":    "Australia/Sydney",
	"AU|nsw":                "Australia/Sydney",
	"AU|victoria":           "Australia/Melbourne",
	"AU|vic":                "Australia/Melbourne",
	"AU|queensland":         "Australia/Brisbane",
	"AU|qld":                "Australia/Brisbane",
	"AU|south australia":    "Australia/Adelaide",
	"AU|sa":                 "Australia/Adelaide",
	"AU|western australia":  "Australia/Perth",
	"AU|wa":                 "Australia/Perth",
	"ID|bali":               "Asia/Makassar",
	"ID|papua":              "Asia/Jayapura",
	"RU|sverdlovsk oblast":  "Asia/Yekaterinburg",
	"RU|novosibirsk oblast": "Asia/Novosibirsk",
	"RU|primorsky krai":     "Asia/Vladivostok",
	"BR|amazonas":           "America/Manaus",
	"MX|baja california":    "America/Tijuana",
	"MX|quintana roo":       "America/Cancun",
}

var cityTimezoneDefaults = map[string]string{
	"US|new york":       "America/New_York",
	"US|ashburn":        "America/New_York",
	"US|miami":          "America/New_York",
	"US|atlanta":        "America/New_York",
	"US|boston":         "America/New_York",
	"US|los angeles":    "America/Los_Angeles",
	"US|san jose":       "America/Los_Angeles",
	"US|san francisco":  "America/Los_Angeles",
	"US|seattle":        "America/Los_Angeles",
	"US|las vegas":      "America/Los_Angeles",
	"US|chicago":        "America/Chicago",
	"US|dallas":         "America/Chicago",
	"US|houston":        "America/Chicago",
	"US|denver":         "America/Denver",
	"US|salt lake city": "America/Denver",
	"US|phoenix":        "America/Phoenix",
	"US|honolulu":       "Pacific/Honolulu",
	"US|anchorage":      "America/Anchorage",
	"CA|toronto":        "America/Toronto",
	"CA|montreal":       "America/Toronto",
	"CA|ottawa":         "America/Toronto",
	"CA|vancouver":      "America/Vancouver",
	"CA|calgary":        "America/Edmonton",
	"CA|edmonton":       "America/Edmonton",
	"AU|sydney":         "Australia/Sydney",
	"AU|melbourne":      "Australia/Melbourne",
	"AU|brisbane":       "Australia/Brisbane",
	"AU|adelaide":       "Australia/Adelaide",
	"AU|perth":          "Australia/Perth",
	"RU|moscow":         "Europe/Moscow",
	"RU|yekaterinburg":  "Asia/Yekaterinburg",
	"RU|novosibirsk":    "Asia/Novosibirsk",
	"RU|vladivostok":    "Asia/Vladivostok",
	"BR|sao paulo":      "America/Sao_Paulo",
	"BR|manaus":         "America/Manaus",
	"MX|mexico city":    "America/Mexico_City",
	"MX|tijuana":        "America/Tijuana",
}

var countryExtraTimezones = map[string][]string{
	"US": {
		"America/New_York", "America/Detroit", "America/Chicago", "America/Indiana/Indianapolis",
		"America/Denver", "America/Boise", "America/Phoenix", "America/Los_Angeles",
		"America/Anchorage", "Pacific/Honolulu", "US/Eastern", "US/Central", "US/Mountain", "US/Pacific",
	},
	"CA": {
		"America/Toronto", "America/Vancouver", "America/Edmonton", "America/Winnipeg",
		"America/Halifax", "America/St_Johns", "America/Regina", "Canada/Eastern", "Canada/Pacific",
	},
	"AU": {
		"Australia/Sydney", "Australia/Melbourne", "Australia/Brisbane",
		"Australia/Adelaide", "Australia/Perth", "Australia/Hobart", "Australia/Darwin",
	},
	"RU": {
		"Europe/Moscow", "Europe/Kaliningrad", "Asia/Yekaterinburg", "Asia/Omsk",
		"Asia/Novosibirsk", "Asia/Krasnoyarsk", "Asia/Irkutsk", "Asia/Yakutsk", "Asia/Vladivostok",
	},
	"BR": {"America/Sao_Paulo", "America/Manaus", "America/Fortaleza", "America/Recife", "America/Belem"},
	"MX": {"America/Mexico_City", "America/Monterrey", "America/Tijuana", "America/Cancun"},
	"CN": {"Asia/Shanghai", "Asia/Urumqi", "Asia/Chongqing", "Asia/Harbin", "PRC"},
	"ID": {"Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura"},
	"MY": {"Asia/Kuala_Lumpur", "Asia/Kuching"},
	"UA": {"Europe/Kyiv", "Europe/Kiev"},
	"PT": {"Europe/Lisbon", "Atlantic/Azores", "Atlantic/Madeira"},
	"ES": {"Europe/Madrid", "Atlantic/Canary"},
}

var countryAllowedPrimaryLangs = map[string][]string{
	"US": {"en", "es"},
	"GB": {"en"},
	"CA": {"en", "fr"},
	"AU": {"en"},
	"NZ": {"en"},
	"IE": {"en", "ga"},
	"SG": {"en", "zh", "ms", "ta"},
	"HK": {"zh", "en"},
	"MO": {"zh", "pt", "en"},
	"TW": {"zh"},
	"CN": {"zh"},
	"IN": {"en", "hi"},
	"CH": {"de", "fr", "it", "rm"},
	"BE": {"nl", "fr", "de"},
	"MY": {"ms", "en", "zh"},
	"PH": {"en", "fil", "tl"},
	"AE": {"ar", "en"},
	"ZA": {"en", "af", "zu"},
}

var timezoneCountryIndex map[string]string

func init() {
	timezoneCountryIndex = make(map[string]string, 128)
	for code, opt := range countryLocaleDefaults {
		if opt.Timezone != "" {
			timezoneCountryIndex[strings.ToLower(opt.Timezone)] = code
		}
	}
	for key, tz := range regionTimezoneDefaults {
		if code, _, ok := strings.Cut(key, "|"); ok && tz != "" {
			timezoneCountryIndex[strings.ToLower(tz)] = code
		}
	}
	for key, tz := range cityTimezoneDefaults {
		if code, _, ok := strings.Cut(key, "|"); ok && tz != "" {
			timezoneCountryIndex[strings.ToLower(tz)] = code
		}
	}
	for code, list := range countryExtraTimezones {
		for _, tz := range list {
			if tz != "" {
				timezoneCountryIndex[strings.ToLower(tz)] = code
			}
		}
	}
}

func (a *App) BrowserProxyResolveLocation(proxyId string) ProxyLocationResolveResult {
	proxyId = strings.TrimSpace(proxyId)
	resolvedAt := time.Now().Format(time.RFC3339)
	if proxyId == "" || strings.EqualFold(proxyId, "__direct__") {
		return ProxyLocationResolveResult{ProxyId: proxyId, Ok: false, Auto: false, Source: "manual", Error: "直连或未选择代理，请手动选择定位", ResolvedAt: resolvedAt}
	}

	if cached, ok := a.cachedProxyIPHealthResult(proxyId); ok && isProxyIPHealthFresh(cached, time.Now(), defaultProxyLocationCacheTTL) {
		return buildProxyLocationResolveResult(proxyId, cached, "cache", resolvedAt)
	}

	health := a.BrowserProxyCheckIPHealth(proxyId)
	if !health.Ok {
		return ProxyLocationResolveResult{ProxyId: proxyId, Ok: false, Auto: false, Source: health.Source, Error: health.Error, Health: &health, ResolvedAt: resolvedAt}
	}
	return buildProxyLocationResolveResult(proxyId, health, "ip_health", resolvedAt)
}

func isProxyIPHealthFresh(health ProxyIPHealthResult, now time.Time, ttl time.Duration) bool {
	if !health.Ok || strings.TrimSpace(health.ProxyId) == "" {
		return false
	}
	if ttl <= 0 {
		return true
	}
	updatedAt := strings.TrimSpace(health.UpdatedAt)
	if updatedAt == "" {
		return false
	}
	parsed, err := time.Parse(time.RFC3339, updatedAt)
	if err != nil {
		parsed, err = time.Parse(time.RFC3339Nano, updatedAt)
		if err != nil {
			return false
		}
	}
	age := now.Sub(parsed)
	return age >= 0 && age <= ttl
}

func (a *App) cachedProxyIPHealthResult(proxyId string) (ProxyIPHealthResult, bool) {
	if a == nil || a.browserMgr == nil || a.browserMgr.ProxyDAO == nil {
		return ProxyIPHealthResult{}, false
	}
	proxies, err := a.browserMgr.ProxyDAO.List()
	if err != nil {
		return ProxyIPHealthResult{}, false
	}
	for _, item := range proxies {
		if !strings.EqualFold(strings.TrimSpace(item.ProxyId), proxyId) || strings.TrimSpace(item.LastIPHealthJSON) == "" {
			continue
		}
		var result ProxyIPHealthResult
		if err := json.Unmarshal([]byte(item.LastIPHealthJSON), &result); err == nil && result.ProxyId != "" {
			return result, true
		}
	}
	return ProxyIPHealthResult{}, false
}

func buildProxyLocationResolveResult(proxyId string, health ProxyIPHealthResult, source string, resolvedAt string) ProxyLocationResolveResult {
	countryCode := resolveProxyLocationCountryCode(health)
	option := resolveProxyLocationOptionWithRegion(countryCode, health.Country, health.Region, health.City)
	timezoneSource := resolveProxyLocationTimezoneSourceWithRegion(countryCode, health.Country, health.Region, health.City)
	if timezone := resolveProxyTimezoneFromRawData(health.RawData); timezone != "" {
		option.Timezone = timezone
		timezoneSource = "ip"
	}
	ok := health.Ok && option.Timezone != "" && option.Lang != ""
	result := ProxyLocationResolveResult{
		ProxyId:        proxyId,
		Ok:             ok,
		Auto:           ok,
		Source:         source,
		IP:             health.IP,
		Country:        health.Country,
		Region:         health.Region,
		City:           health.City,
		Timezone:       option.Timezone,
		TimezoneSource: timezoneSource,
		Lang:           option.Lang,
		Health:         &health,
		ResolvedAt:     resolvedAt,
	}
	if !ok {
		result.Error = fmt.Sprintf("无法根据地区自动匹配定位：%s %s", strings.TrimSpace(health.Country), strings.TrimSpace(health.City))
		result.Alternates = defaultProxyLocationOptions()
	}
	return result
}

func resolveProxyLocationOptionWithRegion(countryCode string, country string, region string, city string) ProxyLocationOption {
	countryCode = normalizeCountryCode(countryCode)
	if countryCode == "" {
		countryCode = normalizeCountryCode(country)
	}
	option := countryLocaleDefaults[countryCode]
	if option.Timezone == "" {
		return ProxyLocationOption{}
	}
	cityKey := countryCode + "|" + strings.ToLower(strings.TrimSpace(city))
	if timezone := cityTimezoneDefaults[cityKey]; timezone != "" {
		option.Timezone = timezone
		return option
	}
	regionKey := countryCode + "|" + strings.ToLower(strings.TrimSpace(region))
	if timezone := regionTimezoneDefaults[regionKey]; timezone != "" {
		option.Timezone = timezone
	}
	return option
}

func resolveProxyLocationTimezoneSourceWithRegion(countryCode string, country string, region string, city string) string {
	countryCode = normalizeCountryCode(countryCode)
	if countryCode == "" {
		countryCode = normalizeCountryCode(country)
	}
	if countryCode == "" {
		return ""
	}
	if cityTimezoneDefaults[countryCode+"|"+strings.ToLower(strings.TrimSpace(city))] != "" {
		return "city"
	}
	if regionTimezoneDefaults[countryCode+"|"+strings.ToLower(strings.TrimSpace(region))] != "" {
		return "region"
	}
	if countryLocaleDefaults[countryCode].Timezone != "" {
		return "country"
	}
	return ""
}

func resolveProxyTimezoneFromRawData(data map[string]interface{}) string {
	if data == nil {
		return ""
	}
	for _, key := range []string{"timezone", "timeZone", "time_zone", "timezoneId", "timezone_id", "tz"} {
		if timezone := validProxyTimezone(mapString(data, key)); timezone != "" {
			return timezone
		}
	}
	for _, key := range []string{"location", "geo", "geolocation"} {
		nested, ok := data[key].(map[string]interface{})
		if !ok {
			continue
		}
		if timezone := resolveProxyTimezoneFromRawData(nested); timezone != "" {
			return timezone
		}
	}
	return ""
}

func validProxyTimezone(value string) string {
	value = strings.TrimSpace(value)
	if value == "" || strings.EqualFold(value, "local") {
		return ""
	}
	if _, err := time.LoadLocation(value); err != nil {
		return ""
	}
	return value
}

func resolveProxyLocationCountryCode(health ProxyIPHealthResult) string {
	if health.RawData != nil {
		for _, key := range []string{"countryCode", "country_code", "countryISO", "country_iso_code", "cc"} {
			if code := normalizeCountryCode(mapString(health.RawData, key)); code != "" {
				return code
			}
		}
	}
	return normalizeCountryCode(health.Country)
}

func inferCountryCodeFromTimezone(tz string) string {
	tz = strings.ToLower(strings.TrimSpace(tz))
	if tz == "" || tz == "system" || tz == "local" {
		return ""
	}
	return timezoneCountryIndex[tz]
}

func isTimezoneCompatibleWithCountry(countryCode string, tz string) bool {
	countryCode = normalizeCountryCode(countryCode)
	tz = strings.TrimSpace(tz)
	if countryCode == "" || tz == "" {
		return true
	}
	if strings.EqualFold(tz, "system") || strings.EqualFold(tz, "local") {
		return false
	}
	if def, ok := countryLocaleDefaults[countryCode]; ok && strings.EqualFold(def.Timezone, tz) {
		return true
	}
	for _, extra := range countryExtraTimezones[countryCode] {
		if strings.EqualFold(extra, tz) {
			return true
		}
	}
	prefix := countryCode + "|"
	for key, mapped := range cityTimezoneDefaults {
		if strings.HasPrefix(key, prefix) && strings.EqualFold(mapped, tz) {
			return true
		}
	}
	for key, mapped := range regionTimezoneDefaults {
		if strings.HasPrefix(key, prefix) && strings.EqualFold(mapped, tz) {
			return true
		}
	}
	if inferred := inferCountryCodeFromTimezone(tz); inferred != "" {
		return inferred == countryCode
	}
	// Unknown country or exotic regional IANA zone not yet indexed: avoid false positive if we don't have mapping.
	return true
}

func isLangCompatibleWithCountry(countryCode string, lang string) bool {
	countryCode = normalizeCountryCode(countryCode)
	lang = strings.TrimSpace(lang)
	if countryCode == "" || lang == "" {
		return true
	}
	parts := strings.FieldsFunc(lang, func(r rune) bool { return r == '-' || r == '_' })
	if len(parts) == 0 {
		return true
	}
	primary := strings.ToLower(strings.TrimSpace(parts[0]))
	var regionSubtag string
	for i := len(parts) - 1; i >= 1; i-- {
		tok := strings.TrimSpace(parts[i])
		if len(tok) == 2 && isASCIIAlpha(tok) {
			regionSubtag = strings.ToUpper(tok)
			break
		}
	}

	def, knownCountry := countryLocaleDefaults[countryCode]
	if !knownCountry {
		return true
	}

	allowed := make([]string, 0, 4)
	if list, ok := countryAllowedPrimaryLangs[countryCode]; ok {
		allowed = append(allowed, list...)
	}
	if def.Lang != "" {
		defPrimary := strings.ToLower(strings.FieldsFunc(def.Lang, func(r rune) bool { return r == '-' || r == '_' })[0])
		allowed = append(allowed, defPrimary)
	}

	primaryMatched := false
	for _, candidate := range allowed {
		if candidate == primary {
			primaryMatched = true
			break
		}
	}
	if !primaryMatched {
		return false
	}

	if regionSubtag != "" && regionSubtag != countryCode {
		return false
	}
	return true
}

func normalizeCountryCode(country string) string {
	value := strings.TrimSpace(country)
	upper := strings.ToUpper(value)
	switch strings.ToLower(value) {
	case "china", "中国", "mainland china":
		return "CN"
	case "hong kong", "hong kong sar china", "香港":
		return "HK"
	case "macao", "macau", "澳门":
		return "MO"
	case "taiwan", "台湾":
		return "TW"
	case "united states", "united states of america", "usa", "us", "美国":
		return "US"
	case "united kingdom", "uk", "great britain", "英国":
		return "GB"
	case "japan", "日本":
		return "JP"
	case "south korea", "korea", "republic of korea", "韩国":
		return "KR"
	case "singapore", "新加坡":
		return "SG"
	case "germany", "德国":
		return "DE"
	case "france", "法国":
		return "FR"
	case "netherlands", "荷兰":
		return "NL"
	case "canada", "加拿大":
		return "CA"
	case "australia", "澳大利亚":
		return "AU"
	case "new zealand", "新西兰":
		return "NZ"
	case "russia", "russian federation", "俄罗斯":
		return "RU"
	case "brazil", "巴西":
		return "BR"
	case "india", "印度":
		return "IN"
	case "malaysia", "马来西亚":
		return "MY"
	case "thailand", "泰国":
		return "TH"
	case "vietnam", "viet nam", "越南":
		return "VN"
	case "indonesia", "印度尼西亚":
		return "ID"
	case "philippines", "菲律宾":
		return "PH"
	case "turkey", "türkiye", "土耳其":
		return "TR"
	case "united arab emirates", "uae", "阿联酋":
		return "AE"
	case "saudi arabia", "沙特阿拉伯":
		return "SA"
	case "israel", "以色列":
		return "IL"
	case "poland", "波兰":
		return "PL"
	case "italy", "意大利":
		return "IT"
	case "spain", "西班牙":
		return "ES"
	case "portugal", "葡萄牙":
		return "PT"
	case "switzerland", "瑞士":
		return "CH"
	case "austria", "奥地利":
		return "AT"
	case "belgium", "比利时":
		return "BE"
	case "ireland", "爱尔兰":
		return "IE"
	case "sweden", "瑞典":
		return "SE"
	case "norway", "挪威":
		return "NO"
	case "finland", "芬兰":
		return "FI"
	case "denmark", "丹麦":
		return "DK"
	case "czechia", "czech republic", "捷克":
		return "CZ"
	case "romania", "罗马尼亚":
		return "RO"
	case "ukraine", "乌克兰":
		return "UA"
	case "greece", "希腊":
		return "GR"
	case "hungary", "匈牙利":
		return "HU"
	case "slovakia", "斯洛伐克":
		return "SK"
	case "bulgaria", "保加利亚":
		return "BG"
	case "croatia", "克罗地亚":
		return "HR"
	case "mexico", "墨西哥":
		return "MX"
	case "argentina", "阿根廷":
		return "AR"
	case "chile", "智利":
		return "CL"
	case "colombia", "哥伦比亚":
		return "CO"
	case "south africa", "南非":
		return "ZA"
	default:
		if len(upper) == 2 && isASCIIAlpha(upper) {
			return upper
		}
		return ""
	}
}

func defaultProxyLocationOptions() []ProxyLocationOption {
	return []ProxyLocationOption{
		countryLocaleDefaults["US"],
		countryLocaleDefaults["GB"],
		countryLocaleDefaults["DE"],
		countryLocaleDefaults["JP"],
		countryLocaleDefaults["KR"],
		countryLocaleDefaults["SG"],
		countryLocaleDefaults["HK"],
		countryLocaleDefaults["TW"],
		countryLocaleDefaults["IN"],
		countryLocaleDefaults["CA"],
		countryLocaleDefaults["AU"],
		countryLocaleDefaults["NL"],
		countryLocaleDefaults["FR"],
		countryLocaleDefaults["RU"],
		countryLocaleDefaults["CN"],
	}
}
