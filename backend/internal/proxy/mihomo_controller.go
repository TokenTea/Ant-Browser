package proxy

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type mihomoControllerClient struct {
	base   string
	secret string
	http   *http.Client
}

func newMihomoControllerClient(addr, secret string) *mihomoControllerClient {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.MaxIdleConns = 64
	transport.MaxIdleConnsPerHost = 32
	transport.IdleConnTimeout = 60 * time.Second
	return &mihomoControllerClient{
		base:   "http://" + strings.TrimSpace(addr),
		secret: secret,
		http:   &http.Client{Transport: transport},
	}
}

func (c *mihomoControllerClient) Version(ctx context.Context) (string, error) {
	body, err := c.do(ctx, http.MethodGet, "/version", nil, 3*time.Second)
	if err != nil {
		return "", err
	}
	var resp struct {
		Version string `json:"version"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return "", err
	}
	return resp.Version, nil
}

func (c *mihomoControllerClient) ReloadConfig(ctx context.Context, configPath string) error {
	payload, err := json.Marshal(map[string]string{
		"path":    configPath,
		"payload": "",
	})
	if err != nil {
		return err
	}
	_, err = c.do(ctx, http.MethodPut, "/configs?force=true", payload, 10*time.Second)
	return err
}

func (c *mihomoControllerClient) Proxies(ctx context.Context) (map[string]json.RawMessage, error) {
	body, err := c.do(ctx, http.MethodGet, "/proxies", nil, 5*time.Second)
	if err != nil {
		return nil, err
	}
	var resp struct {
		Proxies map[string]json.RawMessage `json:"proxies"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, err
	}
	if resp.Proxies == nil {
		return map[string]json.RawMessage{}, nil
	}
	return resp.Proxies, nil
}

func (c *mihomoControllerClient) Delay(ctx context.Context, proxyName, testURL string, timeout time.Duration) (int64, error) {
	if timeout <= 0 {
		timeout = 3 * time.Second
	}
	path := fmt.Sprintf(
		"/proxies/%s/delay?timeout=%d&url=%s",
		url.PathEscape(proxyName),
		int(timeout.Milliseconds()),
		url.QueryEscape(testURL),
	)
	reqTimeout := timeout + 2*time.Second
	status, body, err := c.doRaw(ctx, http.MethodGet, path, nil, reqTimeout)
	if err != nil {
		return 0, err
	}
	var payload struct {
		Delay   int64  `json:"delay"`
		Error   string `json:"error"`
		Message string `json:"message"`
	}
	_ = json.Unmarshal(body, &payload)
	errMsg := strings.TrimSpace(payload.Message)
	if errMsg == "" {
		errMsg = strings.TrimSpace(payload.Error)
	}
	if status < http.StatusOK || status >= http.StatusMultipleChoices {
		if errMsg != "" {
			return 0, fmt.Errorf("%s", errMsg)
		}
		return 0, fmt.Errorf("mihomo 延迟测试失败: HTTP %d", status)
	}
	if payload.Delay <= 0 {
		if errMsg != "" {
			return 0, fmt.Errorf("%s", errMsg)
		}
		return 0, fmt.Errorf("mihomo 延迟测试无响应")
	}
	return payload.Delay, nil
}

func (c *mihomoControllerClient) do(ctx context.Context, method, path string, body []byte, timeout time.Duration) ([]byte, error) {
	status, respBody, err := c.doRaw(ctx, method, path, body, timeout)
	if err != nil {
		return nil, err
	}
	if status < http.StatusOK || status >= http.StatusMultipleChoices {
		return nil, fmt.Errorf("%s %s: status %d: %s", method, path, status, strings.TrimSpace(string(respBody)))
	}
	return respBody, nil
}

func (c *mihomoControllerClient) doRaw(ctx context.Context, method, path string, body []byte, timeout time.Duration) (int, []byte, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	reqCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, method, c.base+path, reader)
	if err != nil {
		return 0, nil, err
	}
	if c.secret != "" {
		req.Header.Set("Authorization", "Bearer "+c.secret)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	respBody, readErr := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if readErr != nil {
		return resp.StatusCode, nil, readErr
	}
	return resp.StatusCode, respBody, nil
}
