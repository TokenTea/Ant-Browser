//go:build windows
// +build windows

package browser

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"ant-chrome/backend/internal/config"
)

func TestCleanupExternalExtensionRegistryEntriesBacksUpAndDeletesManagedAndStaleAntBrowser(t *testing.T) {
	mgr := newIsolationManager(t)
	mgr.Config = config.DefaultConfig()
	mgr.Config.Browser.UserDataRoot = filepath.Join(mgr.AppRoot, "user-data")

	extManagedID := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	extStaleMissingID := "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	extLegacyExeID := "cccccccccccccccccccccccccccccccc"
	extThirdPartyID := "dddddddddddddddddddddddddddddddd"
	extOtherAppID := "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

	stoppedProfile := &Profile{
		ProfileId:   "p-stopped",
		ProfileName: "Stopped Profile",
		UserDataDir: "p-stopped",
		Running:     false,
	}
	mgr.Profiles[stoppedProfile.ProfileId] = stoppedProfile

	userDataDir := mgr.ResolveUserDataDir(stoppedProfile)
	localSettingsDir := filepath.Join(userDataDir, "Default", "Local Extension Settings", extManagedID)
	indexedDBDir := filepath.Join(userDataDir, "Default", "IndexedDB", "chrome-extension_"+extManagedID+"_0.indexeddb.leveldb")
	for _, dir := range []string{localSettingsDir, indexedDBDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", dir, err)
		}
	}
	if err := os.WriteFile(filepath.Join(localSettingsDir, "000001.ldb"), []byte("secret-2fa-seed"), 0o644); err != nil {
		t.Fatalf("write local settings file: %v", err)
	}
	if err := os.WriteFile(filepath.Join(indexedDBDir, "CURRENT"), []byte("MANIFEST-000001"), 0o644); err != nil {
		t.Fatalf("write indexeddb file: %v", err)
	}

	if err := mgr.ExtensionDAO.Upsert(Extension{
		ExtensionID:  extManagedID,
		Name:         "Managed CRX",
		Version:      "1.0.0",
		ManifestJSON: `{"manifest_version":3,"name":"Managed CRX","version":"1.0.0"}`,
		InstallDir:   ManagedExtensionRelativeInstallDir(extManagedID),
		Enabled:      true,
	}); err != nil {
		t.Fatalf("upsert extension: %v", err)
	}
	if err := mgr.ExtensionDAO.UpsertProfileExtensionRuntime(ProfileExtensionRuntime{
		ProfileID:          stoppedProfile.ProfileId,
		ExtensionID:        extManagedID,
		RuntimeExtensionID: extManagedID,
		InstallMode:        ExtensionInstallModePersistent,
		Status:             ExtensionRuntimeStatusInstalled,
	}); err != nil {
		t.Fatalf("upsert runtime row: %v", err)
	}

	managedCrxPath := filepath.Join(mgr.AppRoot, "data", "extensions", "packages", extManagedID+".crx")
	if err := os.MkdirAll(filepath.Dir(managedCrxPath), 0o755); err != nil {
		t.Fatalf("mkdir managed crx dir: %v", err)
	}
	if err := os.WriteFile(managedCrxPath, []byte("Cr24managed"), 0o644); err != nil {
		t.Fatalf("write managed crx: %v", err)
	}

	missingOldCrxPath := filepath.Join(t.TempDir(), "missing-ant", "data", "extensions", "packages", extStaleMissingID+".crx")

	legacyPortableRoot := filepath.Join(t.TempDir(), "old-ant-portable")
	legacyPortableCrxPath := filepath.Join(legacyPortableRoot, "data", "extensions", "packages", extLegacyExeID+".crx")
	if err := os.MkdirAll(filepath.Dir(legacyPortableCrxPath), 0o755); err != nil {
		t.Fatalf("mkdir legacy portable crx dir: %v", err)
	}
	if err := os.WriteFile(legacyPortableCrxPath, []byte("Cr24old"), 0o644); err != nil {
		t.Fatalf("write legacy portable crx: %v", err)
	}
	if err := os.WriteFile(filepath.Join(legacyPortableRoot, "ant-chrome.exe"), []byte("exe"), 0o644); err != nil {
		t.Fatalf("write ant-chrome.exe marker: %v", err)
	}

	thirdPartyCrx := filepath.Join(t.TempDir(), "third-party-ext", "addon.crx")
	if err := os.MkdirAll(filepath.Dir(thirdPartyCrx), 0o755); err != nil {
		t.Fatalf("mkdir third party dir: %v", err)
	}
	if err := os.WriteFile(thirdPartyCrx, []byte("Cr24third"), 0o644); err != nil {
		t.Fatalf("write third party crx: %v", err)
	}

	otherAppRoot := filepath.Join(t.TempDir(), "unrelated-app")
	otherAppCrx := filepath.Join(otherAppRoot, "data", "extensions", "packages", extOtherAppID+".crx")
	if err := os.MkdirAll(filepath.Dir(otherAppCrx), 0o755); err != nil {
		t.Fatalf("mkdir other app dir: %v", err)
	}
	if err := os.WriteFile(otherAppCrx, []byte("Cr24other"), 0o644); err != nil {
		t.Fatalf("write other app crx: %v", err)
	}

	entries := []externalExtensionRegistryEntry{
		{KeyName: extManagedID, PathValue: managedCrxPath},
		{KeyName: extStaleMissingID, PathValue: missingOldCrxPath},
		{KeyName: extLegacyExeID, PathValue: legacyPortableCrxPath},
		{KeyName: extThirdPartyID, PathValue: thirdPartyCrx},
		{KeyName: extOtherAppID, PathValue: otherAppCrx},
	}

	deleted := make(map[string]bool)
	completed, err := mgr.cleanupExternalExtensionRegistryEntries(entries, func(keyName string) error {
		deleted[keyName] = true
		return nil
	})
	if err != nil {
		t.Fatalf("cleanupExternalExtensionRegistryEntries returned error: %v", err)
	}
	if !completed {
		t.Fatal("expected completed=true when no entry was skipped or failed")
	}

	for _, wantDeleted := range []string{extManagedID, extStaleMissingID, extLegacyExeID} {
		if !deleted[wantDeleted] {
			t.Fatalf("expected registry key %q to be deleted, deleted=%v", wantDeleted, deleted)
		}
	}
	for _, wantUntouched := range []string{extThirdPartyID, extOtherAppID} {
		if deleted[wantUntouched] {
			t.Fatalf("third-party registry key %q was unexpectedly deleted", wantUntouched)
		}
	}

	runtimeState, err := mgr.ExtensionDAO.GetProfileExtensionRuntime(stoppedProfile.ProfileId, extManagedID)
	if err != nil {
		t.Fatalf("GetProfileExtensionRuntime returned error: %v", err)
	}
	if !strings.HasPrefix(runtimeState.BackupPath, "data/extension-backups/"+stoppedProfile.ProfileId+"/"+extManagedID+"/legacy-registry-") {
		t.Fatalf("runtime BackupPath = %q, want legacy-registry backup path", runtimeState.BackupPath)
	}

	backupAbsDir := mgr.ResolveRelativePath(runtimeState.BackupPath)
	copiedLDB, err := os.ReadFile(filepath.Join(backupAbsDir, "Default", "Local Extension Settings", extManagedID, "000001.ldb"))
	if err != nil {
		t.Fatalf("read backed up ldb file: %v", err)
	}
	if string(copiedLDB) != "secret-2fa-seed" {
		t.Fatalf("backed up ldb = %q, want secret-2fa-seed", string(copiedLDB))
	}
	copiedIDB, err := os.ReadFile(filepath.Join(backupAbsDir, "Default", "IndexedDB", "chrome-extension_"+extManagedID+"_0.indexeddb.leveldb", "CURRENT"))
	if err != nil {
		t.Fatalf("read backed up indexeddb file: %v", err)
	}
	if string(copiedIDB) != "MANIFEST-000001" {
		t.Fatalf("backed up indexeddb = %q, want MANIFEST-000001", string(copiedIDB))
	}

	metaBytes, err := os.ReadFile(filepath.Join(backupAbsDir, "backup-meta.json"))
	if err != nil {
		t.Fatalf("read backup-meta.json: %v", err)
	}
	var meta legacyRegistryBackupMeta
	if err := json.Unmarshal(metaBytes, &meta); err != nil {
		t.Fatalf("unmarshal backup-meta.json: %v", err)
	}
	if meta.ExtensionID != extManagedID || meta.ProfileID != stoppedProfile.ProfileId || meta.RegistryPathValue != managedCrxPath {
		t.Fatalf("unexpected backup-meta.json contents: %+v", meta)
	}
}

func TestCleanupExternalExtensionRegistryEntriesSkipsWhenProfileRunningOrBackupFails(t *testing.T) {
	mgr := newIsolationManager(t)
	mgr.Config = config.DefaultConfig()
	mgr.Config.Browser.UserDataRoot = filepath.Join(mgr.AppRoot, "user-data")

	extRunningID := "ffffffffffffffffffffffffffffffff"
	runningProfile := &Profile{
		ProfileId:   "p-running",
		ProfileName: "Running Profile",
		UserDataDir: "p-running",
		Running:     true,
	}
	mgr.Profiles[runningProfile.ProfileId] = runningProfile

	runningSettingsDir := filepath.Join(mgr.ResolveUserDataDir(runningProfile), "Default", "Local Extension Settings", extRunningID)
	if err := os.MkdirAll(runningSettingsDir, 0o755); err != nil {
		t.Fatalf("mkdir running settings dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(runningSettingsDir, "active.bin"), []byte("active"), 0o644); err != nil {
		t.Fatalf("write running file: %v", err)
	}

	extBlockedBackupID := "gggggggggggggggggggggggggggggggg"
	stoppedProfile := &Profile{
		ProfileId:   "p-blocked-backup",
		ProfileName: "Blocked Backup",
		UserDataDir: "p-blocked-backup",
		Running:     false,
	}
	mgr.Profiles[stoppedProfile.ProfileId] = stoppedProfile
	blockedSettingsDir := filepath.Join(mgr.ResolveUserDataDir(stoppedProfile), "Default", "Local Extension Settings", extBlockedBackupID)
	if err := os.MkdirAll(blockedSettingsDir, 0o755); err != nil {
		t.Fatalf("mkdir blocked settings dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(blockedSettingsDir, "data.bin"), []byte("important"), 0o644); err != nil {
		t.Fatalf("write blocked profile file: %v", err)
	}

	// 制造备份目标目录冲突（普通文件占用了 data/extension-backups/p-blocked-backup）。
	backupConflictParent := filepath.Join(mgr.AppRoot, "data", "extension-backups")
	if err := os.MkdirAll(backupConflictParent, 0o755); err != nil {
		t.Fatalf("mkdir backupConflictParent: %v", err)
	}
	if err := os.WriteFile(filepath.Join(backupConflictParent, stoppedProfile.ProfileId), []byte("file-blocks-mkdir"), 0o644); err != nil {
		t.Fatalf("write conflict file: %v", err)
	}

	entries := []externalExtensionRegistryEntry{
		{KeyName: extRunningID, PathValue: filepath.Join(mgr.AppRoot, "data", "extensions", "packages", extRunningID+".crx")},
		{KeyName: extBlockedBackupID, PathValue: filepath.Join(mgr.AppRoot, "data", "extensions", "packages", extBlockedBackupID+".crx")},
	}

	deleted := make(map[string]bool)
	completed, err := mgr.cleanupExternalExtensionRegistryEntries(entries, func(keyName string) error {
		deleted[keyName] = true
		return nil
	})
	if err == nil {
		t.Fatal("expected error when backup directory creation fails")
	}
	if completed {
		t.Fatal("expected completed=false when entry was skipped or backup failed")
	}
	if deleted[extRunningID] {
		t.Fatalf("running profile extension registry key %q must not be deleted", extRunningID)
	}
	if deleted[extBlockedBackupID] {
		t.Fatalf("extension registry key %q must not be deleted when backup fails", extBlockedBackupID)
	}
}

func TestCleanupManagedExternalExtensionRegistryRetriesUntilCompleted(t *testing.T) {
	mgr := newIsolationManager(t)
	calls := 0
	run := func() (bool, error) {
		calls++
		switch calls {
		case 1:
			// 运行中实例阻断时只跳过不报错，但不能把迁移标为永久完成。
			return false, nil
		case 2:
			return false, errors.New("boom")
		case 3:
			return true, nil
		default:
			t.Fatalf("unexpected extra invocation #%d after completed migration", calls)
			return true, nil
		}
	}

	if err := mgr.cleanupManagedExternalExtensionRegistryWith(run); err != nil {
		t.Fatalf("call 1 error = %v, want nil when skipped", err)
	}
	if calls != 1 {
		t.Fatalf("calls after call 1 = %d, want 1", calls)
	}

	if err := mgr.cleanupManagedExternalExtensionRegistryWith(run); err == nil || err.Error() != "boom" {
		t.Fatalf("call 2 error = %v, want boom", err)
	}
	if calls != 2 {
		t.Fatalf("calls after call 2 = %d, want 2", calls)
	}

	if err := mgr.cleanupManagedExternalExtensionRegistryWith(run); err != nil {
		t.Fatalf("call 3 error = %v, want nil", err)
	}
	if calls != 3 {
		t.Fatalf("calls after call 3 = %d, want 3", calls)
	}

	if err := mgr.cleanupManagedExternalExtensionRegistryWith(run); err != nil {
		t.Fatalf("call 4 error = %v, want nil", err)
	}
	if calls != 3 {
		t.Fatalf("calls after call 4 = %d, want 3 (should not rerun after completed)", calls)
	}
}
