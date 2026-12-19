package proxy

import (
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"sort"
	"strconv"
	"strings"
)

func parseVMessURIToMapping(raw string) (map[string]any, error) {
	trimmed := strings.TrimSpace(raw)
	body := strings.TrimSpace(trimmed[len("vmess://"):])
	if i := strings.IndexByte(body, '#'); i >= 0 {
		body = body[:i]
	}
	decoded, err := decodeBase64String(strings.TrimSpace(body))
	if err != nil {
		return nil, fmt.Errorf("vmess base64 解析失败: %w", err)
	}
	var j map[string]any
	if err := json.Unmarshal(decoded, &j); err != nil {
		return nil, fmt.Errorf("vmess JSON 解析失败: %w", err)
	}
	get := func(k string) string { return strings.TrimSpace(uriAnyToString(j[k])) }

	server := get("add")
	if server == "" {
		return nil, errors.New("vmess 缺少服务器地址 (add)")
	}
	port, err := uriStrToPort(get("port"))
	if err != nil {
		return nil, fmt.Errorf("vmess 端口无效: %w", err)
	}
	uuid := get("id")
	if uuid == "" {
		return nil, errors.New("vmess 缺少 UUID (id)")
	}

	aid := 0
	if s := get("aid"); s != "" {
		if aid, err = strconv.Atoi(s); err != nil {
			return nil, fmt.Errorf("vmess alterId 无效: %q", s)
		}
	}

	tlsEnabled := strings.EqualFold(get("tls"), "tls") || uriParseBool(get("tls"))
	mapping := map[string]any{
		"name":    uriNameOr(get("ps"), server, port),
		"type":    "vmess",
		"server":  server,
		"port":    port,
		"uuid":    uuid,
		"alterId": aid,
		"cipher":  uriOrStr(uriOrStr(get("scy"), get("cipher")), "auto"),
		"tls":     tlsEnabled,
		"udp":     true,
	}

	host := get("host")
	sni := get("sni")
	if sni == "" && tlsEnabled {
		sni = host
	}
	if sni != "" {
		mapping["servername"] = sni
	}
	if v := uriFirstJSONField(j, "skip-cert-verify", "allowinsecure", "insecure", "skipcertverify"); v != "" {
		mapping["skip-cert-verify"] = uriParseBool(v)
	}
	if fp := get("fp"); fp != "" {
		mapping["client-fingerprint"] = fp
	}
	if alpn := splitCommaList(get("alpn")); len(alpn) > 0 {
		mapping["alpn"] = alpn
	}

	path := get("path")
	netType := strings.ToLower(uriOrStr(get("net"), get("network")))
	applyMihomoTransport(mapping, netType, host, path, path)
	return mapping, nil
}

func parseVLESSURIToMapping(raw string) (map[string]any, error) {
	u, server, port, q, err := parseURIStandardLink(raw)
	if err != nil {
		return nil, fmt.Errorf("vless: %w", err)
	}
	uuid := ""
	if u.User != nil {
		uuid = strings.TrimSpace(u.User.Username())
	}
	if uuid == "" {
		return nil, errors.New("vless 缺少 uuid")
	}

	security := strings.ToLower(q["security"])
	mapping := map[string]any{
		"name":   uriNameOr(uriUnescape(u.Fragment), server, port),
		"type":   "vless",
		"server": server,
		"port":   port,
		"uuid":   uuid,
		"tls":    security == "tls" || security == "reality",
		"udp":    true,
	}
	if v := q["sni"]; v != "" {
		mapping["servername"] = v
	}
	if v := firstNonEmptyNormalizedParam(q, "fp", "client-fingerprint", "fingerprint"); v != "" {
		mapping["client-fingerprint"] = v
	}
	if v := q["flow"]; v != "" {
		mapping["flow"] = v
	}
	if v := q["packet-encoding"]; v != "" {
		mapping["packet-encoding"] = v
	}
	if v, ok := q["skip-cert-verify"]; ok {
		mapping["skip-cert-verify"] = uriParseBool(v)
	}
	if alpn := splitCommaList(q["alpn"]); len(alpn) > 0 {
		mapping["alpn"] = alpn
	}
	if security == "reality" {
		pbk := firstNonEmptyNormalizedParam(q, "pbk", "public-key", "publickey")
		if pbk == "" {
			return nil, errors.New("vless reality 缺少 pbk (public-key)")
		}
		ro := map[string]any{"public-key": pbk}
		if sid := firstNonEmptyNormalizedParam(q, "sid", "short-id", "shortid"); sid != "" {
			ro["short-id"] = sid
		}
		if v, ok := q["support-x25519mlkem768"]; ok {
			ro["support-x25519mlkem768"] = uriParseBool(v)
		}
		mapping["reality-opts"] = ro
	}
	applyMihomoTransport(mapping, strings.ToLower(q["network"]), q["host"], q["path"], q["servicename"])
	return mapping, nil
}

func parseTrojanURIToMapping(raw string) (map[string]any, error) {
	u, server, port, q, err := parseURIStandardLink(raw)
	if err != nil {
		return nil, fmt.Errorf("trojan: %w", err)
	}
	password := uriUserPassword(u)
	if password == "" {
		return nil, errors.New("trojan 缺少 password")
	}

	mapping := map[string]any{
		"name":             uriNameOr(uriUnescape(u.Fragment), server, port),
		"type":             "trojan",
		"server":           server,
		"port":             port,
		"password":         password,
		"skip-cert-verify": uriParseBool(q["skip-cert-verify"]),
		"udp":              true,
	}
	if v := q["sni"]; v != "" {
		mapping["sni"] = v
	}
	if v := firstNonEmptyNormalizedParam(q, "fp", "client-fingerprint", "fingerprint"); v != "" {
		mapping["client-fingerprint"] = v
	}
	if alpn := splitCommaList(q["alpn"]); len(alpn) > 0 {
		mapping["alpn"] = alpn
	}
	if strings.EqualFold(q["security"], "reality") {
		if pbk := firstNonEmptyNormalizedParam(q, "pbk", "public-key", "publickey"); pbk != "" {
			ro := map[string]any{"public-key": pbk}
			if sid := firstNonEmptyNormalizedParam(q, "sid", "short-id", "shortid"); sid != "" {
				ro["short-id"] = sid
			}
			mapping["reality-opts"] = ro
		}
	}
	applyMihomoTransport(mapping, strings.ToLower(q["network"]), q["host"], q["path"], q["servicename"])
	return mapping, nil
}

func parseSSURIToMapping(raw string) (map[string]any, error) {
	rest := strings.TrimSpace(raw)
	if !strings.HasPrefix(strings.ToLower(rest), "ss://") {
		return nil, errors.New("不是 ss:// URI")
	}
	rest = rest[len("ss://"):]
	name := ""
	if i := strings.IndexByte(rest, '#'); i >= 0 {
		name = uriUnescape(rest[i+1:])
		rest = rest[:i]
	}

	if !strings.Contains(rest, "@") {
		body, query, _ := strings.Cut(rest, "?")
		b, err := decodeBase64String(strings.TrimSuffix(strings.TrimSpace(body), "/"))
		if err != nil {
			return nil, fmt.Errorf("ss base64 解析失败: %w", err)
		}
		rest = string(b)
		if query != "" {
			rest += "?" + query
		}
	}

	at := strings.LastIndexByte(rest, '@')
	if at < 0 {
		return nil, errors.New("ss 节点缺少 '@'")
	}
	userinfo, hostpart := rest[:at], rest[at+1:]
	userinfo = uriUnescape(userinfo)
	if !strings.Contains(userinfo, ":") {
		b, err := decodeBase64String(userinfo)
		if err != nil {
			return nil, fmt.Errorf("ss userinfo 解析失败: %w", err)
		}
		userinfo = string(b)
	}
	method, password, ok := strings.Cut(userinfo, ":")
	if !ok || strings.TrimSpace(method) == "" || password == "" {
		return nil, errors.New("ss 缺少加密方式或密码")
	}

	hp, rawQuery, _ := strings.Cut(hostpart, "?")
	server, port, err := splitHostPortLenient(strings.TrimSuffix(hp, "/"))
	if err != nil {
		return nil, fmt.Errorf("ss 地址解析失败: %w", err)
	}

	mapping := map[string]any{
		"name":     uriNameOr(name, server, port),
		"type":     "ss",
		"server":   server,
		"port":     port,
		"cipher":   strings.TrimSpace(method),
		"password": password,
		"udp":      true,
	}
	if rawQuery != "" {
		q, err := parseURIQueryAllowSemicolon(rawQuery)
		if err != nil {
			return nil, fmt.Errorf("ss query 解析失败: %w", err)
		}
		if p := q.Get("plugin"); p != "" {
			plugin, opts := parseSSPluginOpts(p)
			mapping["plugin"] = plugin
			if len(opts) > 0 {
				mapping["plugin-opts"] = opts
			}
		}
	}
	return mapping, nil
}

func parseSSRURIToMapping(raw string) (map[string]any, error) {
	trimmed := strings.TrimSpace(raw)
	if !strings.HasPrefix(strings.ToLower(trimmed), "ssr://") {
		return nil, errors.New("不是 ssr:// URI")
	}
	decodedBytes, err := decodeBase64String(strings.TrimSpace(trimmed[len("ssr://"):]))
	if err != nil {
		return nil, fmt.Errorf("ssr base64 解析失败: %w", err)
	}
	decoded := string(decodedBytes)
	mainPart, queryPart, _ := strings.Cut(decoded, "/?")
	parts := strings.Split(mainPart, ":")
	if len(parts) < 6 {
		return nil, errors.New("ssr 节点字段不完整")
	}
	server := strings.TrimSpace(parts[0])
	port, err := uriStrToPort(parts[1])
	if err != nil {
		return nil, fmt.Errorf("ssr 端口无效: %w", err)
	}
	protocol := strings.TrimSpace(parts[2])
	cipher := strings.TrimSpace(parts[3])
	obfs := strings.TrimSpace(parts[4])
	passBytes, err := decodeBase64String(strings.TrimSpace(parts[5]))
	if err != nil {
		return nil, fmt.Errorf("ssr 密码解析失败: %w", err)
	}

	mapping := map[string]any{
		"name":     uriNameOr("", server, port),
		"type":     "ssr",
		"server":   server,
		"port":     port,
		"protocol": protocol,
		"cipher":   cipher,
		"obfs":     obfs,
		"password": string(passBytes),
		"udp":      true,
	}
	if queryPart != "" {
		if values, qErr := url.ParseQuery(queryPart); qErr == nil {
			if p := values.Get("protoparam"); p != "" {
				if dec, dErr := decodeBase64String(p); dErr == nil {
					mapping["protocol-param"] = string(dec)
				}
			}
			if p := values.Get("obfsparam"); p != "" {
				if dec, dErr := decodeBase64String(p); dErr == nil {
					mapping["obfs-param"] = string(dec)
				}
			}
			if r := values.Get("remarks"); r != "" {
				if dec, dErr := decodeBase64String(r); dErr == nil && strings.TrimSpace(string(dec)) != "" {
					mapping["name"] = strings.TrimSpace(string(dec))
				}
			}
		}
	}
	return mapping, nil
}

func parseSSPluginOpts(s string) (string, map[string]any) {
	parts := strings.Split(s, ";")
	name := strings.TrimSpace(parts[0])
	kv := map[string]string{}
	for _, p := range parts[1:] {
		k, v, _ := strings.Cut(p, "=")
		k = strings.TrimSpace(k)
		v = strings.TrimSpace(v)
		if k == "" {
			continue
		}
		if v == "" {
			v = "true"
		}
		kv[k] = v
	}

	opts := map[string]any{}
	switch name {
	case "obfs-local", "simple-obfs", "obfs":
		name = "obfs"
		if v := kv["obfs"]; v != "" {
			opts["mode"] = v
		}
		if v := kv["obfs-host"]; v != "" {
			opts["host"] = v
		}
	case "v2ray-plugin":
		opts["mode"] = uriOrStr(kv["mode"], "websocket")
		if v := kv["host"]; v != "" {
			opts["host"] = v
		}
		if v := kv["path"]; v != "" {
			opts["path"] = v
		}
		if kv["tls"] != "" {
			opts["tls"] = uriParseBool(kv["tls"])
		}
	default:
		for k, v := range kv {
			opts[k] = v
		}
	}
	return name, opts
}

var uriParamAliases = map[string]string{
	"sni":              "sni",
	"servername":       "sni",
	"peer":             "sni",
	"allowinsecure":    "skip-cert-verify",
	"insecure":         "skip-cert-verify",
	"skip-cert-verify": "skip-cert-verify",
	"type":             "network",
	"network":          "network",
}

var uriParamAliasOrder = map[string][]string{
	"sni":              {"sni", "servername", "peer"},
	"skip-cert-verify": {"skip-cert-verify", "allowinsecure", "insecure"},
	"network":          {"network", "type"},
}

func normalizeURIParams(q url.Values) map[string]string {
	keys := make([]string, 0, len(q))
	for k := range q {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	lower := make(map[string]string, len(q))
	for _, k := range keys {
		lowerKey := strings.ToLower(k)
		if _, exists := lower[lowerKey]; exists {
			continue
		}
		v := ""
		if vs := q[k]; len(vs) > 0 {
			v = strings.TrimSpace(vs[0])
		}
		lower[lowerKey] = v
	}

	out := make(map[string]string, len(q))
	for canon, order := range uriParamAliasOrder {
		for _, raw := range order {
			if v := lower[raw]; v != "" {
				out[canon] = v
				break
			}
		}
	}
	for _, raw := range keys {
		lowerKey := strings.ToLower(raw)
		canon := lowerKey
		if mapped, ok := uriParamAliases[lowerKey]; ok {
			canon = mapped
		}
		if _, exists := out[canon]; exists {
			continue
		}
		if v := lower[lowerKey]; v != "" {
			out[canon] = v
		}
	}
	return out
}

func parseURIStandardLink(link string) (*url.URL, string, int, map[string]string, error) {
	u, err := url.Parse(strings.TrimSpace(link))
	if err != nil {
		return nil, "", 0, nil, err
	}
	if u.User == nil {
		return nil, "", 0, nil, errors.New("missing userinfo")
	}
	server, port, err := splitHostPortLenient(u.Host)
	if err != nil {
		return nil, "", 0, nil, err
	}
	return u, server, port, normalizeURIParams(u.Query()), nil
}

func applyMihomoTransport(params map[string]any, network, host, path, serviceName string) {
	if network == "" || network == "tcp" {
		return
	}
	params["network"] = network
	switch network {
	case "ws", "httpupgrade":
		opts := map[string]any{}
		if path != "" {
			opts["path"] = path
		}
		if host != "" {
			opts["headers"] = map[string]any{"Host": host}
		}
		if len(opts) > 0 {
			params["ws-opts"] = opts
		}
	case "grpc":
		if serviceName != "" {
			params["grpc-opts"] = map[string]any{"grpc-service-name": serviceName}
		}
	case "h2":
		opts := map[string]any{}
		if hosts := splitCommaList(host); len(hosts) > 0 {
			opts["host"] = hosts
		}
		if path != "" {
			opts["path"] = path
		}
		if len(opts) > 0 {
			params["h2-opts"] = opts
		}
	case "http":
		opts := map[string]any{}
		if paths := splitCommaList(path); len(paths) > 0 {
			opts["path"] = paths
		}
		if hosts := splitCommaList(host); len(hosts) > 0 {
			opts["headers"] = map[string]any{"Host": hosts}
		}
		if len(opts) > 0 {
			params["http-opts"] = opts
		}
	}
}

func parseURIQueryAllowSemicolon(rawQuery string) (url.Values, error) {
	values := url.Values{}
	for _, part := range strings.Split(rawQuery, "&") {
		if part == "" {
			continue
		}
		rawKey, rawVal, _ := strings.Cut(part, "=")
		key, err := url.QueryUnescape(rawKey)
		if err != nil {
			return nil, err
		}
		val, err := url.QueryUnescape(rawVal)
		if err != nil {
			return nil, err
		}
		values.Add(key, val)
	}
	return values, nil
}

func firstNonEmptyNormalizedParam(q map[string]string, keys ...string) string {
	for _, k := range keys {
		if v := strings.TrimSpace(q[k]); v != "" {
			return v
		}
	}
	return ""
}

func uriFirstJSONField(j map[string]any, lowerAliases ...string) string {
	keys := make([]string, 0, len(j))
	for k := range j {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	lower := make(map[string]string, len(j))
	for _, k := range keys {
		lk := strings.ToLower(k)
		if lower[lk] != "" {
			continue
		}
		lower[lk] = strings.TrimSpace(uriAnyToString(j[k]))
	}
	for _, alias := range lowerAliases {
		if v := lower[alias]; v != "" {
			return v
		}
	}
	return ""
}

func uriStrToPort(s string) (int, error) {
	p, err := strconv.Atoi(strings.TrimSpace(s))
	if err != nil {
		return 0, fmt.Errorf("invalid port %q", s)
	}
	if p < 1 || p > 65535 {
		return 0, fmt.Errorf("port %d out of range 1..65535", p)
	}
	return p, nil
}

func uriUserPassword(u *url.URL) string {
	if u.User == nil {
		return ""
	}
	if p, ok := u.User.Password(); ok {
		return u.User.Username() + ":" + p
	}
	return u.User.Username()
}

func uriAnyToString(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case string:
		return x
	case float64:
		return strconv.FormatFloat(x, 'f', -1, 64)
	case int:
		return strconv.Itoa(x)
	case bool:
		return strconv.FormatBool(x)
	default:
		return fmt.Sprint(x)
	}
}

func uriParseBool(s string) bool {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}

func uriUnescape(s string) string {
	if u, err := url.PathUnescape(s); err == nil {
		return u
	}
	return s
}

func uriOrStr(s, def string) string {
	if s == "" {
		return def
	}
	return s
}

func uriNameOr(name, server string, port int) string {
	if name = strings.TrimSpace(name); name != "" {
		return name
	}
	return net.JoinHostPort(server, strconv.Itoa(port))
}
