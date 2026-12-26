package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/database"
	"path/filepath"
	"sync"
	"testing"
)

func TestMigrateToSQLiteFiltersDeletedDefaultBookmarks(t *testing.T) {
	root := t.TempDir()
	db, err := database.NewDB(filepath.Join(root, "app.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.Migrate(); err != nil {
		t.Fatal(err)
	}

	bookmarkDAO := browser.NewSQLiteBookmarkDAO(db.GetConn())
	if err := bookmarkDAO.ReplaceAll([]config.BrowserBookmark{{Name: "Ping0", URL: "https://ping0.cc/"}}); err != nil {
		t.Fatal(err)
	}
	if err := bookmarkDAO.ReplaceAll(nil); err != nil {
		t.Fatal(err)
	}

	app := NewApp(root)
	app.db = db
	app.config = config.DefaultConfig()
	app.config.Browser.DefaultBookmarks = nil
	app.config.Browser.DeletedBookmarkURLs = []string{"https://www.google.com/"}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	app.browserMgr.CoreDAO = browser.NewSQLiteCoreDAO(db.GetConn())
	app.browserMgr.ProxyDAO = browser.NewSQLiteProxyDAO(db.GetConn())
	app.browserMgr.ProfileDAO = browser.NewSQLiteProfileDAO(db.GetConn())
	app.browserMgr.BookmarkDAO = bookmarkDAO

	app.migrateToSQLite()
	bookmarks, err := bookmarkDAO.List()
	if err != nil {
		t.Fatal(err)
	}
	if containsBookmarkURL(bookmarks, "https://www.google.com/") {
		t.Fatalf("config-deleted default bookmark was initialized: %#v", bookmarks)
	}
	if containsBookmarkURL(bookmarks, "https://ping0.cc/") {
		t.Fatalf("SQLite-deleted default bookmark was initialized: %#v", bookmarks)
	}
	if containsBookmarkURL(bookmarks, fingerprintCheckBookmarkURL) {
		t.Fatalf("fingerprint bookmark must not be forced after merge: %#v", bookmarks)
	}

	deletedURLs, err := bookmarkDAO.DeletedURLs()
	if err != nil {
		t.Fatal(err)
	}
	if len(deletedURLs) != 2 || !containsStringValue(deletedURLs, "https://ping0.cc/") || !containsStringValue(deletedURLs, "https://www.google.com/") {
		t.Fatalf("deletion markers after migration = %#v", deletedURLs)
	}
}

func TestBookmarkSaveAllowsVerificationBookmarksToBeRemovedAndReset(t *testing.T) {
	root := t.TempDir()
	app := NewApp(root)
	app.config = config.DefaultConfig()
	app.config.Browser.DefaultBookmarks = append([]config.BrowserBookmark{}, defaultBookmarkList...)
	app.browserMgr = browser.NewManager(app.config, app.appRoot)

	if err := app.BookmarkSave([]BrowserBookmark{{Name: "Google", URL: "https://www.google.com/"}}); err != nil {
		t.Fatal(err)
	}
	for _, removedURL := range []string{
		"https://www.youtube.com/",
		"https://claude.ai/",
	} {
		if containsBookmarkURL(app.BookmarkList(), removedURL) {
			t.Fatalf("removed bookmark %q was automatically restored: %#v", removedURL, app.BookmarkList())
		}
	}

	savedConfig, err := config.Load(filepath.Join(root, "config.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	restartedApp := NewApp(root)
	restartedApp.config = savedConfig
	restartedApp.browserMgr = browser.NewManager(savedConfig, restartedApp.appRoot)
	if containsBookmarkURL(restartedApp.BookmarkList(), "https://www.youtube.com/") {
		t.Fatal("removed bookmark returned after config reload")
	}

	if err := restartedApp.BookmarkReset(); err != nil {
		t.Fatal(err)
	}
	if !containsBookmarkURL(restartedApp.BookmarkList(), "https://www.youtube.com/") {
		t.Fatal("reset did not restore the default bookmark")
	}
	savedAfterReset, err := config.Load(filepath.Join(root, "config.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if len(savedAfterReset.Browser.DeletedBookmarkURLs) != 0 {
		t.Fatalf("deletion markers after reset = %#v, want none", savedAfterReset.Browser.DeletedBookmarkURLs)
	}
}

func containsStringValue(values []string, expected string) bool {
	for _, value := range values {
		if value == expected {
			return true
		}
	}
	return false
}

func TestBookmarkSyncToProfilesConcurrentProfileMutationHasNoRace(t *testing.T) {
	root := t.TempDir()
	app := NewApp(root)
	app.config = config.DefaultConfig()
	app.config.Browser.UserDataRoot = filepath.Join(root, "data")
	app.config.Browser.DefaultBookmarks = []BrowserBookmark{
		{Name: "Google", URL: "https://www.google.com/"},
	}
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	profile := &browser.Profile{
		ProfileId:       "p-race",
		ProfileName:     "Race Profile",
		UserDataDir:     "p-race",
		FingerprintArgs: []string{"--fingerprint=12345"},
		LaunchArgs:      []string{"--lang=en-US"},
	}
	app.browserMgr.Profiles[profile.ProfileId] = profile

	stop := make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; ; i++ {
			select {
			case <-stop:
				return
			default:
			}
			app.browserMgr.Mutex.Lock()
			if i%2 == 0 {
				profile.ProfileName = "Updated A"
				profile.LaunchArgs = []string{"--lang=en-US", "--window-size=1280,800"}
			} else {
				profile.ProfileName = "Updated B"
				profile.LaunchArgs = []string{"--lang=ja-JP"}
			}
			app.browserMgr.Mutex.Unlock()
		}
	}()

	for i := 0; i < 15; i++ {
		res := app.BookmarkSyncToProfiles()
		if res.Failed > 0 {
			close(stop)
			wg.Wait()
			t.Fatalf("BookmarkSyncToProfiles failed: %+v", res)
		}
	}
	close(stop)
	wg.Wait()
}
