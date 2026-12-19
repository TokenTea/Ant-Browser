package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/database"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
)

func TestBackupMergeDatabaseAcceptsSourceWithoutVirtualProxyGroupTable(t *testing.T) {
	root := t.TempDir()
	targetDB, err := database.NewDB(filepath.Join(root, "target.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = targetDB.Close() })
	if err := targetDB.Migrate(); err != nil {
		t.Fatal(err)
	}

	sourceDB, err := database.NewDB(filepath.Join(root, "old.db"))
	if err != nil {
		t.Fatal(err)
	}
	if err := sourceDB.Migrate(); err != nil {
		_ = sourceDB.Close()
		t.Fatal(err)
	}
	if _, err := sourceDB.GetConn().Exec(`DROP TABLE browser_proxy_virtual_groups`); err != nil {
		_ = sourceDB.Close()
		t.Fatal(err)
	}
	if _, err := sourceDB.GetConn().Exec(`INSERT INTO browser_proxies (proxy_id, proxy_name, proxy_config)
VALUES ('old-proxy', 'Old Proxy', 'http://127.0.0.1:8080')`); err != nil {
		_ = sourceDB.Close()
		t.Fatal(err)
	}
	sourcePath := filepath.Join(root, "old.db")
	if err := sourceDB.Close(); err != nil {
		t.Fatal(err)
	}

	app := NewApp(root)
	app.db = targetDB
	if _, err := app.backupMergeDatabaseFromSource(sourcePath, nil, &backupMergeStats{}); err != nil {
		t.Fatalf("old database without virtual groups failed: %v", err)
	}
	var count int
	if err := targetDB.GetConn().QueryRow(`SELECT COUNT(*) FROM browser_proxies WHERE proxy_id = 'old-proxy'`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("old proxy count = %d, want 1", count)
	}
}

func TestBackupMergeDatabasePreservesExtendedFieldsAndNormalizesPaths(t *testing.T) {
	root := t.TempDir()
	targetPath := filepath.Join(root, "target.db")
	sourcePath := filepath.Join(root, "source.db")

	targetDB, err := database.NewDB(targetPath)
	if err != nil {
		t.Fatal(err)
	}
	defer targetDB.Close()
	if err := targetDB.Migrate(); err != nil {
		t.Fatal(err)
	}

	sourceDB, err := database.NewDB(sourcePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := sourceDB.Migrate(); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if _, err := sourceDB.GetConn().Exec(`INSERT INTO browser_cores (core_id, core_name, core_path, is_default, sort_order, created_at)
VALUES ('core-source', 'Source Core', 'C:\\old\\chrome\\core-source', 0, 1, '2026-08-24T00:00:00Z')`); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if _, err := sourceDB.GetConn().Exec(`INSERT INTO browser_proxies (
proxy_id, proxy_name, proxy_config, preferred_kernel, dns_servers, group_name,
source_id, source_url, source_name_prefix, source_auto_refresh, source_refresh_interval_m,
source_last_refresh_at, last_latency_ms, last_test_ok, last_tested_at, last_ip_health_json,
sort_order, created_at
) VALUES (
'proxy-source', 'Source Proxy', 'socks5://127.0.0.1:1080', 'sing-box', '1.1.1.1', 'source-group',
'source-1', 'https://example.com/proxies', 'Source', 1, 30,
'2026-08-24T00:01:00Z', 123, 1, '2026-08-24T00:02:00Z', '{"ok":true}',
2, '2026-08-24T00:00:00Z'
)`); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if _, err := sourceDB.GetConn().Exec(`INSERT INTO browser_profiles (
profile_id, profile_name, user_data_dir, core_id, fingerprint_args, proxy_id, proxy_config,
proxy_mode, proxy_group_name, proxy_bind_source_id, proxy_bind_source_url, proxy_bind_name, proxy_bind_updated_at,
memory_limit_mb, launch_args, tags, keywords, group_id, created_at, updated_at,
restore_last_session, deleted_at
) VALUES (
'profile-source', 'Source Profile', 'C:\\old\\profiles\\profile-source', 'core-source', '["--flag"]',
'proxy-source', 'socks5://127.0.0.1:1080', 'fixed', '', 'source-1', 'https://example.com/proxies', 'Source Proxy',
'2026-08-24T00:03:00Z', 512, '["--headless"]', '["tag"]', '["keyword"]', 'group-source',
'2026-08-24T00:00:00Z', '2026-08-24T00:04:00Z', 'never', '2026-08-24T00:05:00Z'
)`); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if _, err := sourceDB.GetConn().Exec(`INSERT INTO browser_profiles (
profile_id, profile_name, user_data_dir, proxy_mode, proxy_group_name, created_at, updated_at
) VALUES ('profile-dynamic-source', 'Dynamic Profile', 'profile-dynamic-source', 'dynamic', 'mobile', '2026-08-24T00:00:00Z', '2026-08-24T00:00:00Z')`); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if err := sourceDB.Close(); err != nil {
		t.Fatal(err)
	}

	incoming := config.DefaultConfig()
	incoming.Browser.Cores = []config.BrowserCore{{
		CoreId:   "core-source",
		CorePath: filepath.Join("chrome", "external", "core-source"),
	}}
	incoming.Browser.Profiles = []config.BrowserProfileConfig{{
		ProfileId:   "profile-source",
		UserDataDir: "profile-source",
	}, {
		ProfileId:   "profile-dynamic-source",
		UserDataDir: "profile-dynamic-source",
	}}
	app := NewApp(root)
	app.db = targetDB
	stats := &backupMergeStats{}
	if _, err := app.backupMergeDatabaseFromSource(sourcePath, incoming, stats); err != nil {
		t.Fatal(err)
	}

	var preferredKernel, sourceID, sourceURL string
	var latency int64
	var testOK int
	if err := targetDB.GetConn().QueryRow(`SELECT preferred_kernel, source_id, source_url, last_latency_ms, last_test_ok
FROM browser_proxies WHERE proxy_id = 'proxy-source'`).Scan(&preferredKernel, &sourceID, &sourceURL, &latency, &testOK); err != nil {
		t.Fatal(err)
	}
	if preferredKernel != "sing-box" || sourceID != "source-1" || sourceURL != "https://example.com/proxies" || latency != 123 || testOK != 1 {
		t.Fatalf("proxy extended fields were not preserved: kernel=%q sourceID=%q sourceURL=%q latency=%d testOK=%d", preferredKernel, sourceID, sourceURL, latency, testOK)
	}

	var proxyMode, proxyGroupName, bindSourceID, bindSourceURL, bindName, bindUpdatedAt, groupID, restoreLastSession, deletedAt string
	var memoryLimit int
	if err := targetDB.GetConn().QueryRow(`SELECT proxy_mode, proxy_group_name, proxy_bind_source_id, proxy_bind_source_url, proxy_bind_name, proxy_bind_updated_at,
memory_limit_mb, group_id, restore_last_session, deleted_at
FROM browser_profiles WHERE profile_id = 'profile-source'`).Scan(
		&proxyMode, &proxyGroupName, &bindSourceID, &bindSourceURL, &bindName, &bindUpdatedAt, &memoryLimit, &groupID, &restoreLastSession, &deletedAt,
	); err != nil {
		t.Fatal(err)
	}
	if proxyMode != "fixed" || proxyGroupName != "" || bindSourceID != "source-1" || bindSourceURL != "https://example.com/proxies" || bindName != "Source Proxy" || bindUpdatedAt != "2026-08-24T00:03:00Z" || memoryLimit != 512 || groupID != "group-source" || restoreLastSession != "never" || deletedAt != "2026-08-24T00:05:00Z" {
		t.Fatalf("profile extended fields were not preserved: proxyMode=%q proxyGroup=%q sourceID=%q sourceURL=%q name=%q updated=%q memory=%d group=%q restore=%q deleted=%q", proxyMode, proxyGroupName, bindSourceID, bindSourceURL, bindName, bindUpdatedAt, memoryLimit, groupID, restoreLastSession, deletedAt)
	}
	var dynamicMode, dynamicGroup string
	if err := targetDB.GetConn().QueryRow(`SELECT proxy_mode, proxy_group_name FROM browser_profiles WHERE profile_id = 'profile-dynamic-source'`).Scan(&dynamicMode, &dynamicGroup); err != nil {
		t.Fatal(err)
	}
	if dynamicMode != "dynamic" || dynamicGroup != "mobile" {
		t.Fatalf("dynamic proxy selection was not preserved: mode=%q group=%q", dynamicMode, dynamicGroup)
	}

	var corePath, userDataDir string
	if err := targetDB.GetConn().QueryRow(`SELECT core_path FROM browser_cores WHERE core_id = 'core-source'`).Scan(&corePath); err != nil {
		t.Fatal(err)
	}
	if err := targetDB.GetConn().QueryRow(`SELECT user_data_dir FROM browser_profiles WHERE profile_id = 'profile-source'`).Scan(&userDataDir); err != nil {
		t.Fatal(err)
	}
	if corePath != filepath.Join("chrome", "external", "core-source") || userDataDir != "profile-source" {
		t.Fatalf("imported paths were not normalized: core=%q profile=%q", corePath, userDataDir)
	}
}

func TestBackupMergeDatabaseDetachesSourceConnection(t *testing.T) {
	root := t.TempDir()
	targetPath := filepath.Join(root, "target.db")
	sourcePath := filepath.Join(root, "source.db")

	targetDB, err := database.NewDB(targetPath)
	if err != nil {
		t.Fatal(err)
	}
	defer targetDB.Close()
	if err := targetDB.Migrate(); err != nil {
		t.Fatal(err)
	}

	sourceDB, err := database.NewDB(sourcePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := sourceDB.Migrate(); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if _, err := sourceDB.GetConn().Exec(`INSERT INTO browser_cores (core_id, core_name, core_path)
VALUES ('core-source', 'Source Core', 'chrome/external/core-source')`); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if err := sourceDB.Close(); err != nil {
		t.Fatal(err)
	}

	app := NewApp(root)
	app.db = targetDB
	if _, err := app.backupMergeDatabaseFromSource(sourcePath, nil, &backupMergeStats{}); err != nil {
		t.Fatal(err)
	}
	if _, err := app.backupMergeDatabaseFromSource(sourcePath, nil, &backupMergeStats{}); err != nil {
		t.Fatalf("second database merge failed after source detach: %v", err)
	}
}

func TestBackupMergeDatabaseDoesNotRestoreDeletedBookmarks(t *testing.T) {
	root := t.TempDir()
	targetDB, err := database.NewDB(filepath.Join(root, "target.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer targetDB.Close()
	if err := targetDB.Migrate(); err != nil {
		t.Fatal(err)
	}

	targetBookmarks := browser.NewSQLiteBookmarkDAO(targetDB.GetConn())
	deletedURL := "https://ping0.cc/"
	if err := targetBookmarks.ReplaceAll([]config.BrowserBookmark{{Name: "Ping0", URL: deletedURL}}); err != nil {
		t.Fatal(err)
	}
	if err := targetBookmarks.ReplaceAll(nil); err != nil {
		t.Fatal(err)
	}

	sourcePath := filepath.Join(root, "old-backup.db")
	sourceDB, err := database.NewDB(sourcePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := sourceDB.Migrate(); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if _, err := sourceDB.GetConn().Exec(`INSERT INTO browser_bookmarks (name, url, sort_order) VALUES
		('Ping0', ?, 0), ('New', 'https://new.example/', 1)`, deletedURL); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if err := sourceDB.Close(); err != nil {
		t.Fatal(err)
	}

	app := NewApp(root)
	app.db = targetDB
	for attempt := 0; attempt < 2; attempt++ {
		if _, err := app.backupMergeDatabaseFromSource(sourcePath, nil, &backupMergeStats{}); err != nil {
			t.Fatalf("backup merge attempt %d failed: %v", attempt+1, err)
		}
	}

	var deletedCount, newCount int
	if err := targetDB.GetConn().QueryRow(`SELECT COUNT(*) FROM browser_bookmarks WHERE lower(trim(url)) = lower(?)`, deletedURL).Scan(&deletedCount); err != nil {
		t.Fatal(err)
	}
	if err := targetDB.GetConn().QueryRow(`SELECT COUNT(*) FROM browser_bookmarks WHERE url = 'https://new.example/'`).Scan(&newCount); err != nil {
		t.Fatal(err)
	}
	if deletedCount != 0 || newCount != 1 {
		t.Fatalf("bookmark counts after repeated import: deleted=%d new=%d, want deleted=0 new=1", deletedCount, newCount)
	}
	deletedURLs, err := targetBookmarks.DeletedURLs()
	if err != nil {
		t.Fatal(err)
	}
	if len(deletedURLs) != 1 || deletedURLs[0] != deletedURL {
		t.Fatalf("deletion markers after import = %#v, want %q to remain authoritative", deletedURLs, deletedURL)
	}
}

func TestBackupMergeDatabaseHonorsConfigDeletionMarkers(t *testing.T) {
	root := t.TempDir()
	targetDB, err := database.NewDB(filepath.Join(root, "target.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer targetDB.Close()
	if err := targetDB.Migrate(); err != nil {
		t.Fatal(err)
	}

	sourcePath := filepath.Join(root, "source.db")
	sourceDB, err := database.NewDB(sourcePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := sourceDB.Migrate(); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if _, err := sourceDB.GetConn().Exec(`INSERT INTO browser_bookmarks (name, url, sort_order) VALUES
		('Ping0', 'https://ping0.cc/', 0), ('New', 'https://new.example/', 1)`); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if err := sourceDB.Close(); err != nil {
		t.Fatal(err)
	}

	app := NewApp(root)
	app.db = targetDB
	app.config = config.DefaultConfig()
	app.config.Browser.DeletedBookmarkURLs = []string{"https://ping0.cc/"}
	for attempt := 0; attempt < 2; attempt++ {
		if _, err := app.backupMergeDatabaseFromSource(sourcePath, nil, &backupMergeStats{}); err != nil {
			t.Fatalf("backup merge attempt %d failed: %v", attempt+1, err)
		}
	}

	var deletedCount, newCount int
	if err := targetDB.GetConn().QueryRow(`SELECT COUNT(*) FROM browser_bookmarks WHERE url = 'https://ping0.cc/'`).Scan(&deletedCount); err != nil {
		t.Fatal(err)
	}
	if err := targetDB.GetConn().QueryRow(`SELECT COUNT(*) FROM browser_bookmarks WHERE url = 'https://new.example/'`).Scan(&newCount); err != nil {
		t.Fatal(err)
	}
	if deletedCount != 0 || newCount != 1 {
		t.Fatalf("bookmark counts after repeated config-marked import: deleted=%d new=%d, want deleted=0 new=1", deletedCount, newCount)
	}
}

func TestBackupMergeDatabaseUsesBookmarkURLKeyRules(t *testing.T) {
	root := t.TempDir()
	targetDB, err := database.NewDB(filepath.Join(root, "target.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer targetDB.Close()
	if err := targetDB.Migrate(); err != nil {
		t.Fatal(err)
	}
	targetBookmarks := browser.NewSQLiteBookmarkDAO(targetDB.GetConn())
	if err := targetBookmarks.ReplaceAll([]config.BrowserBookmark{{
		Name: "Deleted",
		URL:  "https://EXAMPLE.com/Path?Query=One",
	}}); err != nil {
		t.Fatal(err)
	}
	if err := targetBookmarks.ReplaceAll(nil); err != nil {
		t.Fatal(err)
	}

	sourcePath := filepath.Join(root, "source.db")
	sourceDB, err := database.NewDB(sourcePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := sourceDB.Migrate(); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if _, err := sourceDB.GetConn().Exec(`INSERT INTO browser_bookmarks (name, url, sort_order) VALUES
		('Same host/path/query', 'https://example.com/Path?Query=One', 0),
		('Different path', 'https://example.com/path?Query=One', 1),
		('Different query', 'https://example.com/Path?query=One', 2)`); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if err := sourceDB.Close(); err != nil {
		t.Fatal(err)
	}

	app := NewApp(root)
	app.db = targetDB
	for attempt := 0; attempt < 2; attempt++ {
		if _, err := app.backupMergeDatabaseFromSource(sourcePath, nil, &backupMergeStats{}); err != nil {
			t.Fatalf("backup merge attempt %d failed: %v", attempt+1, err)
		}
	}

	bookmarks, err := targetBookmarks.List()
	if err != nil {
		t.Fatal(err)
	}
	if containsBookmarkURL(bookmarks, "https://example.com/Path?Query=One") {
		t.Fatalf("deleted bookmark was imported: %#v", bookmarks)
	}
	if countBookmarkURL(bookmarks, "https://example.com/path?Query=One") != 1 {
		t.Fatalf("different path bookmark count = %d, want 1: %#v", countBookmarkURL(bookmarks, "https://example.com/path?Query=One"), bookmarks)
	}
	if countBookmarkURL(bookmarks, "https://example.com/Path?query=One") != 1 {
		t.Fatalf("different query bookmark count = %d, want 1: %#v", countBookmarkURL(bookmarks, "https://example.com/Path?query=One"), bookmarks)
	}
	deletedURLs, err := targetBookmarks.DeletedURLs()
	if err != nil {
		t.Fatal(err)
	}
	if len(deletedURLs) != 1 || deletedURLs[0] != "https://example.com/Path?Query=One" {
		t.Fatalf("deletion markers = %#v, want the same host/path/query URL", deletedURLs)
	}
}

func countBookmarkURL(bookmarks []config.BrowserBookmark, expectedURL string) int {
	count := 0
	for _, bookmark := range bookmarks {
		if browser.NormalizeBookmarkURL(bookmark.URL) == browser.NormalizeBookmarkURL(expectedURL) {
			count++
		}
	}
	return count
}

func TestBackupMergeDatabaseSupportsLegacyProxyAndProfileTables(t *testing.T) {
	root := t.TempDir()
	targetPath := filepath.Join(root, "target.db")
	sourcePath := filepath.Join(root, "legacy-source.db")

	targetDB, err := database.NewDB(targetPath)
	if err != nil {
		t.Fatal(err)
	}
	defer targetDB.Close()
	if err := targetDB.Migrate(); err != nil {
		t.Fatal(err)
	}

	sourceDB, err := database.NewDB(sourcePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := sourceDB.Migrate(); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	legacyStatements := []string{
		`DROP TABLE browser_proxies`,
		`CREATE TABLE browser_proxies (
proxy_id TEXT PRIMARY KEY,
proxy_name TEXT NOT NULL,
proxy_config TEXT NOT NULL,
dns_servers TEXT NOT NULL DEFAULT '',
sort_order INTEGER NOT NULL DEFAULT 0,
created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`,
		`DROP TABLE browser_profiles`,
		`CREATE TABLE browser_profiles (
profile_id TEXT PRIMARY KEY,
profile_name TEXT NOT NULL,
user_data_dir TEXT NOT NULL DEFAULT '',
core_id TEXT NOT NULL DEFAULT '',
fingerprint_args TEXT NOT NULL DEFAULT '[]',
proxy_id TEXT NOT NULL DEFAULT '',
proxy_config TEXT NOT NULL DEFAULT '',
launch_args TEXT NOT NULL DEFAULT '[]',
tags TEXT NOT NULL DEFAULT '[]',
keywords TEXT NOT NULL DEFAULT '[]',
created_at DATETIME NOT NULL,
updated_at DATETIME NOT NULL
)`,
		`INSERT INTO browser_proxies (proxy_id, proxy_name, proxy_config) VALUES ('legacy-proxy', 'Legacy Proxy', 'http://127.0.0.1:8080')`,
		`INSERT INTO browser_profiles (profile_id, profile_name, user_data_dir, created_at, updated_at) VALUES ('legacy-profile', 'Legacy Profile', 'legacy-profile', '2026-08-24T00:00:00Z', '2026-08-24T00:00:00Z')`,
	}
	for _, statement := range legacyStatements {
		if _, err := sourceDB.GetConn().Exec(statement); err != nil {
			sourceDB.Close()
			t.Fatalf("legacy source setup failed: %v", err)
		}
	}
	if err := sourceDB.Close(); err != nil {
		t.Fatal(err)
	}

	app := NewApp(root)
	app.db = targetDB
	if _, err := app.backupMergeDatabaseFromSource(sourcePath, nil, &backupMergeStats{}); err != nil {
		t.Fatal(err)
	}

	var preferredKernel, bindSourceID string
	var memoryLimit int
	if err := targetDB.GetConn().QueryRow(`SELECT preferred_kernel FROM browser_proxies WHERE proxy_id = 'legacy-proxy'`).Scan(&preferredKernel); err != nil {
		t.Fatal(err)
	}
	if err := targetDB.GetConn().QueryRow(`SELECT proxy_bind_source_id, memory_limit_mb FROM browser_profiles WHERE profile_id = 'legacy-profile'`).Scan(&bindSourceID, &memoryLimit); err != nil {
		t.Fatal(err)
	}
	if preferredKernel != "" || bindSourceID != "" || memoryLimit != 0 {
		t.Fatalf("legacy defaults were not applied: kernel=%q bindSourceID=%q memory=%d", preferredKernel, bindSourceID, memoryLimit)
	}
}

func TestBackupMergeDatabaseRewritesChainHopsAndPinsRemappedProfileSeed(t *testing.T) {
	root := t.TempDir()
	targetPath := filepath.Join(root, "target.db")
	sourcePath := filepath.Join(root, "conflict-source.db")

	targetDB, err := database.NewDB(targetPath)
	if err != nil {
		t.Fatal(err)
	}
	defer targetDB.Close()
	if err := targetDB.Migrate(); err != nil {
		t.Fatal(err)
	}
	// Existing proxy and profile with conflicting IDs but different configs/paths
	if _, err := targetDB.GetConn().Exec(`INSERT INTO browser_proxies (proxy_id, proxy_name, proxy_config)
VALUES ('hop-1', 'Target Hop 1', 'socks5://10.0.0.1:1080')`); err != nil {
		t.Fatal(err)
	}
	if _, err := targetDB.GetConn().Exec(`INSERT INTO browser_profiles (profile_id, profile_name, user_data_dir, fingerprint_args, created_at, updated_at)
VALUES ('prof-1', 'Target Profile', 'target-prof-1', '["--fingerprint=111"]', '2026-08-24T00:00:00Z', '2026-08-24T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}

	sourceDB, err := database.NewDB(sourcePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := sourceDB.Migrate(); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if _, err := sourceDB.GetConn().Exec(`INSERT INTO browser_proxies (proxy_id, proxy_name, proxy_config) VALUES
('hop-1', 'Source Hop 1', 'http://10.0.0.2:8080'),
('hop-2', 'Source Hop 2', 'http://10.0.0.3:8080'),
('chain-1', 'Source Chain', 'chain://hop-1,hop-2')`); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if _, err := sourceDB.GetConn().Exec(`INSERT INTO browser_profiles (
profile_id, profile_name, user_data_dir, fingerprint_args, proxy_id, proxy_config, created_at, updated_at
) VALUES (
'prof-1', 'Source Profile', 'source-prof-1', '["--lang=en-US"]', 'chain-1', 'chain://hop-1,hop-2', '2026-08-24T00:00:00Z', '2026-08-24T00:00:00Z'
)`); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if err := sourceDB.Close(); err != nil {
		t.Fatal(err)
	}

	app := NewApp(root)
	app.db = targetDB
	mappings, err := app.backupMergeDatabaseFromSource(sourcePath, nil, &backupMergeStats{})
	if err != nil {
		t.Fatalf("backupMergeDatabaseFromSource failed: %v", err)
	}

	remappedHop1 := mappings.Proxies["hop-1"].TargetID
	remappedHop2 := mappings.Proxies["hop-2"].TargetID
	remappedChain := mappings.Proxies["chain-1"].TargetID
	remappedProf := mappings.Profiles["prof-1"].TargetID
	if remappedHop1 == "hop-1" || remappedProf == "prof-1" {
		t.Fatalf("expected conflicting IDs to be remapped, got hop1=%q prof=%q", remappedHop1, remappedProf)
	}
	wantChain := "chain://" + remappedHop1 + "," + remappedHop2

	var proxyChainCfg, profChainCfg, profFPArgs string
	if err := targetDB.GetConn().QueryRow(`SELECT proxy_config FROM browser_proxies WHERE proxy_id = ?`, remappedChain).Scan(&proxyChainCfg); err != nil {
		t.Fatal(err)
	}
	if proxyChainCfg != wantChain {
		t.Fatalf("browser_proxies.proxy_config = %q, want %q", proxyChainCfg, wantChain)
	}
	if err := targetDB.GetConn().QueryRow(`SELECT proxy_config, fingerprint_args FROM browser_profiles WHERE profile_id = ?`, remappedProf).Scan(&profChainCfg, &profFPArgs); err != nil {
		t.Fatal(err)
	}
	if profChainCfg != wantChain {
		t.Fatalf("browser_profiles.proxy_config = %q, want %q", profChainCfg, wantChain)
	}
	wantSeedArg := fmt.Sprintf("--fingerprint=%d", browser.FingerprintSeedForProfileID("prof-1"))
	if !strings.Contains(profFPArgs, wantSeedArg) {
		t.Fatalf("remapped profile fingerprint_args %q missing pinned original seed %q", profFPArgs, wantSeedArg)
	}
}

func TestBackupMergeDatabaseMergesBuiltinSupersededAndExtendedFields(t *testing.T) {
	root := t.TempDir()
	targetDB, err := database.NewDB(filepath.Join(root, "target.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer targetDB.Close()
	if err := targetDB.Migrate(); err != nil {
		t.Fatal(err)
	}

	// Target already has:
	// - fetch-proxy (conflicting ID, different config -> forces source fetch-proxy to remap)
	// - ext-existing (shared extension ID)
	// - prof-existing (same ID + same user_data_dir as source -> should be skipped with imported=0)
	if _, err := targetDB.GetConn().Exec(`INSERT INTO browser_proxies (proxy_id, proxy_name, proxy_config)
VALUES ('fetch-proxy', 'Target Fetch', 'http://10.0.0.1:8080')`); err != nil {
		t.Fatal(err)
	}
	if _, err := targetDB.GetConn().Exec(`INSERT INTO browser_extensions (extension_id, name, version, manifest_json, install_dir)
VALUES ('ext-existing', 'Existing Ext', '1.0', '{}', 'data/extensions/ext-existing')`); err != nil {
		t.Fatal(err)
	}
	if _, err := targetDB.GetConn().Exec(`INSERT INTO browser_profiles (profile_id, profile_name, user_data_dir, created_at, updated_at)
VALUES ('prof-existing', 'Target Existing Profile', 'existing-dir', '2026-08-24T00:00:00Z', '2026-08-24T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	if _, err := targetDB.GetConn().Exec(`INSERT INTO browser_profile_extension_settings (profile_id, configured, updated_at)
VALUES ('prof-existing', 0, '2026-08-24T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}

	sourcePath := filepath.Join(root, "source.db")
	sourceDB, err := database.NewDB(sourcePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := sourceDB.Migrate(); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	sourceStmts := []string{
		`INSERT INTO browser_extensions (extension_id, name, version, manifest_json, install_dir) VALUES
			('ext-existing', 'Existing Ext', '1.0', '{}', 'data/extensions/ext-existing'),
			('ext-source', 'Source Ext', '2.0', '{}', 'data/extensions/ext-source')`,
		`INSERT INTO browser_builtin_extension_superseded (builtin_id, extension_id, created_at) VALUES
			('builtin-adblock', 'ext-source', '2026-08-25T00:00:00Z')`,
		`INSERT INTO browser_proxies (
			proxy_id, proxy_name, proxy_config, source_fetch_proxy_id,
			last_test_engine, last_test_connector_type, last_test_fingerprint
		) VALUES
			('fetch-proxy', 'Source Fetch', 'http://10.0.0.9:8080', '', 'mihomo', 'http', 'fp-fetch'),
			('node-proxy', 'Source Node', 'socks5://10.0.0.10:1080', 'fetch-proxy', 'mihomo', 'socks5', 'fp-node')`,
		`INSERT INTO browser_profiles (
			profile_id, profile_name, user_data_dir, proxy_id, proxy_config, proxy_bind_error, remote_debug_enabled, created_at, updated_at
		) VALUES
			('prof-existing', 'Source Existing Profile', 'existing-dir', '', '', '', 0, '2026-08-24T00:00:00Z', '2026-08-24T00:00:00Z'),
			('prof-new', 'Source New Profile', 'new-dir', 'node-proxy', 'socks5://10.0.0.10:1080', '节点已下线', 1, '2026-08-24T00:00:00Z', '2026-08-24T00:00:00Z')`,
		`INSERT INTO browser_profile_extension_settings (profile_id, configured, updated_at) VALUES
			('prof-existing', 1, '2026-08-25T00:00:00Z'),
			('prof-new', 1, '2026-08-25T00:00:00Z')`,
		`INSERT INTO browser_profile_extensions (profile_id, extension_id, enabled, created_at, updated_at) VALUES
			('prof-existing', 'ext-source', 1, '2026-08-25T00:00:00Z', '2026-08-25T00:00:00Z'),
			('prof-new', 'ext-existing', 1, '2026-08-25T00:00:00Z', '2026-08-25T00:00:00Z'),
			('prof-new', 'ext-source', 1, '2026-08-25T00:00:00Z', '2026-08-25T00:00:00Z')`,
		`INSERT INTO browser_profile_extension_runtime (profile_id, extension_id, runtime_extension_id, status) VALUES
			('prof-existing', 'ext-source', 'rt-skip', 'installed'),
			('prof-new', 'ext-existing', 'rt-keep', 'installed')`,
	}
	for _, stmt := range sourceStmts {
		if _, err := sourceDB.GetConn().Exec(stmt); err != nil {
			sourceDB.Close()
			t.Fatalf("setup source stmt failed: %v", err)
		}
	}
	if err := sourceDB.Close(); err != nil {
		t.Fatal(err)
	}

	app := NewApp(root)
	app.db = targetDB
	mappings, err := app.backupMergeDatabaseFromSource(sourcePath, nil, &backupMergeStats{})
	if err != nil {
		t.Fatalf("backupMergeDatabaseFromSource failed: %v", err)
	}

	// 1. browser_builtin_extension_superseded merged
	var supersededExtID string
	if err := targetDB.GetConn().QueryRow(`SELECT extension_id FROM browser_builtin_extension_superseded WHERE builtin_id = 'builtin-adblock'`).Scan(&supersededExtID); err != nil {
		t.Fatalf("read superseded row: %v", err)
	}
	if supersededExtID != "ext-source" {
		t.Fatalf("superseded extension_id = %q, want ext-source", supersededExtID)
	}

	// 2. source_fetch_proxy_id remapped + last_test_* preserved
	remappedFetchID := mappings.Proxies["fetch-proxy"].TargetID
	if remappedFetchID == "" || remappedFetchID == "fetch-proxy" {
		t.Fatalf("expected fetch-proxy to remap, got %q", remappedFetchID)
	}
	var gotFetchID, gotEngine, gotConnector, gotFingerprint string
	if err := targetDB.GetConn().QueryRow(`SELECT source_fetch_proxy_id, last_test_engine, last_test_connector_type, last_test_fingerprint FROM browser_proxies WHERE proxy_id = 'node-proxy'`).Scan(
		&gotFetchID, &gotEngine, &gotConnector, &gotFingerprint,
	); err != nil {
		t.Fatal(err)
	}
	if gotFetchID != remappedFetchID || gotEngine != "mihomo" || gotConnector != "socks5" || gotFingerprint != "fp-node" {
		t.Fatalf("proxy fields = (%q, %q, %q, %q), want (%q, mihomo, socks5, fp-node)", gotFetchID, gotEngine, gotConnector, gotFingerprint, remappedFetchID)
	}

	// 3. proxy_bind_error preserved & remote_debug_enabled forced to 0 (zero-CDP)
	var bindErr string
	var remoteDebug int
	if err := targetDB.GetConn().QueryRow(`SELECT proxy_bind_error, remote_debug_enabled FROM browser_profiles WHERE profile_id = 'prof-new'`).Scan(&bindErr, &remoteDebug); err != nil {
		t.Fatal(err)
	}
	if bindErr != "节点已下线" {
		t.Fatalf("proxy_bind_error = %q, want 节点已下线", bindErr)
	}
	if remoteDebug != 0 {
		t.Fatalf("remote_debug_enabled = %d, want 0 per zero-CDP red line", remoteDebug)
	}

	// 4. imported=1 isolation: prof-existing must NOT receive source bindings/runtime, while prof-new keeps both ext-existing & ext-source
	var existingExtCount, existingRuntimeCount, newExtCount, newRuntimeCount int
	_ = targetDB.GetConn().QueryRow(`SELECT COUNT(*) FROM browser_profile_extensions WHERE profile_id = 'prof-existing'`).Scan(&existingExtCount)
	_ = targetDB.GetConn().QueryRow(`SELECT COUNT(*) FROM browser_profile_extension_runtime WHERE profile_id = 'prof-existing'`).Scan(&existingRuntimeCount)
	_ = targetDB.GetConn().QueryRow(`SELECT COUNT(*) FROM browser_profile_extensions WHERE profile_id = 'prof-new'`).Scan(&newExtCount)
	_ = targetDB.GetConn().QueryRow(`SELECT COUNT(*) FROM browser_profile_extension_runtime WHERE profile_id = 'prof-new'`).Scan(&newRuntimeCount)
	if existingExtCount != 0 || existingRuntimeCount != 0 {
		t.Fatalf("skipped profile mutated: ext=%d runtime=%d", existingExtCount, existingRuntimeCount)
	}
	if newExtCount != 2 || newRuntimeCount != 1 {
		t.Fatalf("new profile extension bindings/runtime = (%d, %d), want (2, 1)", newExtCount, newRuntimeCount)
	}
}

func TestRewriteChainProxyConfigDeduplicatesAndHandlesCollapsedChain(t *testing.T) {
	proxyMap := map[string]backupImportIDMapping{
		"hop-a": {TargetID: "target-1", Imported: false},
		"hop-b": {TargetID: "target-1", Imported: false},
		"hop-c": {TargetID: "target-2", Imported: true},
	}

	rewritten, changed := rewriteChainProxyConfig("chain://hop-a,hop-b,hop-c", proxyMap)
	if !changed || rewritten != "chain://target-1,target-2" {
		t.Fatalf("deduped 3->2 chain = (%q, %v), want (chain://target-1,target-2, true)", rewritten, changed)
	}

	collapsed, changed := rewriteChainProxyConfig("chain://hop-a,hop-b", proxyMap)
	if !changed || collapsed != "" {
		t.Fatalf("collapsed <2 unique hops = (%q, %v), want (\"\", true)", collapsed, changed)
	}

	unchanged, changed := rewriteChainProxyConfig("chain://x,y", map[string]backupImportIDMapping{})
	if changed || unchanged != "chain://x,y" {
		t.Fatalf("unchanged chain = (%q, %v), want (chain://x,y, false)", unchanged, changed)
	}
}

func TestBackupMergeDatabaseCollapsesSelfLoopChainSafely(t *testing.T) {
	root := t.TempDir()
	targetDB, err := database.NewDB(filepath.Join(root, "target.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer targetDB.Close()
	if err := targetDB.Migrate(); err != nil {
		t.Fatal(err)
	}
	if _, err := targetDB.GetConn().Exec(`INSERT INTO browser_proxies (proxy_id, proxy_name, proxy_config)
VALUES ('target-hop', 'Target Hop', 'socks5://10.0.0.1:1080')`); err != nil {
		t.Fatal(err)
	}

	sourcePath := filepath.Join(root, "collapse-source.db")
	sourceDB, err := database.NewDB(sourcePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := sourceDB.Migrate(); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	// hop-a matches target-hop by ID, hop-b matches target-hop by config -> both map to target-hop!
	if _, err := sourceDB.GetConn().Exec(`INSERT INTO browser_proxies (proxy_id, proxy_name, proxy_config) VALUES
('target-hop', 'Source Hop A', 'socks5://10.0.0.1:1080'),
('hop-b', 'Source Hop B', 'socks5://10.0.0.1:1080'),
('chain-collapse', 'Collapsed Chain', 'chain://target-hop,hop-b')`); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if _, err := sourceDB.GetConn().Exec(`INSERT INTO browser_profiles (
profile_id, profile_name, user_data_dir, proxy_id, proxy_config, created_at, updated_at
) VALUES ('prof-collapse', 'Collapse Prof', 'prof-collapse', 'chain-collapse', 'chain://target-hop,hop-b', '2026-08-24T00:00:00Z', '2026-08-24T00:00:00Z')`); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if err := sourceDB.Close(); err != nil {
		t.Fatal(err)
	}

	app := NewApp(root)
	app.db = targetDB
	if _, err := app.backupMergeDatabaseFromSource(sourcePath, nil, &backupMergeStats{}); err != nil {
		t.Fatalf("backupMergeDatabaseFromSource failed: %v", err)
	}

	var chainCfg, profCfg string
	if err := targetDB.GetConn().QueryRow(`SELECT proxy_config FROM browser_proxies WHERE proxy_id = 'chain-collapse'`).Scan(&chainCfg); err != nil {
		t.Fatal(err)
	}
	if err := targetDB.GetConn().QueryRow(`SELECT proxy_config FROM browser_profiles WHERE profile_id = 'prof-collapse'`).Scan(&profCfg); err != nil {
		t.Fatal(err)
	}
	if chainCfg != "" || profCfg != "" {
		t.Fatalf("expected collapsed chain to degrade to empty instead of self-loop, got chain=%q prof=%q", chainCfg, profCfg)
	}
}

func TestBackupMergeDatabaseFromSourceRemapsSameIDHopsBeforeChainDedup(t *testing.T) {
	root := t.TempDir()
	targetDB, err := database.NewDB(filepath.Join(root, "target.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer targetDB.Close()
	if err := targetDB.Migrate(); err != nil {
		t.Fatal(err)
	}

	if _, err := targetDB.GetConn().Exec(`INSERT INTO browser_proxies (proxy_id, proxy_name, proxy_config) VALUES
('z-hop-1', 'Target Hop 1', 'socks5://192.168.1.1:1080'),
('z-hop-2', 'Target Hop 2', 'http://192.168.1.2:8080'),
('a-chain', 'Target Chain', 'chain://z-hop-1,z-hop-2')`); err != nil {
		t.Fatal(err)
	}

	sourcePath := filepath.Join(root, "source.db")
	sourceDB, err := database.NewDB(sourcePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := sourceDB.Migrate(); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	// Chain ID ('a-chain') sorts BEFORE hop IDs ('z-hop-1', 'z-hop-2'), and shares IDs with different servers.
	if _, err := sourceDB.GetConn().Exec(`INSERT INTO browser_proxies (proxy_id, proxy_name, proxy_config) VALUES
('z-hop-1', 'Source Hop 1', 'socks5://10.20.1.1:1080'),
('z-hop-2', 'Source Hop 2', 'http://10.20.2.2:8080'),
('a-chain', 'Source Chain', 'chain://z-hop-1,z-hop-2')`); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if _, err := sourceDB.GetConn().Exec(`INSERT INTO browser_profiles (
profile_id, profile_name, user_data_dir, proxy_id, proxy_config, created_at, updated_at
) VALUES ('prof-chain-remap', 'Remap Prof', 'prof-chain-remap', 'a-chain', 'chain://z-hop-1,z-hop-2', '2026-12-14T00:00:00Z', '2026-12-14T00:00:00Z')`); err != nil {
		sourceDB.Close()
		t.Fatal(err)
	}
	if err := sourceDB.Close(); err != nil {
		t.Fatal(err)
	}

	app := NewApp(root)
	app.db = targetDB
	if _, err := app.backupMergeDatabaseFromSource(sourcePath, nil, &backupMergeStats{}); err != nil {
		t.Fatalf("backupMergeDatabaseFromSource failed: %v", err)
	}

	var importedChainID, importedChainCfg string
	if err := targetDB.GetConn().QueryRow(`SELECT proxy_id, proxy_config FROM browser_profiles WHERE profile_id = 'prof-chain-remap'`).Scan(&importedChainID, &importedChainCfg); err != nil {
		t.Fatal(err)
	}
	if importedChainID == "" || importedChainID == "a-chain" {
		t.Fatalf("expected imported profile proxy_id remapped away from colliding 'a-chain', got %q", importedChainID)
	}
	if importedChainCfg == "" || importedChainCfg == "chain://z-hop-1,z-hop-2" {
		t.Fatalf("expected chain:// hops remapped away from colliding z-hop-1/z-hop-2, got %q", importedChainCfg)
	}
	var storedChainCfg string
	if err := targetDB.GetConn().QueryRow(`SELECT proxy_config FROM browser_proxies WHERE proxy_id = ?`, importedChainID).Scan(&storedChainCfg); err != nil {
		t.Fatalf("expected imported chain row %q in browser_proxies: %v", importedChainID, err)
	}
	if storedChainCfg != importedChainCfg {
		t.Fatalf("proxy table chain config %q != profile chain config %q", storedChainCfg, importedChainCfg)
	}
}
