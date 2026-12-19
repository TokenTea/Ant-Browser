package proxy

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"ant-chrome/backend/internal/config"

	xproxy "golang.org/x/net/proxy"
)

// BuildProxyHTTPClient builds a standard HTTP client through direct, native proxy, or single-process Mihomo listener.
func BuildProxyHTTPClient(
	src string,
	proxyId string,
	proxies []config.BrowserProxy,
	mihomoMgr *MihomoManager,
	timeout time.Duration,
) (*http.Client, error) {
	return buildProxyHTTPClientContext(context.Background(), src, proxyId, proxies, mihomoMgr, timeout)
}

func buildProbeHTTPClientContext(
	ctx context.Context,
	src string,
	proxyId string,
	proxies []config.BrowserProxy,
	mihomoMgr *MihomoManager,
	timeout time.Duration,
) (*http.Client, func(), error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	src = strings.TrimSpace(resolveProxyConfig(src, proxies, proxyId))
	closeOnly := func(client *http.Client) func() {
		return func() { client.CloseIdleConnections() }
	}
	l := strings.ToLower(src)
	if l == "" || l == "direct://" {
		client := &http.Client{Timeout: timeout}
		return client, closeOnly(client), nil
	}
	if !RequiresBridge(src, proxies, proxyId) {
		client, err := buildNativeStandardHTTPClient(src, timeout)
		if err != nil {
			return nil, nil, err
		}
		return client, closeOnly(client), nil
	}
	if mihomoMgr == nil {
		return nil, nil, fmt.Errorf("Mihomo 管理器未初始化")
	}
	proxyAddr, key, err := mihomoMgr.ensureBridgeContext(ctx, src, proxies, proxyId, true)
	if err != nil {
		return nil, nil, fmt.Errorf("Mihomo 桥接启动失败: %w", err)
	}
	client, err := buildHTTPProxyClient(proxyAddr, timeout)
	if err != nil {
		mihomoMgr.ReleaseBridge(key)
		mihomoMgr.ReclaimBridgeIfIdle(key)
		return nil, nil, err
	}
	return client, func() {
		client.CloseIdleConnections()
		mihomoMgr.ReleaseBridge(key)
		mihomoMgr.ReclaimBridgeIfIdle(key)
	}, nil
}

func buildProxyHTTPClientContext(
	ctx context.Context,
	src string,
	proxyId string,
	proxies []config.BrowserProxy,
	mihomoMgr *MihomoManager,
	timeout time.Duration,
) (*http.Client, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	src = strings.TrimSpace(resolveProxyConfig(src, proxies, proxyId))
	l := strings.ToLower(src)
	if l == "" || l == "direct://" {
		return &http.Client{Timeout: timeout}, nil
	}
	if !RequiresBridge(src, proxies, proxyId) {
		return buildNativeStandardHTTPClient(src, timeout)
	}
	if mihomoMgr == nil {
		return nil, fmt.Errorf("Mihomo 管理器未初始化")
	}
	proxyAddr, err := mihomoMgr.EnsureBridgeContext(ctx, src, proxies, proxyId)
	if err != nil {
		return nil, fmt.Errorf("Mihomo 桥接启动失败: %w", err)
	}
	return buildHTTPProxyClient(proxyAddr, timeout)
}

func cloneDefaultTransport() *http.Transport {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.IdleConnTimeout = 30 * time.Second
	tr.TLSHandshakeTimeout = 10 * time.Second
	tr.MaxIdleConnsPerHost = 16
	return tr
}

func buildNativeStandardHTTPClient(src string, timeout time.Duration) (*http.Client, error) {
	l := strings.ToLower(strings.TrimSpace(src))
	if strings.HasPrefix(l, "socks5://") || strings.HasPrefix(l, "socks5h://") {
		normalized := src
		if strings.HasPrefix(l, "socks5h://") {
			normalized = "socks5://" + src[len("socks5h://"):]
		}
		u, err := url.Parse(normalized)
		if err != nil {
			return nil, fmt.Errorf("SOCKS5 地址解析失败: %w", err)
		}
		var auth *xproxy.Auth
		if u.User != nil {
			pass, _ := u.User.Password()
			auth = &xproxy.Auth{User: u.User.Username(), Password: pass}
		}
		dialer, err := xproxy.SOCKS5("tcp", u.Host, auth, xproxy.Direct)
		if err != nil {
			return nil, fmt.Errorf("SOCKS5 dialer 创建失败: %w", err)
		}
		contextDialer, ok := dialer.(xproxy.ContextDialer)
		if !ok {
			return nil, fmt.Errorf("SOCKS5 dialer 不支持 ContextDialer")
		}
		tr := cloneDefaultTransport()
		tr.Proxy = nil
		tr.DialContext = contextDialer.DialContext
		return &http.Client{Transport: tr, Timeout: timeout}, nil
	}
	if strings.HasPrefix(l, "http://") || strings.HasPrefix(l, "https://") {
		proxyURL, err := url.Parse(src)
		if err != nil {
			return nil, fmt.Errorf("代理地址解析失败: %w", err)
		}
		tr := cloneDefaultTransport()
		tr.Proxy = http.ProxyURL(proxyURL)
		return &http.Client{Transport: tr, Timeout: timeout}, nil
	}
	return &http.Client{Timeout: timeout}, nil
}

func buildHTTPProxyClient(proxyAddr string, timeout time.Duration) (*http.Client, error) {
	proxyURL, err := url.Parse(proxyAddr)
	if err != nil {
		return nil, fmt.Errorf("HTTP 代理地址解析失败: %w", err)
	}
	tr := cloneDefaultTransport()
	tr.Proxy = http.ProxyURL(proxyURL)
	return &http.Client{Transport: tr, Timeout: timeout}, nil
}
