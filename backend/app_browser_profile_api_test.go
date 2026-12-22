package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/database"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func setupProfileBatchTestApp(t *testing.T) *App {
	t.Helper()
	root := t.TempDir()
	db, err := database.NewDB(filepath.Join(root, "app.db"))
	if err != nil {
		t.Fatalf("NewDB failed: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(); err != nil {
		t.Fatalf("Migrate failed: %v", err)
	}

	app := NewApp(root)
	app.config = config.DefaultConfig()
	app.config.Browser.UserDataRoot = filepath.Join(root, "data")
	app.browserMgr = browser.NewManager(app.config, root)
	app.browserMgr.CoreDAO = browser.NewSQLiteCoreDAO(db.GetConn())
	app.browserMgr.ProxyDAO = browser.NewSQLiteProxyDAO(db.GetConn())
	app.browserMgr.ProfileDAO = browser.NewSQLiteProfileDAO(db.GetConn())

	if err := app.browserMgr.CoreDAO.Upsert(browser.Core{
		CoreId:    "core-a",
		CoreName:  "Core A",
		CorePath:  "chrome-a",
		IsDefault: true,
	}); err != nil {
		t.Fatalf("Upsert core-a failed: %v", err)
	}
	if err := app.browserMgr.CoreDAO.Upsert(browser.Core{
		CoreId:   "core-b",
		CoreName: "Core B",
		CorePath: "chrome-b",
	}); err != nil {
		t.Fatalf("Upsert core-b failed: %v", err)
	}
	return app
}

func TestBrowserProfileBatchUpdateCoreAtomicRunningRejectAndSuccess(t *testing.T) {
	app := setupProfileBatchTestApp(t)
	p1, err := app.BrowserProfileCreate(BrowserProfileInput{ProfileName: "P1", CoreId: "core-a", ProxyId: "__direct__"})
	if err != nil {
		t.Fatalf("Create P1 failed: %v", err)
	}
	p2, err := app.BrowserProfileCreate(BrowserProfileInput{ProfileName: "P2", CoreId: "core-a", ProxyId: "__direct__"})
	if err != nil {
		t.Fatalf("Create P2 failed: %v", err)
	}

	// 标记 P2 运行中，整批应原子拒绝并包含 P2 名称
	app.browserMgr.Mutex.Lock()
	app.browserMgr.Profiles[p2.ProfileId].Running = true
	app.browserMgr.Mutex.Unlock()

	if _, err := app.BrowserProfileBatchUpdateCore([]string{p1.ProfileId, p2.ProfileId}, "core-b"); err == nil || !strings.Contains(err.Error(), "P2") {
		t.Fatalf("expected atomic error mentioning running profile P2, got %v", err)
	}
	if got := app.browserMgr.Profiles[p1.ProfileId].CoreId; got != "core-a" {
		t.Fatalf("P1 coreId mutated on atomic failure: %q", got)
	}

	// 停止 P2 后应整批更新成功
	app.browserMgr.Mutex.Lock()
	app.browserMgr.Profiles[p2.ProfileId].Running = false
	app.browserMgr.Mutex.Unlock()

	updated, err := app.BrowserProfileBatchUpdateCore([]string{p1.ProfileId, p2.ProfileId}, "core-b")
	if err != nil {
		t.Fatalf("BrowserProfileBatchUpdateCore failed: %v", err)
	}
	if updated != 2 {
		t.Fatalf("updated = %d, want 2", updated)
	}
	if app.browserMgr.Profiles[p1.ProfileId].CoreId != "core-b" || app.browserMgr.Profiles[p2.ProfileId].CoreId != "core-b" {
		t.Fatalf("cores not updated: %q, %q", app.browserMgr.Profiles[p1.ProfileId].CoreId, app.browserMgr.Profiles[p2.ProfileId].CoreId)
	}
}

func TestBrowserProfileBatchAssignIdleProxies1To1AndPartial(t *testing.T) {
	app := setupProfileBatchTestApp(t)
	if err := app.browserMgr.ProxyDAO.ReplaceAll([]browser.Proxy{
		{ProxyId: "px-used", ProxyName: "Used", ProxyConfig: "http://10.0.0.1:8080", GroupName: "US", LastTestOk: true, LastLatencyMs: 50},
		{ProxyId: "px-slow", ProxyName: "Slow", ProxyConfig: "http://10.0.0.2:8080", GroupName: "US", LastTestOk: true, LastLatencyMs: 300},
		{ProxyId: "px-fast", ProxyName: "Fast", ProxyConfig: "http://10.0.0.3:8080", GroupName: "US", LastTestOk: true, LastLatencyMs: 40},
	}); err != nil {
		t.Fatalf("ReplaceAll proxies failed: %v", err)
	}

	holder, _ := app.BrowserProfileCreate(BrowserProfileInput{ProfileName: "Holder", ProxyId: "px-used"})
	_ = holder
	t1, _ := app.BrowserProfileCreate(BrowserProfileInput{ProfileName: "Target1", ProxyId: "__direct__"})
	t2, _ := app.BrowserProfileCreate(BrowserProfileInput{ProfileName: "Target2", ProxyId: "__direct__"})
	t3, _ := app.BrowserProfileCreate(BrowserProfileInput{ProfileName: "Target3", ProxyId: "__direct__"})
	tRun, _ := app.BrowserProfileCreate(BrowserProfileInput{ProfileName: "RunningTarget", ProxyId: "__direct__"})

	app.browserMgr.Mutex.Lock()
	app.browserMgr.Profiles[tRun.ProfileId].Running = true
	app.browserMgr.Mutex.Unlock()

	res, err := app.BrowserProfileBatchAssignIdleProxies(
		[]string{tRun.ProfileId, t1.ProfileId, t2.ProfileId, t3.ProfileId},
		"US",
		true,
	)
	if err != nil {
		t.Fatalf("BrowserProfileBatchAssignIdleProxies failed: %v", err)
	}
	if res.AssignedCount != 2 || res.UnassignedCount != 1 {
		t.Fatalf("unexpected assign counts: %+v", res)
	}
	if len(res.SkippedRunningIds) != 1 || res.SkippedRunningIds[0] != tRun.ProfileId {
		t.Fatalf("skippedRunningIds = %+v", res.SkippedRunningIds)
	}
	// preferLowLatency=true 应先分配 px-fast (40ms)，再分配 px-slow (300ms)
	if app.browserMgr.Profiles[t1.ProfileId].ProxyId != "px-fast" || app.browserMgr.Profiles[t2.ProfileId].ProxyId != "px-slow" {
		t.Fatalf("assigned proxies = (%q, %q), want (px-fast, px-slow)",
			app.browserMgr.Profiles[t1.ProfileId].ProxyId,
			app.browserMgr.Profiles[t2.ProfileId].ProxyId,
		)
	}
}

func TestBrowserProfileBatchCreateAtomicIdleCheckAndSuccess(t *testing.T) {
	app := setupProfileBatchTestApp(t)
	if err := app.browserMgr.ProxyDAO.ReplaceAll([]browser.Proxy{
		{ProxyId: "px-1", ProxyName: "N1", ProxyConfig: "http://10.0.1.1:8080", LastTestOk: true, LastLatencyMs: 20},
	}); err != nil {
		t.Fatalf("ReplaceAll proxies failed: %v", err)
	}

	// 空闲代理只有 1 个却请求建 2 个：必须整批原子拒绝
	if _, err := app.BrowserProfileBatchCreate(BrowserProfileBatchCreateInput{
		NamePrefix:    "Shop-",
		StartIndex:    1,
		Count:         2,
		CoreId:        "core-a",
		ProxyStrategy: "idle_1to1",
	}); err == nil {
		t.Fatal("expected atomic rejection when idle proxies are insufficient")
	}
	if got := len(app.BrowserProfileList()); got != 0 {
		t.Fatalf("profiles count = %d, want 0 after atomic rejection", got)
	}

	// 再加 1 个空闲代理后批量创建 2 个
	if err := app.browserMgr.ProxyDAO.Upsert(browser.Proxy{
		ProxyId: "px-2", ProxyName: "N2", ProxyConfig: "http://10.0.1.2:8080", LastTestOk: true, LastLatencyMs: 30,
	}); err != nil {
		t.Fatalf("Upsert px-2 failed: %v", err)
	}

	created, err := app.BrowserProfileBatchCreate(BrowserProfileBatchCreateInput{
		NamePrefix:           "Shop-",
		StartIndex:           1,
		Count:                2,
		CoreId:               "core-a",
		ProxyStrategy:        "idle_1to1",
		RandomizeFingerprint: true,
		BaseFingerprintArgs:  []string{"--fingerprint=999", "--fingerprint-brand=Chrome"},
	})
	if err != nil {
		t.Fatalf("BrowserProfileBatchCreate failed: %v", err)
	}
	if len(created) != 2 {
		t.Fatalf("created len = %d, want 2", len(created))
	}
	if created[0].ProfileName != "Shop-1" || created[1].ProfileName != "Shop-2" {
		t.Fatalf("created names = (%q, %q)", created[0].ProfileName, created[1].ProfileName)
	}
	if created[0].ProxyId != "px-1" || created[1].ProxyId != "px-2" {
		t.Fatalf("created proxies = (%q, %q)", created[0].ProxyId, created[1].ProxyId)
	}

	// 重名应原子拒绝
	if _, err := app.BrowserProfileBatchCreate(BrowserProfileBatchCreateInput{
		NamePrefix:    "Shop-",
		StartIndex:    2,
		Count:         2,
		ProxyStrategy: "direct",
	}); err == nil {
		t.Fatal("expected atomic rejection on duplicate profile name")
	}
}

func TestBrowserProfileTrashListWithSizeAndBatchOperations(t *testing.T) {
	app := setupProfileBatchTestApp(t)
	p1, err := app.BrowserProfileCreate(BrowserProfileInput{ProfileName: "Trash1", ProxyId: "__direct__"})
	if err != nil {
		t.Fatalf("Create p1 failed: %v", err)
	}
	p2, err := app.BrowserProfileCreate(BrowserProfileInput{ProfileName: "Trash2", ProxyId: "__direct__"})
	if err != nil {
		t.Fatalf("Create p2 failed: %v", err)
	}

	dir1 := app.browserMgr.ResolveUserDataDir(p1)
	if err := os.MkdirAll(dir1, 0o755); err != nil {
		t.Fatalf("MkdirAll failed: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir1, "prefs.bin"), []byte("1234567890"), 0o644); err != nil {
		t.Fatalf("WriteFile failed: %v", err)
	}

	if err := app.BrowserProfileDelete(p1.ProfileId); err != nil {
		t.Fatalf("Delete p1 failed: %v", err)
	}
	if err := app.BrowserProfileDelete(p2.ProfileId); err != nil {
		t.Fatalf("Delete p2 failed: %v", err)
	}

	items, err := app.BrowserProfileTrashListWithSize()
	if err != nil {
		t.Fatalf("BrowserProfileTrashListWithSize failed: %v", err)
	}
	if len(items) != 2 {
		t.Fatalf("trash items = %d, want 2", len(items))
	}
	var size1 int64
	for _, it := range items {
		if it.ProfileId == p1.ProfileId {
			size1 = it.DiskSizeBytes
		}
	}
	if size1 != 10 {
		t.Fatalf("p1 diskSizeBytes = %d, want 10", size1)
	}

	// 批量恢复 p2
	restored, err := app.BrowserProfileBatchRestore([]string{p2.ProfileId})
	if err != nil || restored != 1 {
		t.Fatalf("BrowserProfileBatchRestore = (%d, %v), want (1, nil)", restored, err)
	}
	if len(app.BrowserProfileTrashList()) != 1 {
		t.Fatalf("trash count after restore = %d, want 1", len(app.BrowserProfileTrashList()))
	}

	// 批量永久删除 p1
	deleted, err := app.BrowserProfileBatchPermanentlyDelete([]string{p1.ProfileId})
	if err != nil || deleted != 1 {
		t.Fatalf("BrowserProfileBatchPermanentlyDelete = (%d, %v), want (1, nil)", deleted, err)
	}
	if len(app.BrowserProfileTrashList()) != 0 {
		t.Fatalf("trash count after permanent delete = %d, want 0", len(app.BrowserProfileTrashList()))
	}
	if _, statErr := os.Stat(dir1); !os.IsNotExist(statErr) {
		t.Fatalf("dir1 should have been deleted, stat err = %v", statErr)
	}
}

func TestBrowserProfileBatchCreateConcurrentIdle1To1AtomicAndNameCollision(t *testing.T) {
	app := setupProfileBatchTestApp(t)
	if err := app.browserMgr.ProxyDAO.ReplaceAll([]browser.Proxy{
		{ProxyId: "px-1", ProxyName: "N1", ProxyConfig: "http://10.0.2.1:8080", LastTestOk: true, LastLatencyMs: 10},
		{ProxyId: "px-2", ProxyName: "N2", ProxyConfig: "http://10.0.2.2:8080", LastTestOk: true, LastLatencyMs: 20},
		{ProxyId: "px-3", ProxyName: "N3", ProxyConfig: "http://10.0.2.3:8080", LastTestOk: true, LastLatencyMs: 30},
	}); err != nil {
		t.Fatalf("ReplaceAll proxies failed: %v", err)
	}

	var wg sync.WaitGroup
	errs := make([]error, 2)
	created := make([][]BrowserProfile, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			prefix := "BatchA-"
			if idx == 1 {
				prefix = "BatchB-"
			}
			created[idx], errs[idx] = app.BrowserProfileBatchCreate(BrowserProfileBatchCreateInput{
				NamePrefix:    prefix,
				StartIndex:    1,
				Count:         2,
				CoreId:        "core-a",
				ProxyStrategy: "idle_1to1",
			})
		}(i)
	}
	wg.Wait()

	successCount := 0
	failCount := 0
	for i := 0; i < 2; i++ {
		if errs[i] == nil {
			successCount++
		} else {
			failCount++
		}
	}
	if successCount != 1 || failCount != 1 {
		t.Fatalf("concurrent idle_1to1 batch create outcomes: success=%d fail=%d errs=%v", successCount, failCount, errs)
	}
	if got := len(app.BrowserProfileList()); got != 2 {
		t.Fatalf("total profiles = %d, want 2 (1 batch succeeded, 1 atomically rejected)", got)
	}

	// Middle name collision ("BatchX-2") must atomically reject the whole batch.
	if _, err := app.BrowserProfileCreate(BrowserProfileInput{ProfileName: "BatchX-2", ProxyId: "__direct__"}); err != nil {
		t.Fatalf("Create BatchX-2 failed: %v", err)
	}
	before := len(app.BrowserProfileList())
	if _, err := app.BrowserProfileBatchCreate(BrowserProfileBatchCreateInput{
		NamePrefix:    "BatchX-",
		StartIndex:    1,
		Count:         3,
		CoreId:        "core-a",
		ProxyStrategy: "direct",
	}); err == nil {
		t.Fatal("expected atomic rejection when middle name BatchX-2 collides")
	}
	if after := len(app.BrowserProfileList()); after != before {
		t.Fatalf("profile count changed from %d to %d after collision rejection", before, after)
	}
}

func TestBrowserProfileBatchUpdateCoreEdgeRejections(t *testing.T) {
	app := setupProfileBatchTestApp(t)
	p1, err := app.BrowserProfileCreate(BrowserProfileInput{ProfileName: "EdgeP1", CoreId: "core-a", ProxyId: "__direct__"})
	if err != nil {
		t.Fatalf("Create EdgeP1 failed: %v", err)
	}

	if _, err := app.BrowserProfileBatchUpdateCore([]string{p1.ProfileId}, "default"); err == nil {
		t.Fatal("expected rejection for coreId=default")
	}
	if _, err := app.BrowserProfileBatchUpdateCore([]string{p1.ProfileId}, "nonexistent-core"); err == nil {
		t.Fatal("expected rejection for nonexistent coreId")
	}
	if _, err := app.BrowserProfileBatchUpdateCore([]string{p1.ProfileId, "missing-profile"}, "core-b"); err == nil {
		t.Fatal("expected atomic rejection when batch contains missing profileId")
	}
	if app.browserMgr.Profiles[p1.ProfileId].CoreId != "core-a" {
		t.Fatalf("EdgeP1 coreId mutated on failed batch: %q", app.browserMgr.Profiles[p1.ProfileId].CoreId)
	}

	// Duplicate IDs in slice should deduplicate and return count 1.
	updated, err := app.BrowserProfileBatchUpdateCore([]string{p1.ProfileId, " " + p1.ProfileId + " "}, "core-b")
	if err != nil || updated != 1 {
		t.Fatalf("BrowserProfileBatchUpdateCore(dedupe) = (%d, %v), want (1, nil)", updated, err)
	}
}

func TestBrowserProfileBatchCreateRegionalLocaleUniqueSeedsWhenRandomizeOff(t *testing.T) {
	app := setupProfileBatchTestApp(t)
	created, err := app.BrowserProfileBatchCreate(BrowserProfileBatchCreateInput{
		NamePrefix:           "JP-",
		StartIndex:           1,
		Count:                3,
		CoreId:               "core-a",
		ProxyStrategy:        "direct",
		RandomizeFingerprint: false,
		BaseFingerprintArgs: []string{
			"--disable-non-proxied-udp",
			"--window-size=1306,735",
			"--lang=ja-JP",
			"--accept-lang=ja-JP,ja",
			"--timezone=Asia/Tokyo",
		},
	})
	if err != nil {
		t.Fatalf("BrowserProfileBatchCreate failed: %v", err)
	}
	if len(created) != 3 {
		t.Fatalf("len(created) = %d, want 3", len(created))
	}

	seenSeeds := make(map[string]struct{}, len(created))
	for _, profile := range created {
		seed := ""
		hasLang := false
		hasTimezone := false
		hasWindowSize := false
		for _, arg := range profile.FingerprintArgs {
			switch {
			case strings.HasPrefix(arg, "--fingerprint="):
				seed = strings.TrimPrefix(arg, "--fingerprint=")
			case arg == "--lang=ja-JP":
				hasLang = true
			case arg == "--timezone=Asia/Tokyo":
				hasTimezone = true
			case arg == "--window-size=1306,735":
				hasWindowSize = true
			}
		}
		if !hasLang || !hasTimezone || !hasWindowSize {
			t.Fatalf("profile %s missing expected regional/window args: %v", profile.ProfileName, profile.FingerprintArgs)
		}
		if seed == "" {
			t.Fatalf("profile %s missing explicit --fingerprint seed: %v", profile.ProfileName, profile.FingerprintArgs)
		}
		if _, dup := seenSeeds[seed]; dup {
			t.Fatalf("duplicate --fingerprint seed %q across batch created profiles", seed)
		}
		seenSeeds[seed] = struct{}{}
	}
}
