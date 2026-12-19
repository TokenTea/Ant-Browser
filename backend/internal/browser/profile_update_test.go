package browser

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/database"
)

type failingUpsertProfileDAO struct {
	ProfileDAO
	upsertErr error
}

func (d *failingUpsertProfileDAO) Upsert(profile *Profile) error {
	return d.upsertErr
}

func newProfileUpdateTestDAO(t *testing.T, appRoot string) ProfileDAO {
	t.Helper()
	db, err := database.NewDB(filepath.Join(appRoot, "profiles.db"))
	if err != nil {
		t.Fatalf("NewDB returned error: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(); err != nil {
		t.Fatalf("Migrate returned error: %v", err)
	}
	return NewSQLiteProfileDAO(db.GetConn())
}

func makeUpdateBaselineProfile() *Profile {
	return &Profile{
		ProfileId:          "p-update-1",
		ProfileName:        "Original Name",
		UserDataDir:        "p-update-1",
		CoreId:             "core-a",
		RestoreLastSession: RestoreLastSessionFollow,
		FingerprintArgs:    []string{"--fingerprint=1001"},
		ProxyMode:          ProxyModeLocal,
		ProxyId:            "__local__",
		ProxyConfig:        "socks5://127.0.0.1:1080",
		LaunchArgs:         []string{"--mute-audio"},
		LastLaunchArgs:     []string{"--fingerprint=1001"},
		Tags:               []string{"tag-old"},
		Keywords:           []string{"kw-old"},
		GroupId:            "g-1",
		CreatedAt:          "2026-01-01T00:00:00Z",
		UpdatedAt:          "2026-01-01T00:00:00Z",
	}
}

func assertProfileFieldsEqual(t *testing.T, got *Profile, want *Profile) {
	t.Helper()
	if got.ProfileName != want.ProfileName ||
		got.UserDataDir != want.UserDataDir ||
		got.CoreId != want.CoreId ||
		got.RestoreLastSession != want.RestoreLastSession ||
		got.ProxyMode != want.ProxyMode ||
		got.ProxyId != want.ProxyId ||
		got.ProxyConfig != want.ProxyConfig ||
		got.GroupId != want.GroupId ||
		!reflect.DeepEqual(got.FingerprintArgs, want.FingerprintArgs) ||
		!reflect.DeepEqual(got.LaunchArgs, want.LaunchArgs) ||
		!reflect.DeepEqual(got.Tags, want.Tags) ||
		!reflect.DeepEqual(got.Keywords, want.Keywords) {
		t.Fatalf("profile state mutated unexpectedly:\ngot:  %#v\nwant: %#v", got, want)
	}
}

func TestManagerUpdateFallbackToDirectLeavesInMemoryProfileUntouched(t *testing.T) {
	appRoot := t.TempDir()
	mgr := NewManager(config.DefaultConfig(), appRoot)
	dao := newProfileUpdateTestDAO(t, appRoot)
	mgr.ProfileDAO = dao

	original := makeUpdateBaselineProfile()
	snapshot := cloneProfile(original)
	mgr.Profiles[original.ProfileId] = original
	if err := dao.Upsert(original); err != nil {
		t.Fatalf("seed profile: %v", err)
	}

	_, err := mgr.Update(original.ProfileId, ProfileInput{
		ProfileName:     "Mutated Name",
		UserDataDir:     original.UserDataDir,
		CoreId:          "core-b",
		FingerprintArgs: []string{"--fingerprint=9999"},
		ProxyMode:       "",
		ProxyId:         "",
		ProxyConfig:     "",
		Tags:            []string{"tag-new"},
		Keywords:        []string{"kw-new"},
		GroupId:         "g-2",
	})
	if err == nil || !strings.Contains(err.Error(), "实例未提供代理绑定") {
		t.Fatalf("expected missing proxy binding error (FallbackToDirect), got: %v", err)
	}

	if mgr.Profiles[original.ProfileId] != original {
		t.Fatal("mgr.Profiles entry pointer changed after failed Update")
	}
	assertProfileFieldsEqual(t, original, snapshot)
}

func TestManagerUpdateDAOFailureLeavesInMemoryProfileUntouched(t *testing.T) {
	appRoot := t.TempDir()
	mgr := NewManager(config.DefaultConfig(), appRoot)
	realDAO := newProfileUpdateTestDAO(t, appRoot)
	original := makeUpdateBaselineProfile()
	snapshot := cloneProfile(original)
	if err := realDAO.Upsert(original); err != nil {
		t.Fatalf("seed profile: %v", err)
	}

	mgr.ProfileDAO = &failingUpsertProfileDAO{
		ProfileDAO: realDAO,
		upsertErr:  errors.New("sqlite write failed"),
	}
	mgr.Profiles[original.ProfileId] = original

	_, err := mgr.Update(original.ProfileId, ProfileInput{
		ProfileName:     "Mutated Name",
		UserDataDir:     original.UserDataDir,
		CoreId:          "core-b",
		FingerprintArgs: []string{"--fingerprint=2002"},
		ProxyMode:       ProxyModeLocal,
		ProxyConfig:     "http://127.0.0.1:18080",
		Tags:            []string{"tag-new"},
		Keywords:        []string{"kw-new"},
		GroupId:         "g-2",
	})
	if err == nil {
		t.Fatal("expected error when ProfileDAO.Upsert fails")
	}

	if mgr.Profiles[original.ProfileId] != original {
		t.Fatal("mgr.Profiles entry pointer changed after DAO Upsert failure")
	}
	assertProfileFieldsEqual(t, original, snapshot)
}

func TestManagerUpdateFileModeFailureRestoresInMemoryProfileAndConfig(t *testing.T) {
	appRoot := t.TempDir()
	// 创建同名目录占住 config.yaml，确保 SaveProfiles 必定返回写入失败。
	if err := os.MkdirAll(filepath.Join(appRoot, "config.yaml"), 0o755); err != nil {
		t.Fatalf("mkdir config.yaml conflict: %v", err)
	}

	cfg := config.DefaultConfig()
	previousCfgProfiles := []config.BrowserProfileConfig{
		{ProfileId: "p-update-1", ProfileName: "Original Name", UserDataDir: "p-update-1", CoreId: "core-a"},
	}
	cfg.Browser.Profiles = previousCfgProfiles

	mgr := NewManager(cfg, appRoot)
	original := makeUpdateBaselineProfile()
	snapshot := cloneProfile(original)
	mgr.Profiles[original.ProfileId] = original

	_, err := mgr.Update(original.ProfileId, ProfileInput{
		ProfileName: "Should Rollback",
		UserDataDir: original.UserDataDir,
		CoreId:      "core-b",
		ProxyMode:   ProxyModeFixed,
		ProxyConfig: "direct://",
		Tags:        []string{"tag-new"},
		Keywords:    []string{"kw-new"},
	})
	if err == nil {
		t.Fatal("expected SaveProfiles error in file mode")
	}

	if mgr.Profiles[original.ProfileId] != original {
		t.Fatal("mgr.Profiles entry pointer was not restored after SaveProfiles failure")
	}
	assertProfileFieldsEqual(t, original, snapshot)
	if len(mgr.Config.Browser.Profiles) != 1 || mgr.Config.Browser.Profiles[0].ProfileName != "Original Name" {
		t.Fatalf("Config.Browser.Profiles not rolled back: %#v", mgr.Config.Browser.Profiles)
	}
}

func TestManagerUpdateSuccessPreservesPointerAndPersists(t *testing.T) {
	appRoot := t.TempDir()
	mgr := NewManager(config.DefaultConfig(), appRoot)
	dao := newProfileUpdateTestDAO(t, appRoot)
	mgr.ProfileDAO = dao

	original := makeUpdateBaselineProfile()
	mgr.Profiles[original.ProfileId] = original
	if err := dao.Upsert(original); err != nil {
		t.Fatalf("seed profile: %v", err)
	}

	updated, err := mgr.Update(original.ProfileId, ProfileInput{
		ProfileName:        "Updated Name",
		UserDataDir:        original.UserDataDir,
		CoreId:             "core-b",
		RestoreLastSession: RestoreLastSessionEnabled,
		FingerprintArgs:    []string{"--fingerprint=3003"},
		ProxyMode:          ProxyModeFixed,
		ProxyConfig:        "direct://",
		LaunchArgs:         []string{"--mute-audio"},
		Tags:               []string{"tag-new"},
		Keywords:           []string{"kw-new"},
		GroupId:            "g-2",
	})
	if err != nil {
		t.Fatalf("Update returned error: %v", err)
	}
	if updated != original || mgr.Profiles[original.ProfileId] != original {
		t.Fatal("successful Update should preserve original *Profile pointer identity")
	}
	if original.ProfileName != "Updated Name" || original.CoreId != "core-b" || original.ProxyMode != ProxyModeFixed || original.ProxyConfig != "direct://" {
		t.Fatalf("in-memory profile not updated: %#v", original)
	}

	stored, err := dao.GetById(original.ProfileId)
	if err != nil {
		t.Fatalf("GetById returned error: %v", err)
	}
	assertProfileFieldsEqual(t, stored, original)
}
