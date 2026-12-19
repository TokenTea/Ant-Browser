package browser

import (
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/database"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestNormalizeCoreEngineType(t *testing.T) {
	cases := []struct {
		input string
		want  string
	}{
		{"", CoreEngineAuto},
		{"auto", CoreEngineAuto},
		{"fingerprint-chromium", CoreEngineFingerprintChromium},
		{"FINGERPRINT", CoreEngineFingerprintChromium},
		{"adryfish", CoreEngineFingerprintChromium},
		{"aliasmode-chromium", CoreEngineAliasmodeChromium},
		{"AliasMode", CoreEngineAliasmodeChromium},
		{"vanilla-chromium", CoreEngineVanillaChromium},
		{"vanilla", CoreEngineVanillaChromium},
		{"native", CoreEngineVanillaChromium},
		{"unknown-engine", CoreEngineAuto},
	}
	for _, tc := range cases {
		if got := NormalizeCoreEngineType(tc.input); got != tc.want {
			t.Fatalf("NormalizeCoreEngineType(%q) = %q, want %q", tc.input, got, tc.want)
		}
	}
}

func TestDetectCoreEngineType(t *testing.T) {
	cases := []struct {
		name       string
		core       Core
		wantEngine string
		wantSource string
	}{
		{
			name:       "explicit manual override wins over path",
			core:       Core{CoreName: "chrome-148", CorePath: "chrome/fingerprint-chromium-148", EngineType: CoreEngineVanillaChromium},
			wantEngine: CoreEngineVanillaChromium,
			wantSource: CoreEngineSourceManual,
		},
		{
			name:       "aliasmode detected from name or path",
			core:       Core{CoreName: "实验 159", CorePath: `chrome\aliasmode-chromium-159`},
			wantEngine: CoreEngineAliasmodeChromium,
			wantSource: CoreEngineSourceDetected,
		},
		{
			name:       "system Google Chrome detected as vanilla",
			core:       Core{CoreName: "系统 Chrome", CorePath: `C:\Program Files\Google\Chrome\Application`},
			wantEngine: CoreEngineVanillaChromium,
			wantSource: CoreEngineSourceDetected,
		},
		{
			name:       "system Microsoft Edge detected as vanilla",
			core:       Core{CoreName: "系统 Edge", CorePath: `C:\Program Files (x86)\Microsoft\Edge\Application`},
			wantEngine: CoreEngineVanillaChromium,
			wantSource: CoreEngineSourceDetected,
		},
		{
			name:       "standalone portable msedge.exe detected as vanilla",
			core:       Core{CoreName: "Edge Portable", CorePath: `D:\Portable\Edge\MSEdge.exe`},
			wantEngine: CoreEngineVanillaChromium,
			wantSource: CoreEngineSourceDetected,
		},
		{
			name:       "relative msedge directory detected as vanilla",
			core:       Core{CoreName: "Edge 132", CorePath: `chrome/msedge-132/msedge.exe`},
			wantEngine: CoreEngineVanillaChromium,
			wantSource: CoreEngineSourceDetected,
		},
		{
			name:       "explicit vanilla name detected as vanilla",
			core:       Core{CoreName: "原生 Chromium", CorePath: "chrome/chrome-vanilla"},
			wantEngine: CoreEngineVanillaChromium,
			wantSource: CoreEngineSourceDetected,
		},
		{
			name:       "ungoogled is NOT misclassified as vanilla",
			core:       Core{CoreName: "Ungoogled 148", CorePath: "chrome/ungoogled-chromium-148"},
			wantEngine: CoreEngineFingerprintChromium,
			wantSource: CoreEngineSourceDefault,
		},
		{
			name:       "legacy core falls back to fingerprint-chromium default",
			core:       Core{CoreName: "Chrome 148", CorePath: "chrome/fingerprint-chromium-148"},
			wantEngine: CoreEngineFingerprintChromium,
			wantSource: CoreEngineSourceDefault,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			engine, source := DetectCoreEngineType(tc.core)
			if engine != tc.wantEngine || source != tc.wantSource {
				t.Fatalf("DetectCoreEngineType(%+v) = (%q, %q), want (%q, %q)", tc.core, engine, source, tc.wantEngine, tc.wantSource)
			}
		})
	}
}

func TestSQLiteCoreDAORoundTripAndExtendedInfo(t *testing.T) {
	db, err := database.NewDB(filepath.Join(t.TempDir(), "core-engine.db"))
	if err != nil {
		t.Fatalf("NewDB failed: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(); err != nil {
		t.Fatalf("Migrate failed: %v", err)
	}

	cfg := config.DefaultConfig()
	mgr := NewManager(cfg, t.TempDir())
	mgr.CoreDAO = NewSQLiteCoreDAO(db.GetConn())
	mgr.ProfileDAO = NewSQLiteProfileDAO(db.GetConn())

	if err := mgr.SaveCore(CoreInput{
		CoreId:     "core-alias",
		CoreName:   "Aliasmode 159",
		CorePath:   "chrome/aliasmode-159",
		EngineType: CoreEngineAliasmodeChromium,
		IsDefault:  true,
	}); err != nil {
		t.Fatalf("SaveCore alias failed: %v", err)
	}
	if err := mgr.SaveCore(CoreInput{
		CoreId:   "core-auto",
		CoreName: "Chrome 148",
		CorePath: "chrome/fingerprint-148",
	}); err != nil {
		t.Fatalf("SaveCore auto failed: %v", err)
	}

	cores := mgr.ListCores()
	if len(cores) != 2 {
		t.Fatalf("ListCores len = %d, want 2", len(cores))
	}
	extList := mgr.GetCoresExtendedInfo()
	extByID := make(map[string]CoreExtendedInfo, len(extList))
	for _, item := range extList {
		extByID[item.CoreId] = item
	}
	if got := extByID["core-alias"]; got.EffectiveEngineType != CoreEngineAliasmodeChromium || got.EngineSource != CoreEngineSourceManual {
		t.Fatalf("alias extended info = %+v", got)
	}
	if got := extByID["core-auto"]; got.EffectiveEngineType != CoreEngineFingerprintChromium || got.EngineSource != CoreEngineSourceDefault {
		t.Fatalf("auto extended info = %+v", got)
	}
}

func TestFindCoreExecutableEdgeWhitelist(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("Windows-specific executable whitelist test")
	}

	candidates := CoreExecutableCandidates()
	if len(candidates) < 2 || candidates[0] != "chrome.exe" || candidates[1] != "msedge.exe" {
		t.Fatalf("CoreExecutableCandidates() = %v, want [chrome.exe msedge.exe]", candidates)
	}

	edgeDir := t.TempDir()
	edgeExe := filepath.Join(edgeDir, "MSEdge.EXE")
	if err := os.WriteFile(edgeExe, []byte("stub"), 0o755); err != nil {
		t.Fatalf("write MSEdge.EXE failed: %v", err)
	}

	foundDirExe, candidateDir, ok := FindCoreExecutable(edgeDir)
	if !ok || candidateDir != "msedge.exe" || foundDirExe == "" {
		t.Fatalf("FindCoreExecutable(dir) = (%q, %q, %v), want msedge.exe match", foundDirExe, candidateDir, ok)
	}

	foundDirectExe, candidateDirect, ok := FindCoreExecutable(edgeExe)
	if !ok || candidateDirect != "msedge.exe" || foundDirectExe != edgeExe {
		t.Fatalf("FindCoreExecutable(direct MSEdge.EXE) = (%q, %q, %v), want (%q, msedge.exe, true)", foundDirectExe, candidateDirect, ok, edgeExe)
	}

	// chrome.exe retains precedence when both exist in the same directory.
	chromeExe := filepath.Join(edgeDir, "chrome.exe")
	if err := os.WriteFile(chromeExe, []byte("stub"), 0o755); err != nil {
		t.Fatalf("write chrome.exe failed: %v", err)
	}
	_, candidateBoth, ok := FindCoreExecutable(edgeDir)
	if !ok || candidateBoth != "chrome.exe" {
		t.Fatalf("FindCoreExecutable(both) candidate = %q (ok=%v), want chrome.exe precedence", candidateBoth, ok)
	}
}
