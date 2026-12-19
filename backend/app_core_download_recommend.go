package backend

import (
	"ant-chrome/backend/internal/browser"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"time"
)

const (
	fingerprintChromiumReleasesPageURL = "https://github.com/adryfish/fingerprint-chromium/releases"
	aliasmodeChromiumReleasesPageURL   = "https://github.com/aliasmode/aliasmode-chromium/releases"

	fingerprintChromiumLatestReleaseAPIURL = "https://api.github.com/repos/adryfish/fingerprint-chromium/releases/latest"
	aliasmodeChromiumReleasesAPIURL        = "https://api.github.com/repos/aliasmode/aliasmode-chromium/releases?per_page=10"

	coreRecommendTimeout = 15 * time.Second
)

var (
	coreRecommendArchiveSuffixes = []string{".zip", ".tar.xz", ".txz", ".tar.gz", ".tgz", ".tar.bz2", ".tbz2", ".tar"}
	coreRecommendDigitsRegexp    = regexp.MustCompile(`\d+`)
)

// BrowserCoreDownloadTarget 描述当前运行平台与架构。
type BrowserCoreDownloadTarget struct {
	Platform string `json:"platform"`
	Arch     string `json:"arch"`
	Label    string `json:"label"`
}

// BrowserCoreDownloadRecommendation 描述按当前环境匹配到的推荐内核下载资产。
type BrowserCoreDownloadRecommendation struct {
	Source          string                    `json:"source"`
	Target          BrowserCoreDownloadTarget `json:"target"`
	ReleaseTag      string                    `json:"releaseTag"`
	AssetName       string                    `json:"assetName"`
	DownloadURL     string                    `json:"downloadUrl"`
	ReleasesURL     string                    `json:"releasesUrl"`
	NamePlaceholder string                    `json:"namePlaceholder"`
	IsPrerelease    bool                      `json:"isPrerelease"`
}

type coreRecommendReleaseAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
}

type coreRecommendReleaseItem struct {
	TagName    string                      `json:"tag_name"`
	HTMLURL    string                      `json:"html_url"`
	Draft      bool                        `json:"draft"`
	Prerelease bool                        `json:"prerelease"`
	Assets     []coreRecommendReleaseAsset `json:"assets"`
}

// BrowserCoreRecommendDownload 通过后端代理客户端查询 GitHub Releases 并推荐当前环境最匹配的内核包。
func (a *App) BrowserCoreRecommendDownload(source string, proxyConfig string, proxyId string) (*BrowserCoreDownloadRecommendation, error) {
	normalizedSource := normalizeCoreDownloadSource(source)
	endpoint := fingerprintChromiumLatestReleaseAPIURL
	if normalizedSource == browser.CoreEngineAliasmodeChromium {
		endpoint = aliasmodeChromiumReleasesAPIURL
	}

	client, err := a.buildCoreRecommendHTTPClient(coreRecommendTimeout, proxyConfig, proxyId)
	if err != nil {
		return nil, fmt.Errorf("下载代理配置无效: %w", err)
	}

	return recommendBrowserCoreDownloadFromURL(
		context.Background(),
		normalizedSource,
		endpoint,
		runtime.GOOS,
		runtime.GOARCH,
		client,
	)
}

func (a *App) buildCoreRecommendHTTPClient(timeout time.Duration, proxyConfig string, proxyId string) (*http.Client, error) {
	rawProxyConfig := strings.TrimSpace(proxyConfig)
	rawProxyID := strings.TrimSpace(proxyId)

	if strings.EqualFold(rawProxyConfig, "__system__") {
		transport := &http.Transport{
			Proxy: http.ProxyFromEnvironment,
		}
		if sysProxy, err := browser.ReadSystemProxy(); err == nil && strings.TrimSpace(sysProxy) != "" {
			if parsed, parseErr := url.Parse(sysProxy); parseErr == nil {
				transport.Proxy = http.ProxyURL(parsed)
			}
		}
		return &http.Client{
			Timeout:   timeout,
			Transport: transport,
		}, nil
	}
	if rawProxyConfig == "" && rawProxyID == "" {
		return &http.Client{Timeout: timeout}, nil
	}
	return a.buildHTTPClient(timeout, rawProxyConfig, rawProxyID)
}

func normalizeCoreDownloadSource(source string) string {
	if strings.EqualFold(strings.TrimSpace(source), browser.CoreEngineAliasmodeChromium) {
		return browser.CoreEngineAliasmodeChromium
	}
	return browser.CoreEngineFingerprintChromium
}

func resolveCoreDownloadTarget(goos string, goarch string) BrowserCoreDownloadTarget {
	platform := normalizeCoreRecommendPlatform(goos)
	arch := normalizeCoreRecommendArch(goarch)
	platformLabel := "未知系统"
	switch platform {
	case "windows":
		platformLabel = "Windows"
	case "linux":
		platformLabel = "Linux"
	case "darwin":
		platformLabel = "macOS"
	}
	archLabel := arch
	if archLabel == "" {
		archLabel = "未知架构"
	}
	return BrowserCoreDownloadTarget{
		Platform: platform,
		Arch:     arch,
		Label:    fmt.Sprintf("%s / %s", platformLabel, archLabel),
	}
}

func normalizeCoreRecommendPlatform(raw string) string {
	text := strings.ToLower(strings.TrimSpace(raw))
	switch {
	case strings.Contains(text, "win"):
		return "windows"
	case strings.Contains(text, "linux"):
		return "linux"
	case strings.Contains(text, "darwin") || strings.Contains(text, "mac"):
		return "darwin"
	default:
		return ""
	}
}

func normalizeCoreRecommendArch(raw string) string {
	text := strings.ToLower(strings.TrimSpace(raw))
	switch {
	case containsAnySubstring(text, "arm64", "aarch64"):
		return "arm64"
	case containsAnySubstring(text, "amd64", "x64", "x86_64", "win64", "wow64"):
		return "amd64"
	default:
		return ""
	}
}

func containsAnySubstring(text string, keywords ...string) bool {
	for _, keyword := range keywords {
		if strings.Contains(text, keyword) {
			return true
		}
	}
	return false
}

func hasSupportedCoreArchiveSuffix(name string) bool {
	lowerName := strings.ToLower(strings.TrimSpace(name))
	for _, suffix := range coreRecommendArchiveSuffixes {
		if strings.HasSuffix(lowerName, suffix) {
			return true
		}
	}
	return false
}

func matchesCoreRecommendArch(name string, arch string) bool {
	switch arch {
	case "amd64":
		return containsAnySubstring(name, "amd64", "x64", "x86_64")
	case "arm64":
		return containsAnySubstring(name, "arm64", "aarch64")
	default:
		return false
	}
}

func scoreCoreRecommendAsset(asset coreRecommendReleaseAsset, target BrowserCoreDownloadTarget) int {
	name := strings.ToLower(strings.TrimSpace(asset.Name))
	if name == "" || strings.TrimSpace(asset.BrowserDownloadURL) == "" || !hasSupportedCoreArchiveSuffix(name) {
		return -1
	}
	if target.Platform == "" || target.Arch == "" {
		return -1
	}

	score := 0
	switch target.Platform {
	case "windows":
		if !strings.Contains(name, "windows") || !matchesCoreRecommendArch(name, target.Arch) {
			return -1
		}
		score += 100
		if strings.HasSuffix(name, ".zip") {
			score += 20
		}
	case "linux":
		if !strings.Contains(name, "linux") || !matchesCoreRecommendArch(name, target.Arch) {
			return -1
		}
		score += 100
		if strings.HasSuffix(name, ".tar.xz") {
			score += 20
		}
	case "darwin":
		if !containsAnySubstring(name, "macos", "darwin") {
			return -1
		}
		if containsAnySubstring(name, "amd64", "x64", "x86_64", "arm64", "aarch64") && !matchesCoreRecommendArch(name, target.Arch) {
			return -1
		}
		score += 100
	default:
		return -1
	}
	return score
}

func pickCoreRecommendAsset(assets []coreRecommendReleaseAsset, target BrowserCoreDownloadTarget) (coreRecommendReleaseAsset, bool) {
	type scoredAsset struct {
		asset coreRecommendReleaseAsset
		score int
	}
	candidates := make([]scoredAsset, 0, len(assets))
	for _, asset := range assets {
		if score := scoreCoreRecommendAsset(asset, target); score >= 0 {
			candidates = append(candidates, scoredAsset{asset: asset, score: score})
		}
	}
	if len(candidates) == 0 {
		return coreRecommendReleaseAsset{}, false
	}
	sort.Slice(candidates, func(i, j int) bool {
		if candidates[i].score != candidates[j].score {
			return candidates[i].score > candidates[j].score
		}
		return candidates[i].asset.Name < candidates[j].asset.Name
	})
	return candidates[0].asset, true
}

func buildCoreRecommendPlaceholder(source string, releaseTag string) string {
	major := coreRecommendDigitsRegexp.FindString(releaseTag)
	if source == browser.CoreEngineAliasmodeChromium {
		if major != "" {
			return fmt.Sprintf("例如: aliasmode-chromium-%s", major)
		}
		return "例如: aliasmode-chromium"
	}
	if major != "" {
		return fmt.Sprintf("例如: chrome-%s", major)
	}
	return "例如: chrome-latest"
}

func recommendBrowserCoreDownloadFromURL(
	ctx context.Context,
	source string,
	endpointURL string,
	goos string,
	goarch string,
	client *http.Client,
) (*BrowserCoreDownloadRecommendation, error) {
	normalizedSource := normalizeCoreDownloadSource(source)
	target := resolveCoreDownloadTarget(goos, goarch)
	if client == nil {
		client = &http.Client{Timeout: coreRecommendTimeout}
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpointURL, nil)
	if err != nil {
		return nil, fmt.Errorf("创建 GitHub Releases 请求失败: %w", err)
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "Ant-Browser")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("GitHub Releases 请求失败: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return nil, fmt.Errorf("GitHub Releases 请求失败: HTTP %d", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, fmt.Errorf("读取 GitHub Releases 响应失败: %w", err)
	}

	if normalizedSource == browser.CoreEngineAliasmodeChromium {
		var releases []coreRecommendReleaseItem
		if err := json.Unmarshal(body, &releases); err != nil {
			return nil, fmt.Errorf("解析 GitHub Releases 响应失败: %w", err)
		}
		for _, release := range releases {
			if release.Draft {
				continue
			}
			asset, ok := pickCoreRecommendAsset(release.Assets, target)
			if !ok {
				continue
			}
			releaseTag := strings.TrimSpace(release.TagName)
			releasesURL := strings.TrimSpace(release.HTMLURL)
			if releasesURL == "" {
				releasesURL = aliasmodeChromiumReleasesPageURL
			}
			return &BrowserCoreDownloadRecommendation{
				Source:          normalizedSource,
				Target:          target,
				ReleaseTag:      releaseTag,
				AssetName:       strings.TrimSpace(asset.Name),
				DownloadURL:     strings.TrimSpace(asset.BrowserDownloadURL),
				ReleasesURL:     releasesURL,
				NamePlaceholder: buildCoreRecommendPlaceholder(normalizedSource, releaseTag),
				IsPrerelease:    release.Prerelease,
			}, nil
		}
		return nil, nil
	}

	var release coreRecommendReleaseItem
	if err := json.Unmarshal(body, &release); err != nil {
		return nil, fmt.Errorf("解析 GitHub Releases 响应失败: %w", err)
	}
	if release.Draft {
		return nil, nil
	}
	asset, ok := pickCoreRecommendAsset(release.Assets, target)
	if !ok {
		return nil, nil
	}
	releaseTag := strings.TrimSpace(release.TagName)
	releasesURL := strings.TrimSpace(release.HTMLURL)
	if releasesURL == "" {
		releasesURL = fingerprintChromiumReleasesPageURL
	}
	return &BrowserCoreDownloadRecommendation{
		Source:          normalizedSource,
		Target:          target,
		ReleaseTag:      releaseTag,
		AssetName:       strings.TrimSpace(asset.Name),
		DownloadURL:     strings.TrimSpace(asset.BrowserDownloadURL),
		ReleasesURL:     releasesURL,
		NamePlaceholder: buildCoreRecommendPlaceholder(normalizedSource, releaseTag),
		IsPrerelease:    release.Prerelease,
	}, nil
}
