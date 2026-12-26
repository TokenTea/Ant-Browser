package browser

import (
	"ant-chrome/backend/internal/config"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestReplaceBookmarkURLUpdatesExistingBookmark(t *testing.T) {
	userDataDir := t.TempDir()
	oldURL := "ant://fingerprint-check"
	newURL := "file:///tmp/fingerprint-check/index.html?profileId=profile-123"

	if err := EnsureDefaultBookmarks(userDataDir, []config.BrowserBookmark{{Name: "指纹检测", URL: oldURL}}); err != nil {
		t.Fatalf("EnsureDefaultBookmarks error = %v", err)
	}
	changed, err := ReplaceBookmarkURL(userDataDir, oldURL, newURL)
	if err != nil {
		t.Fatalf("ReplaceBookmarkURL error = %v", err)
	}
	if !changed {
		t.Fatalf("changed = false, want true")
	}

	data, err := os.ReadFile(filepath.Join(userDataDir, "Default", "Bookmarks"))
	if err != nil {
		t.Fatalf("read bookmarks error = %v", err)
	}
	content := string(data)
	if strings.Contains(content, oldURL) {
		t.Fatalf("bookmarks still contains old URL: %s", content)
	}
	if !strings.Contains(content, newURL) {
		t.Fatalf("bookmarks missing new URL: %s", content)
	}
}

func TestReplaceBookmarkURLMatchingUpdatesLegacyLocalFileURL(t *testing.T) {
	userDataDir := t.TempDir()
	oldFile := "file:///D:/Tools/AntBrowser/data/fingerprint-check/p1/index.html?profileId=p1"
	newURL := "https://tokentea.github.io/Ant-Browser/check/"
	if err := EnsureDefaultBookmarks(userDataDir, []config.BrowserBookmark{{Name: "指纹检测", URL: oldFile}}); err != nil {
		t.Fatalf("EnsureDefaultBookmarks error = %v", err)
	}
	changed, err := ReplaceBookmarkURLMatching(userDataDir, newURL, func(candidate string) bool {
		return strings.Contains(candidate, "/fingerprint-check/")
	})
	if err != nil || !changed {
		t.Fatalf("ReplaceBookmarkURLMatching = (%v, %v), want (true, nil)", changed, err)
	}
	data, err := os.ReadFile(filepath.Join(userDataDir, "Default", "Bookmarks"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), oldFile) || !strings.Contains(string(data), newURL) {
		t.Fatalf("unexpected bookmarks content: %s", string(data))
	}
}

func TestResolveChromeProfileDirRejectsExistingNonDefaultProfile(t *testing.T) {
	userDataDir := t.TempDir()
	if err := os.Mkdir(filepath.Join(userDataDir, "Profile 1"), 0755); err != nil {
		t.Fatalf("create profile directory: %v", err)
	}
	if _, err := ResolveChromeProfileDir(userDataDir); err == nil {
		t.Fatalf("ResolveChromeProfileDir() accepted an existing Profile 1 directory")
	}
}

func TestResolveChromeProfileDirUsesDefaultForNewDataRoot(t *testing.T) {
	userDataDir := filepath.Join(t.TempDir(), "new-profile")
	profileDir, err := ResolveChromeProfileDir(userDataDir)
	if err != nil {
		t.Fatalf("ResolveChromeProfileDir() error = %v", err)
	}
	if profileDir != filepath.Join(userDataDir, "Default") {
		t.Fatalf("profile dir = %q, want Default directory", profileDir)
	}
}

func readBookmarkRootForTest(t *testing.T, userDataDir string) map[string]interface{} {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(userDataDir, "Default", "Bookmarks"))
	if err != nil {
		t.Fatalf("read bookmarks: %v", err)
	}
	var root map[string]interface{}
	if err := json.Unmarshal(data, &root); err != nil {
		t.Fatalf("unmarshal bookmarks: %v", err)
	}
	return root
}

func collectAllGUIDsForTest(root map[string]interface{}) ([]string, bool) {
	seen := map[string]bool{}
	all := []string{}
	unique := true
	var walk func(node map[string]interface{})
	walk = func(node map[string]interface{}) {
		guid, _ := node["guid"].(string)
		if guid == "" || seen[guid] {
			unique = false
		}
		seen[guid] = true
		all = append(all, guid)
		if children, ok := node["children"].([]interface{}); ok {
			for _, c := range children {
				if cm, ok := c.(map[string]interface{}); ok {
					walk(cm)
				}
			}
		}
	}
	roots := root["roots"].(map[string]interface{})
	for _, key := range orderedRootKeys(roots) {
		if folder, ok := roots[key].(map[string]interface{}); ok {
			walk(folder)
		}
	}
	return all, unique
}

func writeSeededBookmarksForTest(t *testing.T, userDataDir string, children []interface{}) {
	t.Helper()
	profileDir := filepath.Join(userDataDir, "Default")
	if err := os.MkdirAll(profileDir, 0755); err != nil {
		t.Fatal(err)
	}
	root := newEmptyBookmarkRoot("13442745600000000")
	root["checksum"] = "stale-checksum-value"
	roots := root["roots"].(map[string]interface{})
	bar := roots["bookmark_bar"].(map[string]interface{})
	bar["children"] = children
	out, err := json.MarshalIndent(root, "", "   ")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(profileDir, "Bookmarks"), out, 0644); err != nil {
		t.Fatal(err)
	}
}

func TestToChromiumTimeDoesNotOverflow(t *testing.T) {
	got := toChromiumTime(time.Date(2026, 12, 26, 0, 0, 0, 0, time.UTC))
	want := "13442716800000000"
	if got != want {
		t.Fatalf("toChromiumTime() = %q, want %q", got, want)
	}
}

func TestEnsureDefaultBookmarksNormalizesRootURLAndDedupesDefaultsOnly(t *testing.T) {
	userDataDir := t.TempDir()
	writeSeededBookmarksForTest(t, userDataDir, []interface{}{
		map[string]interface{}{"id": "4", "guid": "g-1", "type": "url", "name": "Google", "url": "https://www.google.com/"},
		map[string]interface{}{"id": "5", "guid": "g-2", "type": "url", "name": "MyCustom", "url": "https://custom.example/"},
		map[string]interface{}{"id": "6", "guid": "g-3", "type": "url", "name": "Google", "url": "https://www.google.com/"},
		map[string]interface{}{"id": "7", "guid": "g-4", "type": "url", "name": "Google", "url": "https://www.google.com/"},
	})

	if err := EnsureDefaultBookmarks(userDataDir, []config.BrowserBookmark{
		{Name: "Google", URL: "https://www.google.com"},
	}); err != nil {
		t.Fatalf("EnsureDefaultBookmarks error = %v", err)
	}

	root := readBookmarkRootForTest(t, userDataDir)
	if gotChecksum, _ := root["checksum"].(string); gotChecksum != "" {
		t.Fatalf("checksum = %q, want empty", gotChecksum)
	}
	bar := root["roots"].(map[string]interface{})["bookmark_bar"].(map[string]interface{})
	children := bar["children"].([]interface{})
	if len(children) != 2 {
		t.Fatalf("children len = %d, want 2 (1 Google + 1 MyCustom): %#v", len(children), children)
	}
	first := children[0].(map[string]interface{})
	second := children[1].(map[string]interface{})
	if first["guid"] != "g-1" || first["url"] != "https://www.google.com/" {
		t.Fatalf("unexpected first bookmark: %#v", first)
	}
	if second["name"] != "MyCustom" || second["url"] != "https://custom.example/" {
		t.Fatalf("unexpected custom bookmark: %#v", second)
	}
	if _, unique := collectAllGUIDsForTest(root); !unique {
		t.Fatalf("expected all GUIDs to be unique")
	}

	// Second call must be a no-op (preserve file bytes/mtime).
	before, _ := os.ReadFile(filepath.Join(userDataDir, "Default", "Bookmarks"))
	if err := EnsureDefaultBookmarks(userDataDir, []config.BrowserBookmark{
		{Name: "Google", URL: "https://www.google.com"},
	}); err != nil {
		t.Fatalf("second EnsureDefaultBookmarks error = %v", err)
	}
	after, _ := os.ReadFile(filepath.Join(userDataDir, "Default", "Bookmarks"))
	if string(before) != string(after) {
		t.Fatalf("second EnsureDefaultBookmarks should not rewrite unchanged bookmarks")
	}
}

func TestReplaceBookmarkURLMatchingDeduplicatesMultipleLegacyEntriesAndPreservesGUID(t *testing.T) {
	userDataDir := t.TempDir()
	newURL := "https://fingerprint.horizon2nd.com/"
	writeSeededBookmarksForTest(t, userDataDir, []interface{}{
		map[string]interface{}{"id": "4", "guid": "legacy-guid-1", "type": "url", "name": "指纹检测", "url": "file:///C:/Tools/Google/Chrome/data/fingerprint-check/p1/index.html?profileId=p1"},
		map[string]interface{}{"id": "5", "guid": "keep-other", "type": "url", "name": "Gmail", "url": "https://mail.google.com/"},
		map[string]interface{}{"id": "6", "guid": "legacy-guid-2", "type": "url", "name": "Fingerprint", "url": "file:///F:/Tools/Google/Chrome/data/fingerprint-check/p1/index.html?profileId=p1"},
		map[string]interface{}{"id": "7", "guid": "legacy-guid-3", "type": "url", "name": "指纹检测", "url": "file:///D:/Tools/AntBrowser/data/fingerprint-check/p1/index.html?profileId=p1"},
	})

	changed, err := ReplaceBookmarkURLMatching(userDataDir, newURL, func(candidate string) bool {
		return strings.Contains(strings.ToLower(candidate), "/fingerprint-check/")
	})
	if err != nil || !changed {
		t.Fatalf("ReplaceBookmarkURLMatching = (%v, %v), want (true, nil)", changed, err)
	}

	root := readBookmarkRootForTest(t, userDataDir)
	if gotChecksum, _ := root["checksum"].(string); gotChecksum != "" {
		t.Fatalf("checksum = %q, want empty", gotChecksum)
	}
	bar := root["roots"].(map[string]interface{})["bookmark_bar"].(map[string]interface{})
	children := bar["children"].([]interface{})
	if len(children) != 2 {
		t.Fatalf("children len = %d, want 2: %#v", len(children), children)
	}
	first := children[0].(map[string]interface{})
	if first["guid"] != "legacy-guid-1" || first["url"] != newURL {
		t.Fatalf("first migrated bookmark = %#v, want guid=legacy-guid-1 url=%s", first, newURL)
	}
	if _, unique := collectAllGUIDsForTest(root); !unique {
		t.Fatalf("expected all GUIDs to be unique")
	}
}

func TestReplaceBookmarkURLMatchingDeletesLegacyWhenTargetAlreadyExists(t *testing.T) {
	userDataDir := t.TempDir()
	newURL := "https://fingerprint.horizon2nd.com/"
	writeSeededBookmarksForTest(t, userDataDir, []interface{}{
		map[string]interface{}{"id": "4", "guid": "legacy-guid-1", "type": "url", "name": "指纹检测", "url": "file:///D:/Tools/AntBrowser/data/fingerprint-check/p1/index.html?profileId=p1"},
		map[string]interface{}{"id": "5", "guid": "target-guid", "type": "url", "name": "指纹检测", "url": "https://fingerprint.horizon2nd.com"},
	})

	changed, err := ReplaceBookmarkURLMatching(userDataDir, newURL, func(candidate string) bool {
		return strings.Contains(strings.ToLower(candidate), "/fingerprint-check/")
	})
	if err != nil || !changed {
		t.Fatalf("ReplaceBookmarkURLMatching = (%v, %v), want (true, nil)", changed, err)
	}

	root := readBookmarkRootForTest(t, userDataDir)
	bar := root["roots"].(map[string]interface{})["bookmark_bar"].(map[string]interface{})
	children := bar["children"].([]interface{})
	if len(children) != 1 {
		t.Fatalf("children len = %d, want 1: %#v", len(children), children)
	}
	only := children[0].(map[string]interface{})
	if only["guid"] != "target-guid" {
		t.Fatalf("expected existing target bookmark to be preserved, got %#v", only)
	}
	if _, unique := collectAllGUIDsForTest(root); !unique {
		t.Fatalf("expected all GUIDs to be unique")
	}
}

func TestBookmarkWritesClearLocalEncryptedCachesAndPreserveAccountFiles(t *testing.T) {
	userDataDir := t.TempDir()
	profileDir := filepath.Join(userDataDir, "Default")
	writeSeededBookmarksForTest(t, userDataDir, []interface{}{
		map[string]interface{}{"id": "4", "guid": "g-legacy", "type": "url", "name": "指纹检测", "url": "file:///D:/Tools/AntBrowser/data/fingerprint-check/p1/index.html?profileId=p1"},
		map[string]interface{}{"id": "5", "guid": "g-google", "type": "url", "name": "Google", "url": "https://www.google.com/"},
	})
	seedCacheFiles := func() {
		for _, name := range append([]string{"AccountBookmarks", "EncryptedAccountBookmarks2"}, localEncryptedBookmarkCacheFiles...) {
			if err := os.WriteFile(filepath.Join(profileDir, name), []byte("dummy-"+name), 0644); err != nil {
				t.Fatal(err)
			}
		}
	}
	assertCachesClearedAccountKept := func(stage string) {
		for _, name := range localEncryptedBookmarkCacheFiles {
			if _, err := os.Stat(filepath.Join(profileDir, name)); !os.IsNotExist(err) {
				t.Fatalf("%s: expected %s to be removed, err=%v", stage, name, err)
			}
		}
		for _, name := range []string{"AccountBookmarks", "EncryptedAccountBookmarks2"} {
			if _, err := os.Stat(filepath.Join(profileDir, name)); err != nil {
				t.Fatalf("%s: expected %s to be preserved, err=%v", stage, name, err)
			}
		}
	}

	seedCacheFiles()
	changed, err := ReplaceBookmarkMatching(
		userDataDir,
		"https://fingerprint.horizon2nd.com/",
		"TokenT Fingerprint",
		func(candidate string) bool { return strings.Contains(strings.ToLower(candidate), "/fingerprint-check/") },
		func(name string) bool { return name == "指纹检测" },
	)
	if err != nil || !changed {
		t.Fatalf("ReplaceBookmarkMatching = (%v, %v), want (true, nil)", changed, err)
	}
	assertCachesClearedAccountKept("ReplaceBookmarkMatching")

	seedCacheFiles()
	if err := EnsureDefaultBookmarks(userDataDir, []config.BrowserBookmark{
		{Name: "Gmail", URL: "https://mail.google.com/"},
	}); err != nil {
		t.Fatalf("EnsureDefaultBookmarks error = %v", err)
	}
	assertCachesClearedAccountKept("EnsureDefaultBookmarks")
}

func TestReplaceBookmarkMatchingRenamesLegacyCheckEntriesWithoutOverwritingCustomName(t *testing.T) {
	userDataDir := t.TempDir()
	newURL := "https://fingerprint.horizon2nd.com/"
	shouldRename := func(name string) bool {
		switch strings.ToLower(strings.TrimSpace(name)) {
		case "", "指纹检测", "环境体检", "fingerprint", "fingerprint check", "tokent fingerprint":
			return true
		default:
			return false
		}
	}

	// Case 1: 3 legacy URLs collapse into 1 renamed TokenT Fingerprint preserving first GUID.
	writeSeededBookmarksForTest(t, userDataDir, []interface{}{
		map[string]interface{}{"id": "4", "guid": "g-1", "type": "url", "name": "指纹检测", "url": "file:///C:/Tools/data/fingerprint-check/p1/index.html?profileId=p1"},
		map[string]interface{}{"id": "5", "guid": "g-2", "type": "url", "name": "Fingerprint", "url": "file:///F:/Tools/data/fingerprint-check/p1/index.html?profileId=p1"},
		map[string]interface{}{"id": "6", "guid": "g-3", "type": "url", "name": "指纹检测", "url": "file:///D:/Tools/data/fingerprint-check/p1/index.html?profileId=p1"},
	})
	changed, err := ReplaceBookmarkMatching(userDataDir, newURL, "TokenT Fingerprint", func(c string) bool {
		return strings.Contains(strings.ToLower(c), "/fingerprint-check/")
	}, shouldRename)
	if err != nil || !changed {
		t.Fatalf("case1 ReplaceBookmarkMatching = (%v, %v)", changed, err)
	}
	children := readBookmarkRootForTest(t, userDataDir)["roots"].(map[string]interface{})["bookmark_bar"].(map[string]interface{})["children"].([]interface{})
	if len(children) != 1 || children[0].(map[string]interface{})["name"] != "TokenT Fingerprint" || children[0].(map[string]interface{})["guid"] != "g-1" {
		t.Fatalf("case1 unexpected children: %#v", children)
	}

	// Case 2: Existing target URL with legacy Chinese name is renamed to TokenT Fingerprint.
	writeSeededBookmarksForTest(t, userDataDir, []interface{}{
		map[string]interface{}{"id": "4", "guid": "g-target", "type": "url", "name": "指纹检测", "url": newURL},
	})
	changed, err = ReplaceBookmarkMatching(userDataDir, newURL, "TokenT Fingerprint", func(c string) bool {
		return strings.Contains(strings.ToLower(c), "/fingerprint-check/")
	}, shouldRename)
	if err != nil || !changed {
		t.Fatalf("case2 ReplaceBookmarkMatching = (%v, %v)", changed, err)
	}
	children = readBookmarkRootForTest(t, userDataDir)["roots"].(map[string]interface{})["bookmark_bar"].(map[string]interface{})["children"].([]interface{})
	if len(children) != 1 || children[0].(map[string]interface{})["name"] != "TokenT Fingerprint" {
		t.Fatalf("case2 unexpected children: %#v", children)
	}

	// Case 3: Custom user bookmark name on target URL is preserved.
	writeSeededBookmarksForTest(t, userDataDir, []interface{}{
		map[string]interface{}{"id": "4", "guid": "g-custom", "type": "url", "name": "My Audit", "url": newURL},
	})
	changed, err = ReplaceBookmarkMatching(userDataDir, newURL, "TokenT Fingerprint", func(c string) bool {
		return strings.Contains(strings.ToLower(c), "/fingerprint-check/")
	}, shouldRename)
	if err != nil || changed {
		t.Fatalf("case3 expected no change for custom name, got (%v, %v)", changed, err)
	}
	children = readBookmarkRootForTest(t, userDataDir)["roots"].(map[string]interface{})["bookmark_bar"].(map[string]interface{})["children"].([]interface{})
	if children[0].(map[string]interface{})["name"] != "My Audit" {
		t.Fatalf("case3 custom name overwritten: %#v", children)
	}

	// Case 4: Custom user bookmark name on legacy URL is preserved while URL migrates.
	writeSeededBookmarksForTest(t, userDataDir, []interface{}{
		map[string]interface{}{"id": "4", "guid": "g-legacy-custom", "type": "url", "name": "My Audit", "url": "file:///D:/Tools/data/fingerprint-check/p1/index.html?profileId=p1"},
	})
	changed, err = ReplaceBookmarkMatching(userDataDir, newURL, "TokenT Fingerprint", func(c string) bool {
		return strings.Contains(strings.ToLower(c), "/fingerprint-check/")
	}, shouldRename)
	if err != nil || !changed {
		t.Fatalf("case4 ReplaceBookmarkMatching = (%v, %v), want (true, nil)", changed, err)
	}
	children = readBookmarkRootForTest(t, userDataDir)["roots"].(map[string]interface{})["bookmark_bar"].(map[string]interface{})["children"].([]interface{})
	if len(children) != 1 || children[0].(map[string]interface{})["url"] != newURL || children[0].(map[string]interface{})["name"] != "My Audit" {
		t.Fatalf("case4 unexpected children: %#v", children)
	}
}
