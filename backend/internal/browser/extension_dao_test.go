package browser

import (
	"ant-chrome/backend/internal/database"
	"path/filepath"
	"testing"
)

func TestSQLiteExtensionDAOPersistsInstallMetadataAndRuntime(t *testing.T) {
	db, err := database.NewDB(filepath.Join(t.TempDir(), "extensions.db"))
	if err != nil {
		t.Fatalf("NewDB returned error: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(); err != nil {
		t.Fatalf("Migrate returned error: %v", err)
	}

	dao := NewSQLiteExtensionDAO(db.GetConn())
	extension := Extension{
		ExtensionID: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
		Name:        "persistent",
		Version:     "1.0.0",
		InstallDir:  filepath.Join(t.TempDir(), "extension"),
		InstallMode: ExtensionInstallModePersistent,
		PackagePath: filepath.Join(t.TempDir(), "extension.crx"),
		PackageHash: "package-hash",
		Enabled:     true,
	}
	if err := dao.Upsert(extension); err != nil {
		t.Fatalf("Upsert returned error: %v", err)
	}
	stored, err := dao.Get(extension.ExtensionID)
	if err != nil {
		t.Fatalf("Get returned error: %v", err)
	}
	if stored.InstallMode != ExtensionInstallModePersistent || stored.PackagePath != extension.PackagePath || stored.PackageHash != extension.PackageHash {
		t.Fatalf("stored metadata = %#v, want persistent package metadata", stored)
	}

	runtimeState := ProfileExtensionRuntime{
		ProfileID:          "profile-a",
		ExtensionID:        extension.ExtensionID,
		RuntimeExtensionID: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
		InstallMode:        ExtensionInstallModePersistent,
		InstalledVersion:   extension.Version,
		PackageHash:        extension.PackageHash,
		Status:             ExtensionRuntimeStatusInstalled,
	}
	if err := dao.UpsertProfileExtensionRuntime(runtimeState); err != nil {
		t.Fatalf("UpsertProfileExtensionRuntime returned error: %v", err)
	}
	storedRuntime, err := dao.GetProfileExtensionRuntime(runtimeState.ProfileID, runtimeState.ExtensionID)
	if err != nil {
		t.Fatalf("GetProfileExtensionRuntime returned error: %v", err)
	}
	if storedRuntime.RuntimeExtensionID != runtimeState.RuntimeExtensionID || storedRuntime.Status != ExtensionRuntimeStatusInstalled {
		t.Fatalf("stored runtime = %#v, want installed runtime", storedRuntime)
	}
}

func TestSQLiteExtensionDAOSeparatesDefaultInstallFromProfileSettings(t *testing.T) {
	db, err := database.NewDB(filepath.Join(t.TempDir(), "extensions.db"))
	if err != nil {
		t.Fatalf("NewDB returned error: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(); err != nil {
		t.Fatalf("Migrate returned error: %v", err)
	}

	dao := NewSQLiteExtensionDAO(db.GetConn())
	extension := Extension{
		ExtensionID:    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
		Name:           "default",
		Version:        "1.0.0",
		InstallMode:    ExtensionInstallModePersistent,
		Enabled:        true,
		DefaultInstall: true,
	}
	if err := dao.Upsert(extension); err != nil {
		t.Fatalf("Upsert returned error: %v", err)
	}

	extension.Version = "2.0.0"
	extension.DefaultInstall = false
	if err := dao.Upsert(extension); err != nil {
		t.Fatalf("Upsert update returned error: %v", err)
	}
	nonDefaultExtension := Extension{
		ExtensionID:    "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
		Name:           "manual",
		Version:        "1.0.0",
		InstallMode:    ExtensionInstallModePersistent,
		Enabled:        true,
		DefaultInstall: false,
	}
	if err := dao.Upsert(nonDefaultExtension); err != nil {
		t.Fatalf("Upsert non-default extension returned error: %v", err)
	}
	stored, err := dao.Get(extension.ExtensionID)
	if err != nil {
		t.Fatalf("Get returned error: %v", err)
	}
	if !stored.DefaultInstall {
		t.Fatal("Upsert update overwrote the user's default install setting")
	}

	defaultItems, err := dao.ListDefaultInstall()
	if err != nil {
		t.Fatalf("ListDefaultInstall returned error: %v", err)
	}
	if len(defaultItems) != 1 || defaultItems[0].ExtensionID != extension.ExtensionID {
		t.Fatalf("ListDefaultInstall = %#v, want only the explicitly default extension", defaultItems)
	}
	manualItems, err := dao.ListByIDs([]string{nonDefaultExtension.ExtensionID})
	if err != nil {
		t.Fatalf("ListByIDs returned error: %v", err)
	}
	if len(manualItems) != 1 || manualItems[0].ExtensionID != nonDefaultExtension.ExtensionID {
		t.Fatalf("ListByIDs = %#v, want the enabled non-default extension", manualItems)
	}

	if err := dao.SetDefaultInstall(extension.ExtensionID, false); err != nil {
		t.Fatalf("SetDefaultInstall returned error: %v", err)
	}
	defaultItems, err = dao.ListDefaultInstall()
	if err != nil {
		t.Fatalf("ListDefaultInstall returned error: %v", err)
	}
	if len(defaultItems) != 0 {
		t.Fatalf("ListDefaultInstall = %#v, want no disabled default items", defaultItems)
	}

	settings, err := dao.SetProfileSettings("profile-a", []string{extension.ExtensionID}, true)
	if err != nil {
		t.Fatalf("SetProfileSettings configured returned error: %v", err)
	}
	if !settings.Configured || len(settings.ExtensionIDs) != 1 || settings.ExtensionIDs[0] != extension.ExtensionID {
		t.Fatalf("configured settings = %#v", settings)
	}

	settings, err = dao.SetProfileSettings("profile-a", nil, false)
	if err != nil {
		t.Fatalf("SetProfileSettings inherited returned error: %v", err)
	}
	if settings.Configured || len(settings.ExtensionIDs) != 0 {
		t.Fatalf("inherited settings = %#v, want empty manual list", settings)
	}
}
