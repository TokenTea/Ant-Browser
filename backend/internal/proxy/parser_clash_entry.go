package proxy

import (
	"fmt"
	"net/url"
	"strings"

	"gopkg.in/yaml.v3"
)

func unmarshalClashPayload(src string) (interface{}, error) {
	data := strings.TrimSpace(src)
	if strings.HasPrefix(strings.ToLower(data), "clash://") {
		raw := strings.TrimPrefix(data, "clash://")
		raw, _ = url.QueryUnescape(raw)
		decoded, err := decodeBase64String(raw)
		if err != nil {
			return nil, err
		}
		data = string(decoded)
	}
	var payload interface{}
	if err := yaml.Unmarshal([]byte(data), &payload); err != nil {
		if repaired, ok := repairClashNodeYAML(data); ok {
			if retryErr := yaml.Unmarshal([]byte(repaired), &payload); retryErr == nil {
				return payload, nil
			}
		}
		return nil, err
	}
	return payload, nil
}

func clashNodeType(proxyConfig string) string {
	src := strings.TrimSpace(proxyConfig)
	if src == "" || (!strings.Contains(strings.ToLower(src), "type:") && !strings.Contains(strings.ToLower(src), "proxies:")) {
		return ""
	}
	payload, err := unmarshalClashPayload(src)
	if err != nil {
		return ""
	}
	node := pickClashNode(payload)
	if node == nil {
		return ""
	}
	return strings.ToLower(strings.TrimSpace(getMapString(node, "type")))
}

func pickClashNode(payload interface{}) map[string]interface{} {
	if m := toStringMap(payload); m != nil {
		if proxies, ok := m["proxies"]; ok {
			if arr, ok := proxies.([]interface{}); ok && len(arr) > 0 {
				return toStringMap(arr[0])
			}
		}
		if proxyItem, ok := m["proxy"]; ok {
			if node := toStringMap(proxyItem); node != nil {
				return node
			}
		}
		return m
	}
	if arr, ok := payload.([]interface{}); ok && len(arr) > 0 {
		return toStringMap(arr[0])
	}
	return nil
}

func repairClashNodeYAML(src string) (string, bool) {
	norm := strings.ReplaceAll(src, "\r\n", "\n")
	rawLines := strings.Split(norm, "\n")

	type nodeLine struct {
		indent      int
		content     string
		isContainer bool
	}
	var parsed []nodeLine
	for _, line := range rawLines {
		if strings.TrimSpace(line) == "" {
			continue
		}
		if isBlockScalarValue(line) {
			return "", false
		}
		trimmed := strings.TrimSpace(line)
		if len(parsed) == 0 {
			if !strings.HasPrefix(trimmed, "- ") {
				return "", false
			}
			body := strings.TrimPrefix(trimmed, "- ")
			parsed = append(parsed, nodeLine{indent: 0, content: body, isContainer: isContainerLine(body)})
			continue
		}
		if strings.HasPrefix(trimmed, "- ") {
			indent := len(line) - len(strings.TrimLeft(line, " \t"))
			prev := parsed[len(parsed)-1]
			if !(prev.isContainer && indent > prev.indent) {
				return "", false
			}
			parsed = append(parsed, nodeLine{indent: indent, content: trimmed, isContainer: false})
			continue
		}
		indent := len(line) - len(strings.TrimLeft(line, " \t"))
		parsed = append(parsed, nodeLine{indent: indent, content: trimmed, isContainer: isContainerLine(trimmed)})
	}
	if len(parsed) == 0 {
		return "", false
	}

	indentLevels := map[int]int{}
	levels := make([]int, len(parsed))
	prevLevel := 0
	for i := range parsed {
		if i == 0 {
			levels[i] = 0
		} else {
			prev := parsed[i-1]
			switch {
			case prev.isContainer && parsed[i].indent > prev.indent:
				levels[i] = prevLevel + 1
			case parsed[i].indent == prev.indent:
				levels[i] = prevLevel
			default:
				if lvl, ok := indentLevels[parsed[i].indent]; ok {
					levels[i] = lvl
				} else if parsed[i].indent > prev.indent {
					levels[i] = prevLevel
				} else {
					levels[i] = 0
					for ind, lvl := range indentLevels {
						if ind <= parsed[i].indent && lvl > levels[i] {
							levels[i] = lvl
						}
					}
				}
			}
		}
		if i > 0 {
			indentLevels[parsed[i].indent] = levels[i]
		}
		prevLevel = levels[i]
	}

	buf := make([]string, len(parsed))
	for i, item := range parsed {
		if i == 0 {
			buf[i] = "- " + item.content
		} else {
			buf[i] = strings.Repeat("  ", levels[i]+1) + item.content
		}
	}
	return strings.Join(buf, "\n"), true
}

func isContainerLine(trimmed string) bool {
	if !strings.Contains(trimmed, ":") {
		return false
	}
	idx := strings.LastIndex(trimmed, ":")
	return strings.TrimSpace(trimmed[idx+1:]) == ""
}

func isBlockScalarValue(line string) bool {
	trimmedRight := strings.TrimRight(line, " \t")
	if trimmedRight == "" {
		return false
	}
	if strings.HasSuffix(trimmedRight, "|") || strings.HasSuffix(trimmedRight, ">") {
		return strings.Contains(trimmedRight, ":")
	}
	return false
}

func queryBool(query url.Values, keys ...string) bool {
	for _, key := range keys {
		value := strings.ToLower(strings.TrimSpace(query.Get(key)))
		if value == "1" || value == "true" || value == "yes" {
			return true
		}
	}
	return false
}

func buildStandardProxyFromClash(node map[string]interface{}, scheme string) string {
	host := getMapString(node, "server")
	port := getMapInt(node, "port")
	username := getMapString(node, "username")
	password := getMapString(node, "password")
	if host == "" || port == 0 {
		return ""
	}
	address := fmt.Sprintf("%s:%d", host, port)
	if username != "" {
		u := url.UserPassword(username, password)
		return fmt.Sprintf("%s://%s@%s", scheme, u.String(), address)
	}
	return fmt.Sprintf("%s://%s", scheme, address)
}
