package browser

import (
	"ant-chrome/backend/internal/config"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
)

// chromiumEpochOffsetMicros 是 Unix epoch（1970-01-01）相对 Chrome FILETIME epoch（1601-01-01）的微秒偏移，
// 避免 time.Duration（上限约 290 年）在计算 2026 - 1601 时溢出。
const chromiumEpochOffsetMicros int64 = 11644473600000000

func toChromiumTime(t time.Time) string {
	return fmt.Sprintf("%d", t.UnixMicro()+chromiumEpochOffsetMicros)
}

// ResolveChromeProfileDir returns the profile directory managed by this app.
// Existing non-Default profiles are rejected to avoid silent no-op writes.
func ResolveChromeProfileDir(userDataDir string) (string, error) {
	userDataDir = strings.TrimSpace(userDataDir)
	if userDataDir == "" {
		return "", fmt.Errorf("浏览器用户数据目录为空")
	}
	defaultDir := filepath.Join(userDataDir, "Default")
	if info, err := os.Stat(defaultDir); err == nil {
		if !info.IsDir() {
			return "", fmt.Errorf("浏览器 Default profile 路径不是目录：%s", defaultDir)
		}
		return defaultDir, nil
	} else if !os.IsNotExist(err) {
		return "", err
	}
	entries, err := os.ReadDir(userDataDir)
	if err != nil {
		if os.IsNotExist(err) {
			return defaultDir, nil
		}
		return "", err
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		name := strings.ToLower(strings.TrimSpace(entry.Name()))
		if name == "guest profile" || strings.HasPrefix(name, "profile ") {
			return "", fmt.Errorf("检测到 Chrome 用户目录 %q；当前实例仅支持 Default profile，请先迁移或清理该用户数据目录", entry.Name())
		}
	}
	return defaultDir, nil
}

// EnsureDefaultBookmarks 将默认书签合并到书签栏（已存在的 URL 不重复添加）
func EnsureDefaultBookmarks(userDataDir string, bookmarks []config.BrowserBookmark) error {
	if len(bookmarks) == 0 {
		return nil
	}

	profileDir, err := ResolveChromeProfileDir(userDataDir)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(profileDir, 0755); err != nil {
		return fmt.Errorf("创建 profile 目录失败: %w", err)
	}

	bookmarksPath := filepath.Join(profileDir, "Bookmarks")

	// 尝试读取已有书签文件
	var root map[string]interface{}
	if data, err := os.ReadFile(bookmarksPath); err == nil {
		_ = json.Unmarshal(data, &root)
	}

	now := toChromiumTime(time.Now())

	// 初始化空结构
	if root == nil {
		root = newEmptyBookmarkRoot(now)
	}

	// 取出 bookmark_bar children，并按规范化 URL 清理默认书签命中的历史重复项。
	barChildren := extractBarChildren(root)
	defaultURLKeys := make(map[string]bool, len(bookmarks))
	for _, b := range bookmarks {
		if strings.TrimSpace(b.Name) == "" {
			continue
		}
		if normURL := NormalizeBookmarkURL(b.URL); normURL != "" {
			defaultURLKeys[normURL] = true
		}
	}

	changed := false
	seenDefaultInBar := make(map[string]bool, len(defaultURLKeys))
	dedupedBar := make([]interface{}, 0, len(barChildren))
	for _, rawNode := range barChildren {
		node, ok := rawNode.(map[string]interface{})
		if ok && node["type"] == "url" {
			if rawURL, ok := node["url"].(string); ok {
				normURL := NormalizeBookmarkURL(rawURL)
				if defaultURLKeys[normURL] {
					if seenDefaultInBar[normURL] {
						changed = true
						continue
					}
					seenDefaultInBar[normURL] = true
				}
			}
		}
		dedupedBar = append(dedupedBar, rawNode)
	}
	barChildren = dedupedBar

	// 按规范化 URL 收集整棵书签树已有集合（包含 dedupe 后的书签栏与其他目录）。
	existingURLs := collectURLsFromBarAndOtherRoots(root, barChildren)

	// 计算当前最大 id，用于分配新 id
	maxID := findMaxID(root)

	// 把不存在的默认书签追加进去
	for _, b := range bookmarks {
		name := strings.TrimSpace(b.Name)
		normURL := NormalizeBookmarkURL(b.URL)
		if name == "" || normURL == "" {
			continue
		}
		if existingURLs[normURL] {
			continue
		}
		maxID++
		barChildren = append(barChildren, map[string]interface{}{
			"date_added":     now,
			"date_last_used": "0",
			"guid":           uuid.NewString(),
			"id":             fmt.Sprintf("%d", maxID),
			"meta_info":      map[string]string{"power_bookmark_meta": ""},
			"name":           name,
			"type":           "url",
			"url":            normURL,
		})
		existingURLs[normURL] = true
		changed = true
	}

	if !changed {
		return nil
	}

	// 写回前确保整树 GUID 唯一并清空失效旧 checksum，防止 Chromium 判定损坏后从 Bookmarks.bak 回滚。
	roots := root["roots"].(map[string]interface{})
	bar := roots["bookmark_bar"].(map[string]interface{})
	bar["children"] = barChildren
	bar["date_modified"] = now
	roots["bookmark_bar"] = bar
	root["roots"] = roots
	ensureUniqueBookmarkGUIDs(root)
	root["checksum"] = ""

	out, err := json.MarshalIndent(root, "", "   ")
	if err != nil {
		return fmt.Errorf("序列化书签失败: %w", err)
	}
	if err := os.WriteFile(bookmarksPath, out, 0644); err != nil {
		return err
	}
	return clearEncryptedBookmarkCaches(profileDir)
}

var localEncryptedBookmarkCacheFiles = []string{
	"EncryptedBookmarks",
	"EncryptedBookmarks.bak",
	"EncryptedBookmarks2",
	"EncryptedBookmarks2.bak",
}

// clearEncryptedBookmarkCaches 删除 Chromium 159+ 的本地加密书签副本（不触碰 AccountBookmarks / EncryptedAccountBookmarks2），
// 避免启动时旧加密副本覆盖刚写入的明文 Bookmarks。
func clearEncryptedBookmarkCaches(profileDir string) error {
	for _, name := range localEncryptedBookmarkCacheFiles {
		if err := os.Remove(filepath.Join(profileDir, name)); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("清理旧加密书签缓存 %s 失败: %w", name, err)
		}
	}
	return nil
}

// ReplaceBookmarkURL 将已有书签中的 oldURL 更新为 newURL，用于修复运行时动态书签地址。
func ReplaceBookmarkURL(userDataDir string, oldURL string, newURL string) (bool, error) {
	oldURL = strings.TrimSpace(oldURL)
	newURL = strings.TrimSpace(newURL)
	if oldURL == "" || newURL == "" || strings.EqualFold(oldURL, newURL) {
		return false, nil
	}
	return ReplaceBookmarkURLMatching(userDataDir, newURL, func(candidate string) bool {
		return strings.EqualFold(strings.TrimSpace(candidate), oldURL)
	})
}

// ReplaceBookmarkURLMatching 将满足 match(url) 且不同于 newURL 的已有书签平滑替换为 newURL。
// 若整棵书签树中已存在 newURL，则删除所有匹配到的旧条目；否则仅原位更新第一条（保留原 GUID）并删除其余重复项。
func ReplaceBookmarkURLMatching(userDataDir string, newURL string, match func(string) bool) (bool, error) {
	return ReplaceBookmarkMatching(userDataDir, newURL, "", match, nil)
}

// ReplaceBookmarkMatching 将满足 match(url) 的旧书签平滑迁移至 newURL（并可选改名为 newName）；
// 若整棵树中已存在 newURL，则删除多余旧条目并在 shouldRenameTarget 命中时更新目标条目名称。
func ReplaceBookmarkMatching(
	userDataDir string,
	newURL string,
	newName string,
	match func(string) bool,
	shouldRenameTarget func(string) bool,
) (bool, error) {
	newURL = strings.TrimSpace(newURL)
	newName = strings.TrimSpace(newName)
	if newURL == "" || match == nil {
		return false, nil
	}
	normNewURL := NormalizeBookmarkURL(newURL)
	return replaceBookmarkURL(userDataDir, newURL, normNewURL, newName, func(node map[string]interface{}) bool {
		urlValue, _ := node["url"].(string)
		trimmed := strings.TrimSpace(urlValue)
		if trimmed == "" || NormalizeBookmarkURL(trimmed) == normNewURL {
			return false
		}
		return match(trimmed)
	}, shouldRenameTarget)
}

func replaceBookmarkURL(
	userDataDir string,
	newURL string,
	normNewURL string,
	newName string,
	match func(map[string]interface{}) bool,
	shouldRenameTarget func(string) bool,
) (bool, error) {
	profileDir, err := ResolveChromeProfileDir(userDataDir)
	if err != nil {
		return false, err
	}
	bookmarksPath := filepath.Join(profileDir, "Bookmarks")
	data, err := os.ReadFile(bookmarksPath)
	if err != nil {
		if os.IsNotExist(err) {
			return false, nil
		}
		return false, err
	}
	var root map[string]interface{}
	if err := json.Unmarshal(data, &root); err != nil {
		return false, fmt.Errorf("解析书签失败: %w", err)
	}
	roots, ok := root["roots"].(map[string]interface{})
	if !ok {
		return false, nil
	}
	existingURLs := collectRootURLs(root)
	keptTarget := existingURLs[normNewURL]
	now := toChromiumTime(time.Now())
	changed := false
	for _, key := range orderedRootKeys(roots) {
		folder, ok := roots[key].(map[string]interface{})
		if !ok {
			continue
		}
		if children, ok := folder["children"].([]interface{}); ok {
			updatedChildren, folderChanged := replaceBookmarkURLInNodes(children, newURL, normNewURL, newName, match, shouldRenameTarget, &keptTarget, now)
			if folderChanged {
				folder["children"] = updatedChildren
				folder["date_modified"] = now
				changed = true
			}
		}
	}
	if !changed {
		return false, nil
	}
	ensureUniqueBookmarkGUIDs(root)
	root["checksum"] = ""
	out, err := json.MarshalIndent(root, "", "   ")
	if err != nil {
		return false, fmt.Errorf("序列化书签失败: %w", err)
	}
	if err := os.WriteFile(bookmarksPath, out, 0644); err != nil {
		return false, err
	}
	if err := clearEncryptedBookmarkCaches(profileDir); err != nil {
		return false, err
	}
	return true, nil
}

func replaceBookmarkURLInNodes(
	nodes []interface{},
	newURL string,
	normNewURL string,
	newName string,
	match func(map[string]interface{}) bool,
	shouldRenameTarget func(string) bool,
	keptTarget *bool,
	now string,
) ([]interface{}, bool) {
	changed := false
	filtered := make([]interface{}, 0, len(nodes))
	for _, item := range nodes {
		node, ok := item.(map[string]interface{})
		if !ok {
			filtered = append(filtered, item)
			continue
		}
		if node["type"] == "url" {
			urlValue, _ := node["url"].(string)
			if NormalizeBookmarkURL(urlValue) == normNewURL {
				curName, _ := node["name"].(string)
				if newName != "" && shouldRenameTarget != nil && shouldRenameTarget(curName) && curName != newName {
					node["name"] = newName
					changed = true
				}
				filtered = append(filtered, node)
				continue
			}
			if match(node) {
				changed = true
				if *keptTarget {
					continue
				}
				node["url"] = newURL
				curName, _ := node["name"].(string)
				if newName != "" && (shouldRenameTarget == nil || shouldRenameTarget(curName)) {
					node["name"] = newName
				}
				*keptTarget = true
			}
			filtered = append(filtered, node)
			continue
		}
		if node["type"] == "folder" {
			if children, ok := node["children"].([]interface{}); ok {
				updatedChildren, childChanged := replaceBookmarkURLInNodes(children, newURL, normNewURL, newName, match, shouldRenameTarget, keptTarget, now)
				if childChanged {
					node["children"] = updatedChildren
					node["date_modified"] = now
					changed = true
				}
			}
		}
		filtered = append(filtered, node)
	}
	return filtered, changed
}

func orderedRootKeys(roots map[string]interface{}) []string {
	preferred := []string{"bookmark_bar", "other", "synced"}
	seen := make(map[string]bool, len(preferred))
	keys := make([]string, 0, len(roots))
	for _, k := range preferred {
		if _, ok := roots[k]; ok {
			keys = append(keys, k)
			seen[k] = true
		}
	}
	extras := make([]string, 0)
	for k := range roots {
		if !seen[k] {
			extras = append(extras, k)
		}
	}
	sort.Strings(extras)
	return append(keys, extras...)
}

func collectURLsFromBarAndOtherRoots(root map[string]interface{}, barChildren []interface{}) map[string]bool {
	existing := map[string]bool{}
	collectURLs(barChildren, existing)
	roots, ok := root["roots"].(map[string]interface{})
	if !ok {
		return existing
	}
	for key, item := range roots {
		if key == "bookmark_bar" {
			continue
		}
		folder, ok := item.(map[string]interface{})
		if !ok {
			continue
		}
		if children, ok := folder["children"].([]interface{}); ok {
			collectURLs(children, existing)
		}
	}
	return existing
}

// newEmptyBookmarkRoot 构建一个空的书签根结构
func newEmptyBookmarkRoot(now string) map[string]interface{} {
	return map[string]interface{}{
		"checksum": "",
		"version":  1,
		"roots": map[string]interface{}{
			"bookmark_bar": map[string]interface{}{
				"children":       []interface{}{},
				"date_added":     now,
				"date_last_used": "0",
				"date_modified":  now,
				"guid":           "0bc5d13f-2cba-5d74-951f-3f233fe6c908",
				"id":             "1",
				"name":           "书签栏",
				"type":           "folder",
			},
			"other": map[string]interface{}{
				"children":       []interface{}{},
				"date_added":     now,
				"date_last_used": "0",
				"date_modified":  "0",
				"guid":           "82b081ec-3dd3-529c-8475-ab6c344590dd",
				"id":             "2",
				"name":           "其他书签",
				"type":           "folder",
			},
			"synced": map[string]interface{}{
				"children":       []interface{}{},
				"date_added":     now,
				"date_last_used": "0",
				"date_modified":  "0",
				"guid":           "4cf2e351-0e85-532b-bb37-df045d8f8d0f",
				"id":             "3",
				"name":           "移动设备书签",
				"type":           "folder",
			},
		},
	}
}

// extractBarChildren 从根结构中提取书签栏 children
func extractBarChildren(root map[string]interface{}) []interface{} {
	var children []interface{}

	roots, ok := root["roots"].(map[string]interface{})
	if !ok {
		root["roots"] = map[string]interface{}{
			"bookmark_bar": map[string]interface{}{
				"children": []interface{}{},
				"type":     "folder",
				"name":     "书签栏",
			},
		}
		return children
	}

	bar, ok := roots["bookmark_bar"].(map[string]interface{})
	if !ok {
		roots["bookmark_bar"] = map[string]interface{}{
			"children": []interface{}{},
			"type":     "folder",
			"name":     "书签栏",
		}
		root["roots"] = roots
		return children
	}

	if c, ok := bar["children"].([]interface{}); ok {
		children = c
	}
	return children
}

func collectRootURLs(root map[string]interface{}) map[string]bool {
	existing := map[string]bool{}
	roots, ok := root["roots"].(map[string]interface{})
	if !ok {
		return existing
	}
	for _, item := range roots {
		folder, ok := item.(map[string]interface{})
		if !ok {
			continue
		}
		if children, ok := folder["children"].([]interface{}); ok {
			collectURLs(children, existing)
		}
	}
	return existing
}

// collectURLs 递归收集所有书签 URL
func collectURLs(nodes []interface{}, out map[string]bool) {
	for _, n := range nodes {
		node, ok := n.(map[string]interface{})
		if !ok {
			continue
		}
		if node["type"] == "url" {
			if u, ok := node["url"].(string); ok {
				if norm := NormalizeBookmarkURL(u); norm != "" {
					out[norm] = true
				}
			}
		} else if node["type"] == "folder" {
			if sub, ok := node["children"].([]interface{}); ok {
				collectURLs(sub, out)
			}
		}
	}
}

// findMaxID 遍历整个书签树找到最大数字 id
func findMaxID(root map[string]interface{}) int {
	max := 0
	roots, ok := root["roots"].(map[string]interface{})
	if !ok {
		return max
	}
	for _, v := range roots {
		if folder, ok := v.(map[string]interface{}); ok {
			scanMaxID(folder, &max)
		}
	}
	return max
}

func scanMaxID(node map[string]interface{}, max *int) {
	if idStr, ok := node["id"].(string); ok {
		var n int
		fmt.Sscanf(idStr, "%d", &n)
		if n > *max {
			*max = n
		}
	}
	if children, ok := node["children"].([]interface{}); ok {
		for _, c := range children {
			if child, ok := c.(map[string]interface{}); ok {
				scanMaxID(child, max)
			}
		}
	}
}

// ensureUniqueBookmarkGUIDs 确保整棵书签树中每个节点都拥有非空且唯一的 GUID。
func ensureUniqueBookmarkGUIDs(root map[string]interface{}) bool {
	roots, ok := root["roots"].(map[string]interface{})
	if !ok {
		return false
	}
	seen := make(map[string]bool)
	changed := false
	for _, key := range orderedRootKeys(roots) {
		folder, ok := roots[key].(map[string]interface{})
		if !ok {
			continue
		}
		if ensureUniqueGUIDsInNode(folder, seen) {
			changed = true
		}
	}
	return changed
}

func ensureUniqueGUIDsInNode(node map[string]interface{}, seen map[string]bool) bool {
	changed := false
	guid, _ := node["guid"].(string)
	guid = strings.TrimSpace(guid)
	if guid == "" || seen[guid] {
		next := uuid.NewString()
		for seen[next] {
			next = uuid.NewString()
		}
		node["guid"] = next
		seen[next] = true
		changed = true
	} else {
		seen[guid] = true
	}
	if children, ok := node["children"].([]interface{}); ok {
		for _, child := range children {
			if childMap, ok := child.(map[string]interface{}); ok {
				if ensureUniqueGUIDsInNode(childMap, seen) {
					changed = true
				}
			}
		}
	}
	return changed
}
