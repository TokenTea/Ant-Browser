package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"strings"
	"testing"
	"time"
)

func TestBookmarkListDoesNotPersistFingerprintCheck(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = &config.Config{}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	list := app.BookmarkList()
	for _, item := range list {
		if item.URL == fingerprintCheckBookmarkURL {
			t.Fatalf("bookmark list unexpectedly contains fingerprint check: %#v", list)
		}
	}
}

func TestBookmarkSaveOmitsFingerprintCheck(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = &config.Config{}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)

	if err := app.BookmarkSave([]BrowserBookmark{{Name: "Google", URL: "https://www.google.com/"}}); err != nil {
		t.Fatalf("BookmarkSave() error = %v", err)
	}
	list := app.BookmarkList()
	for _, item := range list {
		if item.URL == fingerprintCheckBookmarkURL {
			t.Fatalf("bookmark list unexpectedly contains fingerprint check: %#v", list)
		}
	}
}

func TestBookmarkSavePreservesExplicitFingerprintCheck(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = &config.Config{}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)

	if err := app.BookmarkSave([]BrowserBookmark{{Name: "指纹检测", URL: fingerprintCheckBookmarkURL, OpenOnStart: true}}); err != nil {
		t.Fatalf("BookmarkSave() error = %v", err)
	}
	list := app.BookmarkList()
	if len(list) != 1 || list[0].URL != fingerprintCheckBookmarkURL {
		t.Fatalf("bookmark list = %#v, want explicit fingerprint check bookmark", list)
	}
}

func TestBookmarkListPreservesExplicitlyEmptySQLiteList(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = &config.Config{}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	app.browserMgr.BookmarkDAO = emptyBookmarkDAO{}
	if list := app.BookmarkList(); len(list) != 0 {
		t.Fatalf("BookmarkList() = %#v, want explicit empty list", list)
	}
}

type emptyBookmarkDAO struct{}

func (emptyBookmarkDAO) List() ([]config.BrowserBookmark, error) {
	return []config.BrowserBookmark{}, nil
}
func (emptyBookmarkDAO) ReplaceAll([]config.BrowserBookmark) error { return nil }

// 本仓库不强制保留指纹检测书签（见 1.10.0 书签策略），删除后的书签不得被重新补回。
func TestBookmarkSaveDoesNotRestoreDeletedBookmark(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = &config.Config{}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)

	if err := app.BookmarkSave([]BrowserBookmark{
		{Name: "Ping0", URL: "https://ping0.cc/"},
		{Name: "Google", URL: "https://www.google.com/"},
	}); err != nil {
		t.Fatalf("initial BookmarkSave() error = %v", err)
	}
	if err := app.BookmarkSave([]BrowserBookmark{{Name: "Google", URL: "https://www.google.com/"}}); err != nil {
		t.Fatalf("updated BookmarkSave() error = %v", err)
	}

	list := app.BookmarkList()
	if len(list) != 1 || list[0].URL != "https://www.google.com/" {
		t.Fatalf("bookmarks after deletion = %#v, want Google only", list)
	}
}
func TestResolveFingerprintCheckStartURLs(t *testing.T) {
	app := NewApp(t.TempDir())
	app.browserMgr = browser.NewManager(nil, app.appRoot)
	app.browserMgr.Profiles["profile-123"] = &browser.Profile{ProfileId: "profile-123"}

	urls := app.resolveFingerprintCheckStartURLs("profile-123", []string{"https://example.com", fingerprintCheckBookmarkURL})
	if len(urls) != 2 {
		t.Fatalf("urls len = %d", len(urls))
	}
	if urls[0] != "https://example.com" {
		t.Fatalf("first url = %q", urls[0])
	}
	if !strings.HasPrefix(urls[1], "https://") || !strings.Contains(urls[1], "#ctx=") {
		t.Fatalf("fingerprint url = %q, want https URL with #ctx=", urls[1])
	}
}

func TestResolveFingerprintCheckStartURLsWithProfileDoesNotRelockManager(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = &config.Config{}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	profile := &browser.Profile{
		ProfileId:   "profile-locked",
		ProxyId:     "__direct__",
		ProxyConfig: "direct://",
	}
	app.browserMgr.Profiles[profile.ProfileId] = profile

	done := make(chan []string, 1)
	app.browserMgr.Mutex.Lock()
	go func() {
		expectedArgs := app.buildFingerprintCheckExpectedArgs(profile.ProfileId, profile.CoreId, profile.FingerprintArgs, profile.LaunchArgs)
		done <- app.resolveFingerprintCheckStartURLsForExpectedArgsAndProfile(profile.ProfileId, expectedArgs, profile, []string{fingerprintCheckBookmarkURL})
	}()

	select {
	case urls := <-done:
		app.browserMgr.Mutex.Unlock()
		if len(urls) != 1 || !strings.HasPrefix(urls[0], "https://") || !strings.Contains(urls[0], "#ctx=") {
			t.Fatalf("urls = %#v, want fingerprint https URL with #ctx=", urls)
		}
	case <-time.After(time.Second):
		app.browserMgr.Mutex.Unlock()
		t.Fatalf("resolve fingerprint start URLs deadlocked while manager mutex was held")
	}
}

func TestRuntimeBookmarksForProfileMapsLegacyToHTTPSURL(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = &config.Config{}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	app.browserMgr.Profiles["profile-123"] = &browser.Profile{ProfileId: "profile-123"}

	bookmarks, fingerprintURL, err := app.runtimeBookmarksForProfile("profile-123", []BrowserBookmark{
		{Name: "检测", URL: fingerprintCheckBookmarkURL},
		{Name: "Ping0", URL: "https://ping0.cc/"},
	})
	if err != nil {
		t.Fatalf("runtimeBookmarksForProfile error = %v", err)
	}
	if !strings.HasPrefix(fingerprintURL, "https://") || strings.Contains(fingerprintURL, "#ctx=") {
		t.Fatalf("fingerprintURL = %q, want stable https URL without fragment", fingerprintURL)
	}
	if len(bookmarks) != 2 || bookmarks[0].URL != fingerprintURL || bookmarks[1].URL != "https://ping0.cc/" {
		t.Fatalf("bookmarks = %#v, fingerprintURL = %q", bookmarks, fingerprintURL)
	}
}

func TestRuntimeBookmarksForProfileMigratesLegacyLocalFileBookmark(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = &config.Config{}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)

	legacyFile := "file:///D:/Tools/AntBrowser/data/fingerprint-check/p1/index.html?profileId=p1"
	bookmarks, targetURL, err := app.runtimeBookmarksForProfile("p1", []BrowserBookmark{
		{Name: "指纹检测", URL: legacyFile},
		{Name: "My Audit", URL: targetURLPlaceholder(app)},
	})
	if err != nil {
		t.Fatalf("runtimeBookmarksForProfile error = %v", err)
	}
	if len(bookmarks) != 2 || bookmarks[0].URL != targetURL || !strings.HasPrefix(targetURL, "https://") {
		t.Fatalf("bookmarks = %#v, targetURL = %q", bookmarks, targetURL)
	}
	if bookmarks[0].Name != "TokenT Fingerprint" {
		t.Fatalf("migrated bookmark name = %q, want TokenT Fingerprint", bookmarks[0].Name)
	}
	if bookmarks[1].Name != "My Audit" {
		t.Fatalf("custom bookmark name overwritten: %q", bookmarks[1].Name)
	}
	if !isBackupSkippedAppDataTopDir("fingerprint-check") {
		t.Fatalf("expected fingerprint-check directory to be skipped in backups")
	}
}

func targetURLPlaceholder(app *App) string {
	return app.resolvedFingerprintCheckURL()
}
