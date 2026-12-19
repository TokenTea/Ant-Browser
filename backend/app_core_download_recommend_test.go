package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/proxy"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func TestRecommendBrowserCoreDownloadFromURL_FingerprintAndAliasmode(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/fp/latest":
			_ = json.NewEncoder(w).Encode(coreRecommendReleaseItem{
				TagName: "v148.0.7778.215",
				HTMLURL: "https://github.com/adryfish/fingerprint-chromium/releases/tag/v148",
				Assets: []coreRecommendReleaseAsset{
					{Name: "ungoogled-chromium-148-linux-x64.tar.xz", BrowserDownloadURL: "https://example.com/linux.tar.xz"},
					{Name: "ungoogled-chromium-148-windows-x64.tar.gz", BrowserDownloadURL: "https://example.com/win.tar.gz"},
					{Name: "ungoogled-chromium-148-windows-x64.zip", BrowserDownloadURL: "https://example.com/win.zip"},
				},
			})
		case "/aliasmode/releases":
			_ = json.NewEncoder(w).Encode([]coreRecommendReleaseItem{
				{
					TagName: "160-draft",
					Draft:   true,
					Assets: []coreRecommendReleaseAsset{
						{Name: "aliasmode-chromium-windows-amd64.zip", BrowserDownloadURL: "https://example.com/draft.zip"},
					},
				},
				{
					TagName:    "160-aliasmode.1",
					Prerelease: true,
					HTMLURL:    "https://github.com/aliasmode/aliasmode-chromium/releases/tag/160",
					Assets: []coreRecommendReleaseAsset{
						{Name: "aliasmode-chromium-160-windows-amd64.zip", BrowserDownloadURL: "https://example.com/aliasmode-win.zip"},
					},
				},
			})
		default:
			w.WriteHeader(http.StatusInternalServerError)
		}
	}))
	defer server.Close()

	fpRec, err := recommendBrowserCoreDownloadFromURL(
		context.Background(),
		browser.CoreEngineFingerprintChromium,
		server.URL+"/fp/latest",
		"windows",
		"amd64",
		server.Client(),
	)
	if err != nil {
		t.Fatalf("fp recommend failed: %v", err)
	}
	if fpRec == nil || fpRec.AssetName != "ungoogled-chromium-148-windows-x64.zip" || fpRec.NamePlaceholder != "例如: chrome-148" {
		t.Fatalf("unexpected fp recommendation: %+v", fpRec)
	}

	aliasRec, err := recommendBrowserCoreDownloadFromURL(
		context.Background(),
		browser.CoreEngineAliasmodeChromium,
		server.URL+"/aliasmode/releases",
		"windows",
		"amd64",
		server.Client(),
	)
	if err != nil {
		t.Fatalf("aliasmode recommend failed: %v", err)
	}
	if aliasRec == nil || !aliasRec.IsPrerelease || aliasRec.AssetName != "aliasmode-chromium-160-windows-amd64.zip" || aliasRec.NamePlaceholder != "例如: aliasmode-chromium-160" {
		t.Fatalf("unexpected aliasmode recommendation: %+v", aliasRec)
	}

	if _, err := recommendBrowserCoreDownloadFromURL(
		context.Background(),
		browser.CoreEngineFingerprintChromium,
		server.URL+"/missing",
		"windows",
		"amd64",
		server.Client(),
	); err == nil {
		t.Fatalf("expected HTTP 500 error")
	}
}

func TestBuildCoreRecommendHTTPClient_ProxyRouting(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()

	directClient, err := app.buildCoreRecommendHTTPClient(coreRecommendTimeout, "__direct__", "")
	if err != nil || directClient == nil {
		t.Fatalf("direct buildCoreRecommendHTTPClient failed: client=%v err=%v", directClient, err)
	}
	systemClient, err := app.buildCoreRecommendHTTPClient(coreRecommendTimeout, "__system__", "")
	if err != nil || systemClient == nil {
		t.Fatalf("system buildCoreRecommendHTTPClient failed: client=%v err=%v", systemClient, err)
	}
	if _, err := app.buildCoreRecommendHTTPClient(coreRecommendTimeout, "http://127.0.0.1:7890", ""); err == nil {
		t.Fatalf("expected error when custom proxy requested without mihomoMgr")
	}

	mihomoBin := filepath.Join("..", "bin", "mihomo.exe")
	if _, statErr := os.Stat(mihomoBin); statErr != nil {
		t.Skip("bin/mihomo.exe not present for end-to-end proxy routing check")
	}

	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(coreRecommendReleaseItem{
			TagName: "v148",
			Assets: []coreRecommendReleaseAsset{
				{Name: "fp-windows-x64.zip", BrowserDownloadURL: "https://example.com/fp.zip"},
			},
		})
	}))
	defer target.Close()

	var proxyHits atomic.Int32
	upstreamProxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		proxyHits.Add(1)
		if r.Method == http.MethodConnect {
			destConn, dialErr := net.DialTimeout("tcp", r.Host, 3*time.Second)
			if dialErr != nil {
				http.Error(w, dialErr.Error(), http.StatusBadGateway)
				return
			}
			w.WriteHeader(http.StatusOK)
			hijacker, ok := w.(http.Hijacker)
			if !ok {
				_ = destConn.Close()
				return
			}
			clientConn, _, hijackErr := hijacker.Hijack()
			if hijackErr != nil {
				_ = destConn.Close()
				return
			}
			go func() {
				defer destConn.Close()
				defer clientConn.Close()
				_, _ = io.Copy(destConn, clientConn)
			}()
			go func() {
				defer destConn.Close()
				defer clientConn.Close()
				_, _ = io.Copy(clientConn, destConn)
			}()
			return
		}
		resp, reqErr := http.Get(r.URL.String())
		if reqErr != nil {
			http.Error(w, reqErr.Error(), http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		w.WriteHeader(resp.StatusCode)
		_, _ = io.Copy(w, resp.Body)
	}))
	defer upstreamProxy.Close()

	app.config.Browser.MihomoBinaryPath = mihomoBin
	app.mihomoMgr = proxy.NewMihomoManager(app.config, app.appRoot)
	t.Cleanup(app.mihomoMgr.StopAll)

	client, err := app.buildCoreRecommendHTTPClient(coreRecommendTimeout, upstreamProxy.URL, "")
	if err != nil {
		t.Fatalf("buildCoreRecommendHTTPClient with mihomo failed: %v", err)
	}
	rec, err := recommendBrowserCoreDownloadFromURL(
		context.Background(),
		browser.CoreEngineFingerprintChromium,
		target.URL+"/releases/latest",
		"windows",
		"amd64",
		client,
	)
	if err != nil {
		t.Fatalf("proxied recommend failed: %v", err)
	}
	if proxyHits.Load() < 1 || rec == nil || rec.AssetName != "fp-windows-x64.zip" {
		t.Fatalf("expected request through mihomo -> upstream proxy, hits=%d rec=%+v", proxyHits.Load(), rec)
	}
}
