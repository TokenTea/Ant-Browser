package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestBrowserCoreDiscoverAndImportSystemEmptyNonNilSlices(t *testing.T) {
	origDiscover := discoverSystemBrowsers
	defer func() { discoverSystemBrowsers = origDiscover }()
	discoverSystemBrowsers = func() []BrowserCoreSystemCandidate { return nil }

	cfg := config.DefaultConfig()
	app := NewApp(t.TempDir())
	app.config = cfg
	app.browserMgr = browser.NewManager(cfg, app.appRoot)
	app.browserMgr.CoreDAO = &browserCoreDAOStub{}

	discovered := app.BrowserCoreDiscoverSystem()
	if discovered == nil || len(discovered) != 0 {
		t.Fatalf("BrowserCoreDiscoverSystem() = %#v, want non-nil empty slice", discovered)
	}
	discoveredJSON, err := json.Marshal(discovered)
	if err != nil {
		t.Fatal(err)
	}
	if string(discoveredJSON) != "[]" {
		t.Fatalf("discovered JSON = %s, want []", discoveredJSON)
	}

	imported, err := app.BrowserCoreImportSystem()
	if err != nil {
		t.Fatalf("BrowserCoreImportSystem() error = %v", err)
	}
	if imported.Candidates == nil || imported.ImportedCores == nil {
		t.Fatalf("expected non-nil empty slices, got %+v", imported)
	}
	importedJSON, err := json.Marshal(imported)
	if err != nil {
		t.Fatal(err)
	}
	var decoded map[string]interface{}
	if err := json.Unmarshal(importedJSON, &decoded); err != nil {
		t.Fatal(err)
	}
	if _, ok := decoded["candidates"].([]interface{}); !ok {
		t.Fatalf("candidates should serialize as JSON array, got %s", importedJSON)
	}
	if _, ok := decoded["importedCores"].([]interface{}); !ok {
		t.Fatalf("importedCores should serialize as JSON array, got %s", importedJSON)
	}
}

func TestBrowserCoreImportSystemRegistersVanillaAndIsIdempotent(t *testing.T) {
	root := t.TempDir()
	chromeDir := filepath.Join(root, "System", "Chrome", "Application")
	edgeDir := filepath.Join(root, "System", "Edge", "Application")
	chromeExe := filepath.Join(chromeDir, "chrome.exe")
	edgeExe := filepath.Join(edgeDir, "msedge.exe")
	for _, p := range []string{chromeExe, edgeExe} {
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte("stub"), 0o755); err != nil {
			t.Fatal(err)
		}
	}

	origDiscover := discoverSystemBrowsers
	defer func() { discoverSystemBrowsers = origDiscover }()
	discoverSystemBrowsers = func() []BrowserCoreSystemCandidate {
		return []BrowserCoreSystemCandidate{
			{
				Kind:           "chrome",
				CoreName:       "系统 Google Chrome",
				CorePath:       chromeDir,
				ExecutablePath: chromeExe,
				EngineType:     browser.CoreEngineVanillaChromium,
			},
			{
				Kind:           "edge",
				CoreName:       "系统 Microsoft Edge",
				CorePath:       edgeDir,
				ExecutablePath: edgeExe,
				EngineType:     browser.CoreEngineVanillaChromium,
			},
		}
	}

	cfg := config.DefaultConfig()
	cfg.Browser.Cores = nil
	app := NewApp(root)
	app.config = cfg
	app.browserMgr = browser.NewManager(cfg, root)
	dao := &browserCoreDAOStub{}
	app.browserMgr.CoreDAO = dao

	// 1. Existing default core must NOT be overwritten when importing.
	if err := app.browserMgr.SaveCore(browser.CoreInput{
		CoreId:     "core-alias",
		CoreName:   "Aliasmode 160",
		CorePath:   "chrome/aliasmode-160",
		EngineType: browser.CoreEngineAliasmodeChromium,
		IsDefault:  true,
	}); err != nil {
		t.Fatal(err)
	}

	first, err := app.BrowserCoreImportSystem()
	if err != nil {
		t.Fatalf("first BrowserCoreImportSystem() error = %v", err)
	}
	if first.DiscoveredCount != 2 || len(first.ImportedCores) != 2 || first.SkippedCount != 0 {
		t.Fatalf("unexpected first import result: %+v", first)
	}
	for _, core := range first.ImportedCores {
		if core.EngineType != browser.CoreEngineVanillaChromium {
			t.Fatalf("imported core EngineType = %q, want vanilla-chromium", core.EngineType)
		}
		if core.IsDefault {
			t.Fatalf("imported core must not overwrite existing default core: %+v", core)
		}
	}
	defaultCore, ok := app.browserMgr.GetDefaultCore()
	if !ok || defaultCore.CoreId != "core-alias" {
		t.Fatalf("default core changed unexpectedly: %+v (ok=%v)", defaultCore, ok)
	}

	// 2. Second import must be idempotent (zero new imports, SkippedCount = 2).
	second, err := app.BrowserCoreImportSystem()
	if err != nil {
		t.Fatalf("second BrowserCoreImportSystem() error = %v", err)
	}
	if second.DiscoveredCount != 2 || len(second.ImportedCores) != 0 || second.SkippedCount != 2 {
		t.Fatalf("unexpected second import result: %+v", second)
	}
	for _, c := range second.Candidates {
		if !c.AlreadyRegistered {
			t.Fatalf("expected AlreadyRegistered=true on second run: %+v", c)
		}
	}
}

func TestBrowserCoreDiscoverSystemMatchesDirectExecutableAndCollidingName(t *testing.T) {
	root := t.TempDir()
	chromeDir := filepath.Join(root, "Google", "Chrome", "Application")
	edgeDir := filepath.Join(root, "Microsoft", "Edge", "Application")
	chromeExe := filepath.Join(chromeDir, "chrome.exe")
	edgeExe := filepath.Join(edgeDir, "msedge.exe")
	for _, p := range []string{chromeExe, edgeExe} {
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte("stub"), 0o755); err != nil {
			t.Fatal(err)
		}
	}

	origDiscover := discoverSystemBrowsers
	defer func() { discoverSystemBrowsers = origDiscover }()
	discoverSystemBrowsers = func() []BrowserCoreSystemCandidate {
		return []BrowserCoreSystemCandidate{
			{
				Kind:           "chrome",
				CoreName:       "系统 Google Chrome",
				CorePath:       chromeDir,
				ExecutablePath: chromeExe,
				EngineType:     browser.CoreEngineVanillaChromium,
			},
			{
				Kind:           "edge",
				CoreName:       "系统 Microsoft Edge",
				CorePath:       edgeDir,
				ExecutablePath: edgeExe,
				EngineType:     browser.CoreEngineVanillaChromium,
			},
		}
	}

	cfg := config.DefaultConfig()
	app := NewApp(root)
	app.config = cfg
	app.browserMgr = browser.NewManager(cfg, root)
	dao := &browserCoreDAOStub{}
	app.browserMgr.CoreDAO = dao

	// User previously registered direct chrome.exe path and used the Edge display name for another core.
	if err := app.browserMgr.SaveCore(browser.CoreInput{
		CoreId:     "manual-chrome",
		CoreName:   "手动 Chrome",
		CorePath:   chromeExe,
		EngineType: browser.CoreEngineVanillaChromium,
		IsDefault:  true,
	}); err != nil {
		t.Fatal(err)
	}
	if err := app.browserMgr.SaveCore(browser.CoreInput{
		CoreId:     "manual-name",
		CoreName:   "系统 Microsoft Edge",
		CorePath:   filepath.Join(root, "Other", "Edge"),
		EngineType: browser.CoreEngineVanillaChromium,
	}); err != nil {
		t.Fatal(err)
	}

	discovered := app.BrowserCoreDiscoverSystem()
	if len(discovered) != 2 {
		t.Fatalf("discovered = %+v", discovered)
	}
	if !discovered[0].AlreadyRegistered {
		t.Fatalf("expected direct-exe Chrome candidate to be marked AlreadyRegistered=true: %+v", discovered[0])
	}
	if discovered[1].AlreadyRegistered {
		t.Fatalf("expected Edge candidate to be unregistered: %+v", discovered[1])
	}

	res, err := app.BrowserCoreImportSystem()
	if err != nil {
		t.Fatalf("BrowserCoreImportSystem() error = %v", err)
	}
	if len(res.ImportedCores) != 1 || res.SkippedCount != 1 {
		t.Fatalf("unexpected import result: %+v", res)
	}
	if res.ImportedCores[0].CoreName != "系统 Microsoft Edge (2)" {
		t.Fatalf("colliding CoreName = %q, want %q", res.ImportedCores[0].CoreName, "系统 Microsoft Edge (2)")
	}
}

func TestBrowserCoreImportSystemSetsFirstImportedAsDefaultWhenEmpty(t *testing.T) {
	root := t.TempDir()
	chromeDir := filepath.Join(root, "Chrome")
	chromeExe := filepath.Join(chromeDir, "chrome.exe")
	if err := os.MkdirAll(chromeDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(chromeExe, []byte("stub"), 0o755); err != nil {
		t.Fatal(err)
	}

	origDiscover := discoverSystemBrowsers
	defer func() { discoverSystemBrowsers = origDiscover }()
	discoverSystemBrowsers = func() []BrowserCoreSystemCandidate {
		return []BrowserCoreSystemCandidate{
			{
				Kind:           "chrome",
				CoreName:       "系统 Google Chrome",
				CorePath:       chromeDir,
				ExecutablePath: chromeExe,
				EngineType:     browser.CoreEngineVanillaChromium,
			},
		}
	}

	cfg := config.DefaultConfig()
	cfg.Browser.Cores = nil
	app := NewApp(root)
	app.config = cfg
	app.browserMgr = browser.NewManager(cfg, root)
	app.browserMgr.CoreDAO = &browserCoreDAOStub{}

	res, err := app.BrowserCoreImportSystem()
	if err != nil {
		t.Fatalf("BrowserCoreImportSystem() error = %v", err)
	}
	if len(res.ImportedCores) != 1 || !res.ImportedCores[0].IsDefault {
		t.Fatalf("expected first imported core to become default when no cores exist: %+v", res.ImportedCores)
	}
}

func TestExpandWindowsPercentEnvVars(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("Windows-specific %VAR% expansion test")
	}
	t.Setenv("ANT_TEST_PF86", `C:\Program Files (x86)`)
	t.Setenv("ANT_TEST_LOCALAPPDATA", `C:\Users\tester\AppData\Local`)

	got1 := expandWindowsPercentEnvVars(`"%ANT_TEST_PF86%\Microsoft\Edge\Application\msedge.exe" --single-argument %1`)
	want1 := `"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --single-argument %1`
	if got1 != want1 {
		t.Fatalf("expandWindowsPercentEnvVars = %q, want %q", got1, want1)
	}

	got2 := normalizeWindowsSystemExePath(`"%ant_test_localappdata%\Google\Chrome\Application\chrome.exe"`)
	want2 := filepath.Clean(`C:\Users\tester\AppData\Local\Google\Chrome\Application\chrome.exe`)
	if got2 != want2 {
		t.Fatalf("normalizeWindowsSystemExePath = %q, want %q", got2, want2)
	}
}
