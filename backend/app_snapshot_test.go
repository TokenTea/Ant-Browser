package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/snapshot"
	"os"
	"path/filepath"
	"testing"
)

func TestSnapshotCreateSkipsCachesAndAtomicRestorePreservesExistingOnCorruptZip(t *testing.T) {
	root := t.TempDir()
	app := NewApp(root)
	app.config = &config.Config{}
	app.config.Browser.UserDataRoot = "data"
	app.browserMgr = browser.NewManager(app.config, root)

	profile := &browser.Profile{
		ProfileId:       "snap-prof",
		ProfileName:     "Snapshot Profile",
		UserDataDir:     "snap-prof",
		CoreId:          "core-1",
		FingerprintArgs: []string{"--fingerprint=424242", "--lang=en-US"},
		ProxyId:         "proxy-1",
		ProxyConfig:     "socks5://127.0.0.1:1080",
		ProxyMode:       browser.ProxyModeFixed,
	}
	app.browserMgr.Profiles[profile.ProfileId] = profile

	userDir := app.browserMgr.ResolveUserDataDir(profile)
	if err := os.MkdirAll(filepath.Join(userDir, "Default", "Cache"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(userDir, "Crashpad"), 0o755); err != nil {
		t.Fatal(err)
	}
	prefsFile := filepath.Join(userDir, "Default", "Preferences")
	if err := os.WriteFile(prefsFile, []byte(`{"v":1}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(userDir, "Default", "Cache", "blob.bin"), []byte("cache"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(userDir, "Crashpad", "dump.dmp"), []byte("dump"), 0o644); err != nil {
		t.Fatal(err)
	}

	info, err := app.BrowserSnapshotCreate(profile.ProfileId, "before-edit")
	if err != nil {
		t.Fatalf("BrowserSnapshotCreate error: %v", err)
	}
	if len(info.FingerprintArgs) != 2 || info.ProxyId != "proxy-1" {
		t.Fatalf("snapshot metadata missing profile config: %+v", info)
	}

	// Mutate live profile and userDataDir after snapshot
	if err := os.WriteFile(prefsFile, []byte(`{"v":2}`), 0o644); err != nil {
		t.Fatal(err)
	}
	profile.FingerprintArgs = []string{"--fingerprint=999999"}

	// Create a corrupt snapshot zip and verify atomic restore leaves v2 intact!
	snapDir, err := app.snapshotDir(profile.ProfileId)
	if err != nil {
		t.Fatal(err)
	}
	corruptZip := filepath.Join(snapDir, "corrupt_snap.zip")
	if err := os.WriteFile(corruptZip, []byte("not-a-zip"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(snapDir, "corrupt_snap.meta.json"), []byte(`{"snapshotId":"corrupt"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := app.BrowserSnapshotRestore(profile.ProfileId, "corrupt"); err == nil {
		t.Fatal("expected corrupt snapshot restore to fail")
	}
	gotAfterFail, err := os.ReadFile(prefsFile)
	if err != nil || string(gotAfterFail) != `{"v":2}` {
		t.Fatalf("corrupt restore modified existing userDataDir: err=%v data=%q", err, string(gotAfterFail))
	}

	// Now restore valid snapshot: Preferences returns to v1, Cache/Crashpad were excluded, and metadata restores
	if err := app.BrowserSnapshotRestore(profile.ProfileId, info.SnapshotId); err != nil {
		t.Fatalf("BrowserSnapshotRestore valid error: %v", err)
	}
	gotRestored, err := os.ReadFile(prefsFile)
	if err != nil || string(gotRestored) != `{"v":1}` {
		t.Fatalf("restored Preferences = %q (err=%v), want v1", string(gotRestored), err)
	}
	if _, err := os.Stat(filepath.Join(userDir, "Default", "Cache", "blob.bin")); !os.IsNotExist(err) {
		t.Fatalf("expected Default/Cache to be excluded from snapshot")
	}
	if _, err := os.Stat(filepath.Join(userDir, "Crashpad", "dump.dmp")); !os.IsNotExist(err) {
		t.Fatalf("expected Crashpad to be excluded from snapshot")
	}
	if len(profile.FingerprintArgs) != 2 || profile.FingerprintArgs[0] != "--fingerprint=424242" {
		t.Fatalf("expected profile FingerprintArgs restored, got %v", profile.FingerprintArgs)
	}
	_ = snapshot.ZipDir // ensure package usage
}

func TestSnapshotCreateSanitizesIllegalFilenameCharsAndListDoesNotCreateEmptyDir(t *testing.T) {
	root := t.TempDir()
	app := NewApp(root)
	app.config = &config.Config{}
	app.config.Browser.UserDataRoot = "data"
	app.browserMgr = browser.NewManager(app.config, root)

	profile := &browser.Profile{
		ProfileId:   "snap-safe",
		ProfileName: "Safe Snap",
		UserDataDir: "snap-safe",
	}
	app.browserMgr.Profiles[profile.ProfileId] = profile

	userDir := app.browserMgr.ResolveUserDataDir(profile)
	if err := os.MkdirAll(filepath.Join(userDir, "Default"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(userDir, "Default", "Preferences"), []byte(`{"ok":true}`), 0o644); err != nil {
		t.Fatal(err)
	}

	info, err := app.BrowserSnapshotCreate(profile.ProfileId, "2026/12/15 00:30 *?:<>|")
	if err != nil {
		t.Fatalf("BrowserSnapshotCreate with illegal filename chars failed: %v", err)
	}
	if info.Name != "2026/12/15 00:30 *?:<>|" {
		t.Fatalf("expected display name preserved, got %q", info.Name)
	}

	list, err := app.BrowserSnapshotList(profile.ProfileId)
	if err != nil || len(list) != 1 {
		t.Fatalf("BrowserSnapshotList = %d (err=%v), want 1", len(list), err)
	}

	if _, err := app.BrowserSnapshotList("nonexistent-profile"); err == nil {
		t.Fatalf("expected BrowserSnapshotList for nonexistent profile to fail")
	}
	if _, err := os.Stat(filepath.Join(root, "data", "snapshots", "nonexistent-profile")); !os.IsNotExist(err) {
		t.Fatalf("BrowserSnapshotList must not create snapshot dir for nonexistent profile")
	}
}
