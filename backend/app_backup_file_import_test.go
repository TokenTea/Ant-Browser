package backend

import (
	"ant-chrome/backend/internal/backup"
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/database"
	"os"
	"path/filepath"
	"testing"
)

func TestBackupImportFileTreesPreservesAppDataWhenUserDataOverlaps(t *testing.T) {
	root := t.TempDir()
	appRoot := filepath.Join(root, "app")
	payloadRoot := filepath.Join(root, "payload")
	if err := os.MkdirAll(filepath.Join(payloadRoot, "app", "data"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(payloadRoot, "browser", "user-data", "Profile"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(payloadRoot, "app", "data", "restored.txt"), []byte("restored"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(payloadRoot, "browser", "user-data", "Profile", "Preferences"), []byte("browser"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(appRoot, "data", "stale"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(appRoot, "data", "stale", "old.txt"), []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}

	app := &App{appRoot: appRoot, config: config.DefaultConfig()}
	stats := &backupMergeStats{}
	var issues []error
	app.backupImportFileTrees(payloadRoot, app.config, backup.Manifest{}, stats, func(_ string, _ string, err error) {
		issues = append(issues, err)
	})
	if len(issues) > 0 {
		t.Fatalf("file import reported issues: %v", issues)
	}
	if _, err := os.Stat(filepath.Join(appRoot, "data", "restored.txt")); err != nil {
		t.Fatalf("restored app data was removed by overlapping user data import: %v", err)
	}
	if _, err := os.Stat(filepath.Join(appRoot, "data", "stale", "old.txt")); err != nil {
		t.Fatalf("existing app data was removed by backup import: %v", err)
	}
	if _, err := os.Stat(filepath.Join(appRoot, "data", "Profile", "Preferences")); err != nil {
		t.Fatalf("browser user data was not imported: %v", err)
	}
}

func TestBackupImportExternalCoresUsesManifestCoreIDs(t *testing.T) {
	root := t.TempDir()
	appRoot := filepath.Join(root, "app")
	payloadRoot := filepath.Join(root, "payload")
	for _, folder := range []string{"external-01", "external-02"} {
		if err := os.MkdirAll(filepath.Join(payloadRoot, "browser", "cores", "external", folder), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(payloadRoot, "browser", "cores", "external", "external-01", "marker.txt"), []byte("core-b"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(payloadRoot, "browser", "cores", "external", "external-02", "marker.txt"), []byte("core-a"), 0o644); err != nil {
		t.Fatal(err)
	}

	incoming := config.DefaultConfig()
	incoming.Browser.Cores = []config.BrowserCore{
		{CoreId: "core-b", CorePath: "z-core"},
		{CoreId: "core-a", CorePath: "a-core"},
	}
	manifest := backup.Manifest{Entries: []backup.ManifestEntry{
		{ArchivePath: "payload/browser/cores/external/external-01/", CoreId: "core-b"},
		{ArchivePath: "payload/browser/cores/external/external-02/", CoreId: "core-a"},
	}}

	app := &App{appRoot: appRoot, config: config.DefaultConfig()}
	stats := &backupMergeStats{}
	var issues []error
	app.backupImportFileTrees(payloadRoot, incoming, manifest, stats, func(_ string, _ string, err error) {
		issues = append(issues, err)
	})
	if len(issues) > 0 {
		t.Fatalf("file import reported issues: %v", issues)
	}

	coreB, err := os.ReadFile(filepath.Join(appRoot, "z-core", "marker.txt"))
	if err != nil {
		t.Fatal(err)
	}
	coreA, err := os.ReadFile(filepath.Join(appRoot, "a-core", "marker.txt"))
	if err != nil {
		t.Fatal(err)
	}
	if string(coreB) != "core-b" || string(coreA) != "core-a" {
		t.Fatalf("external cores were mapped by order instead of core ID: z-core=%q a-core=%q", coreB, coreA)
	}
}

func TestBackupImportExternalCoresUsesMappedTargetCoreIDs(t *testing.T) {
	root := t.TempDir()
	appRoot := filepath.Join(root, "app")
	payloadRoot := filepath.Join(root, "payload")
	for _, folder := range []string{"external-01", "external-02"} {
		if err := os.MkdirAll(filepath.Join(payloadRoot, "browser", "cores", "external", folder), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(payloadRoot, "browser", "cores", "external", "external-01", "marker.txt"), []byte("core-b"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(payloadRoot, "browser", "cores", "external", "external-02", "marker.txt"), []byte("core-a"), 0o644); err != nil {
		t.Fatal(err)
	}

	incoming := config.DefaultConfig()
	incoming.Browser.Cores = []config.BrowserCore{
		{CoreId: "target-core-b", CorePath: "z-core"},
		{CoreId: "target-core-a", CorePath: "a-core"},
	}
	manifest := backup.Manifest{Entries: []backup.ManifestEntry{
		{ArchivePath: "payload/browser/cores/external/external-01/", CoreId: "core-b"},
		{ArchivePath: "payload/browser/cores/external/external-02/", CoreId: "core-a"},
	}}
	mappings := newBackupImportReferenceMappings()
	backupImportSetMapping(mappings.Cores, "core-b", "target-core-b", true)
	backupImportSetMapping(mappings.Cores, "core-a", "target-core-a", true)

	app := &App{appRoot: appRoot, config: config.DefaultConfig()}
	stats := &backupMergeStats{}
	var issues []error
	app.backupImportFileTrees(payloadRoot, incoming, manifest, stats, func(_ string, _ string, err error) {
		issues = append(issues, err)
	}, mappings)
	if len(issues) > 0 {
		t.Fatalf("file import reported issues: %v", issues)
	}

	coreB, err := os.ReadFile(filepath.Join(appRoot, "z-core", "marker.txt"))
	if err != nil {
		t.Fatal(err)
	}
	coreA, err := os.ReadFile(filepath.Join(appRoot, "a-core", "marker.txt"))
	if err != nil {
		t.Fatal(err)
	}
	if string(coreB) != "core-b" || string(coreA) != "core-a" {
		t.Fatalf("external cores ignored mapped target IDs: z-core=%q a-core=%q", coreB, coreA)
	}
}

func TestBackupSQLiteExternalCoreExportAndImportRoundTrip(t *testing.T) {
	root := t.TempDir()
	sourceRoot := filepath.Join(root, "source")
	targetRoot := filepath.Join(root, "target")
	externalSourceDir := filepath.Join(root, "outside-external-core")
	if err := os.MkdirAll(filepath.Join(sourceRoot, "data"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(targetRoot, "data"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(externalSourceDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(externalSourceDir, "chrome.exe"), []byte("dummy-core"), 0o644); err != nil {
		t.Fatal(err)
	}

	sourceDB, err := database.NewDB(filepath.Join(sourceRoot, "data", "app.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer sourceDB.Close()
	if err := sourceDB.Migrate(); err != nil {
		t.Fatal(err)
	}
	sourceCfg := config.DefaultConfig()
	sourceCfg.Browser.Cores = nil // SQLite mode: config.yaml has no cores
	if err := sourceCfg.Save(filepath.Join(sourceRoot, "config.yaml")); err != nil {
		t.Fatal(err)
	}

	sourceApp := NewApp(sourceRoot)
	sourceApp.config = sourceCfg
	sourceApp.db = sourceDB
	sourceApp.browserMgr = browser.NewManager(sourceCfg, sourceRoot)
	sourceApp.browserMgr.CoreDAO = browser.NewSQLiteCoreDAO(sourceDB.GetConn())
	if err := sourceApp.browserMgr.CoreDAO.Upsert(browser.Core{
		CoreId:   "ext-sqlite-core",
		CoreName: "SQLite External Core",
		CorePath: externalSourceDir,
	}); err != nil {
		t.Fatal(err)
	}

	zipPath := filepath.Join(root, "sqlite-external-core-backup.zip")
	if _, err := sourceApp.backupExportPackageToPathWithOptions(zipPath, backupExportOptions{includeCores: true}); err != nil {
		t.Fatalf("backupExportPackageToPathWithOptions failed: %v", err)
	}

	targetDB, err := database.NewDB(filepath.Join(targetRoot, "data", "app.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer targetDB.Close()
	if err := targetDB.Migrate(); err != nil {
		t.Fatal(err)
	}
	targetCfg := config.DefaultConfig()
	if err := targetCfg.Save(filepath.Join(targetRoot, "config.yaml")); err != nil {
		t.Fatal(err)
	}

	targetApp := NewApp(targetRoot)
	targetApp.config = targetCfg
	targetApp.db = targetDB
	targetApp.browserMgr = browser.NewManager(targetCfg, targetRoot)
	targetApp.browserMgr.ProfileDAO = browser.NewSQLiteProfileDAO(targetDB.GetConn())
	targetApp.browserMgr.ProxyDAO = browser.NewSQLiteProxyDAO(targetDB.GetConn())
	targetApp.browserMgr.CoreDAO = browser.NewSQLiteCoreDAO(targetDB.GetConn())
	targetApp.browserMgr.BookmarkDAO = browser.NewSQLiteBookmarkDAO(targetDB.GetConn())
	targetApp.browserMgr.GroupDAO = browser.NewSQLiteGroupDAO(targetDB.GetConn())
	targetApp.browserMgr.ExtensionDAO = browser.NewSQLiteExtensionDAO(targetDB.GetConn())
	t.Cleanup(func() {
		targetApp.stopSpeedScheduler()
		targetApp.stopProxySourceRefreshScheduler()
	})

	result, err := targetApp.backupImportFromPathLocked(zipPath)
	if err != nil {
		t.Fatalf("backupImportFromPathLocked failed: %v", err)
	}
	if rolledBack, _ := result["rolledBack"].(bool); rolledBack {
		t.Fatalf("import rolled back unexpectedly: %#v", result)
	}

	cores, err := targetApp.browserMgr.CoreDAO.List()
	if err != nil {
		t.Fatal(err)
	}
	var importedCore *browser.Core
	for i := range cores {
		if cores[i].CoreId == "ext-sqlite-core" {
			importedCore = &cores[i]
			break
		}
	}
	if importedCore == nil {
		t.Fatalf("imported cores = %#v, want ext-sqlite-core", cores)
	}
	extractedMarker := filepath.Join(targetApp.resolveAppPath(importedCore.CorePath), "chrome.exe")
	data, err := os.ReadFile(extractedMarker)
	if err != nil || string(data) != "dummy-core" {
		t.Fatalf("extracted core binary = (%q, %v), want dummy-core", string(data), err)
	}
}

func TestBackupImportExternalCoreOutsideAppRootIsSkippedWithoutRollback(t *testing.T) {
	root := t.TempDir()
	appRoot := filepath.Join(root, "app")
	outsideTargetDir := filepath.Join(root, "outside-system-chrome")
	payloadRoot := filepath.Join(root, "payload")
	if err := os.MkdirAll(filepath.Join(payloadRoot, "browser", "cores", "external", "external-01"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(payloadRoot, "browser", "cores", "external", "external-01", "chrome.exe"), []byte("payload-core"), 0o644); err != nil {
		t.Fatal(err)
	}

	incoming := config.DefaultConfig()
	incoming.Browser.Cores = []config.BrowserCore{
		{CoreId: "system-chrome", CorePath: outsideTargetDir},
	}
	manifest := backup.Manifest{Entries: []backup.ManifestEntry{
		{ArchivePath: "payload/browser/cores/external/external-01/", CoreId: "system-chrome"},
	}}

	app := &App{appRoot: appRoot, config: config.DefaultConfig()}
	stats := &backupMergeStats{}
	var issues []error
	app.backupImportFileTrees(payloadRoot, incoming, manifest, stats, func(_ string, _ string, err error) {
		issues = append(issues, err)
	})
	if len(issues) > 0 {
		t.Fatalf("external core outside appRoot triggered rollback/issue: %v", issues)
	}
	if stats.Skipped < 1 {
		t.Fatalf("stats.Skipped = %d, want >= 1", stats.Skipped)
	}
	if _, err := os.Stat(filepath.Join(outsideTargetDir, "chrome.exe")); !os.IsNotExist(err) {
		t.Fatalf("external core outside appRoot should not be written, stat err=%v", err)
	}
}
