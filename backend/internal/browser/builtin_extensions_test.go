package browser

import (
	"database/sql"
	"os"
	"path/filepath"
	"testing"
)

func TestSyncBuiltinExtensionsDoesNotInstallRemovedIsoPro(t *testing.T) {
	manager := newIsolationManager(t)

	if err := manager.SyncBuiltinExtensions(); err != nil {
		t.Fatalf("SyncBuiltinExtensions returned error: %v", err)
	}

	extensions, err := manager.ExtensionDAO.List()
	if err != nil {
		t.Fatalf("ExtensionDAO.List returned error: %v", err)
	}
	if len(extensions) != 0 {
		t.Fatalf("expected 0 builtin extensions, got %d: %#v", len(extensions), extensions)
	}

	unpackedDir := manager.ResolveRelativePath(ManagedExtensionRelativeInstallDir("ababababcdcdcdefefefefghghghgh"))
	if _, statErr := os.Stat(unpackedDir); !os.IsNotExist(statErr) {
		t.Fatalf("removed builtin dir should not exist at %q, stat err = %v", unpackedDir, statErr)
	}
}

func TestSyncBuiltinExtensionsRetiresLegacyBuiltinIsoProWhenStopped(t *testing.T) {
	manager := newIsolationManager(t)
	const retiredID = "ababababcdcdcdefefefefghghghgh"

	targetDir := filepath.Clean(manager.ResolveRelativePath(ManagedExtensionRelativeInstallDir(retiredID)))
	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		t.Fatalf("mkdir legacy builtin dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(targetDir, "manifest.json"), []byte(`{"name":"隔离自检 Pro","version":"2.0.0"}`), 0o644); err != nil {
		t.Fatalf("write legacy builtin manifest: %v", err)
	}
	if err := manager.ExtensionDAO.Upsert(Extension{
		ExtensionID:  retiredID,
		Name:         "隔离自检 Pro",
		Version:      "2.0.0",
		ManifestJSON: `{"name":"隔离自检 Pro","version":"2.0.0"}`,
		SourceURL:    "builtin://iso-pro",
		InstallDir:   ManagedExtensionRelativeInstallDir(retiredID),
		Enabled:      true,
	}); err != nil {
		t.Fatalf("seed legacy builtin record: %v", err)
	}
	if err := manager.ExtensionDAO.SetBuiltinSuperseded(retiredID, "some-other-ext"); err != nil {
		t.Fatalf("seed superseded marker: %v", err)
	}

	if err := manager.SyncBuiltinExtensions(); err != nil {
		t.Fatalf("SyncBuiltinExtensions returned error: %v", err)
	}

	if _, getErr := manager.ExtensionDAO.Get(retiredID); getErr != sql.ErrNoRows {
		t.Fatalf("expected retired builtin DB row to be deleted, Get err = %v", getErr)
	}
	if successor, supErr := manager.ExtensionDAO.GetBuiltinSupersededBy(retiredID); supErr != nil || successor != "" {
		t.Fatalf("expected superseded marker cleared, got (%q, %v)", successor, supErr)
	}
	if _, statErr := os.Stat(targetDir); !os.IsNotExist(statErr) {
		t.Fatalf("expected legacy builtin dir deleted, stat err = %v", statErr)
	}
}

func TestSyncBuiltinExtensionsSkipsRetiringIsoProWhenRunning(t *testing.T) {
	manager := newIsolationManager(t)
	const retiredID = "ababababcdcdcdefefefefghghghgh"

	targetDir := filepath.Clean(manager.ResolveRelativePath(ManagedExtensionRelativeInstallDir(retiredID)))
	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		t.Fatalf("mkdir legacy builtin dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(targetDir, "manifest.json"), []byte(`{"name":"隔离自检 Pro","version":"2.0.0"}`), 0o644); err != nil {
		t.Fatalf("write legacy builtin manifest: %v", err)
	}
	if err := manager.ExtensionDAO.Upsert(Extension{
		ExtensionID:    retiredID,
		Name:           "隔离自检 Pro",
		Version:        "2.0.0",
		ManifestJSON:   `{"name":"隔离自检 Pro","version":"2.0.0"}`,
		SourceURL:      "builtin://iso-pro",
		InstallDir:     ManagedExtensionRelativeInstallDir(retiredID),
		Enabled:        true,
		DefaultInstall: true,
	}); err != nil {
		t.Fatalf("seed legacy builtin record: %v", err)
	}
	manager.Profiles["p-running-builtin"] = &Profile{
		ProfileId:   "p-running-builtin",
		ProfileName: "Running Builtin User",
		Running:     true,
	}

	if err := manager.SyncBuiltinExtensions(); err != nil {
		t.Fatalf("SyncBuiltinExtensions returned error: %v", err)
	}

	if _, getErr := manager.ExtensionDAO.Get(retiredID); getErr != nil {
		t.Fatalf("running profile must block retiring builtin record, Get err = %v", getErr)
	}
	if _, statErr := os.Stat(filepath.Join(targetDir, "manifest.json")); statErr != nil {
		t.Fatalf("running profile must block deleting builtin dir, stat err = %v", statErr)
	}
}

func TestSyncBuiltinExtensionsKeepsNonBuiltinRecord(t *testing.T) {
	manager := newIsolationManager(t)
	const extID = "ababababcdcdcdefefefefghghghgh"

	targetDir := filepath.Clean(manager.ResolveRelativePath(ManagedExtensionRelativeInstallDir(extID)))
	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		t.Fatalf("mkdir manual dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(targetDir, "manifest.json"), []byte(`{"name":"Manual","version":"2.0.0"}`), 0o644); err != nil {
		t.Fatalf("write manual manifest: %v", err)
	}
	if err := manager.ExtensionDAO.Upsert(Extension{
		ExtensionID:  extID,
		Name:         "Manual",
		Version:      "2.0.0",
		ManifestJSON: `{"name":"Manual","version":"2.0.0"}`,
		SourceURL:    `C:\manual\ext`,
		InstallDir:   ManagedExtensionRelativeInstallDir(extID),
		Enabled:      true,
	}); err != nil {
		t.Fatalf("seed non-builtin record: %v", err)
	}

	if err := manager.SyncBuiltinExtensions(); err != nil {
		t.Fatalf("SyncBuiltinExtensions returned error: %v", err)
	}

	if _, getErr := manager.ExtensionDAO.Get(extID); getErr != nil {
		t.Fatalf("non-builtin record should remain intact, Get err = %v", getErr)
	}
	if _, statErr := os.Stat(filepath.Join(targetDir, "manifest.json")); statErr != nil {
		t.Fatalf("non-builtin dir should remain intact, stat err = %v", statErr)
	}
}
