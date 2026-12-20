package browser

import (
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/database"
	"errors"
	"path/filepath"
	"testing"
)

func TestNormalizeCopyAutomationTargetsMapsLegacyTargetsToSeed(t *testing.T) {
	targets, err := normalizeCopyAutomationTargets([]string{"render", "fonts", "devices"})
	if err != nil {
		t.Fatalf("normalizeCopyAutomationTargets returned error: %v", err)
	}
	if len(targets) != 1 || targets[0] != copyAutomationTargetSeed {
		t.Fatalf("targets = %#v, want seed alias", targets)
	}
}

func TestBuildAutoFingerprintArgsKeepsLegacyFineGrainedArgs(t *testing.T) {
	sourceArgs := []string{
		"--fingerprint=111",
		"--fingerprint-canvas-noise=true",
		"--fingerprint-webgl-vendor=Intel",
	}
	defaultArgs := []string{"--fingerprint=222"}

	got := buildAutoFingerprintArgs(sourceArgs, defaultArgs, []string{copyAutomationTargetSeed})
	want := []string{"--fingerprint=222", "--fingerprint-canvas-noise=true", "--fingerprint-webgl-vendor=Intel"}
	if len(got) != len(want) {
		t.Fatalf("len(got) = %d, want %d; got=%#v", len(got), len(want), got)
	}
	for index := range want {
		if got[index] != want[index] {
			t.Fatalf("got[%d] = %q, want %q; got=%#v", index, got[index], want[index], got)
		}
	}
}

func TestCopyDynamicProfilePreservesGroupWithoutFixedBinding(t *testing.T) {
	manager := NewManager(&config.Config{}, t.TempDir())
	manager.Profiles["source-profile"] = &Profile{
		ProfileId:          "source-profile",
		ProfileName:        "动态实例",
		ProxyMode:          ProxyModeDynamic,
		ProxyGroupName:     " mobile ",
		ProxyId:            "stale-proxy",
		ProxyConfig:        "http://127.0.0.1:8080",
		ProxyBindSourceID:  "stale-source",
		ProxyBindSourceURL: "https://example.com/proxies",
		ProxyBindName:      "旧代理",
		ProxyBindUpdatedAt: "2026-08-24T00:00:00Z",
	}

	profile, err := manager.copyProfile("source-profile", "复制实例", func(*Profile) []string { return nil })
	if err != nil {
		t.Fatalf("copyProfile returned error: %v", err)
	}
	if profile.ProxyMode != ProxyModeDynamic || profile.ProxyGroupName != "mobile" {
		t.Fatalf("copied dynamic selection = (%q, %q), want (%q, %q)", profile.ProxyMode, profile.ProxyGroupName, ProxyModeDynamic, "mobile")
	}
	if profile.ProxyId != "" || profile.ProxyConfig != "" || profile.ProxyBindSourceID != "" || profile.ProxyBindSourceURL != "" || profile.ProxyBindName != "" || profile.ProxyBindUpdatedAt != "" {
		t.Fatalf("copied dynamic profile retained a fixed binding: %#v", profile)
	}
}

func TestBuildAutoFingerprintArgsResetsAliasmodeLocaleHardwareNetworkFlags(t *testing.T) {
	sourceArgs := []string{
		"--fingerprint=111",
		"--Fingerprint-Locale=zh-CN",
		"--fingerprint-timezone=Asia/Shanghai",
		"--fingerprint-gpu-host=RTX-4090",
		"--fingerprint-webrtc-udp=disable",
		"--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
		"--fingerprint-brand=Chrome",
	}
	defaultArgs := []string{
		"--fingerprint=222",
		"--fingerprint-locale=en-US",
		"--fingerprint-timezone=America/New_York",
		"--fingerprint-gpu-host=Intel-UHD",
		"--fingerprint-webrtc-udp=allow",
		"--force-webrtc-ip-handling-policy=default_public_interface_only",
	}

	got := buildAutoFingerprintArgs(sourceArgs, defaultArgs, []string{"locale", "hardware", "network"})
	assertStringSliceContains(t, got, "--fingerprint=111")
	assertStringSliceContains(t, got, "--fingerprint-brand=Chrome")
	assertStringSliceContains(t, got, "--fingerprint-locale=en-US")
	assertStringSliceContains(t, got, "--fingerprint-timezone=America/New_York")
	assertStringSliceContains(t, got, "--fingerprint-gpu-host=Intel-UHD")
	assertStringSliceContains(t, got, "--fingerprint-webrtc-udp=allow")
	assertStringSliceContains(t, got, "--force-webrtc-ip-handling-policy=default_public_interface_only")
	assertStringSliceNotContains(t, got, "--Fingerprint-Locale=zh-CN")
	assertStringSliceNotContains(t, got, "--fingerprint-timezone=Asia/Shanghai")
	assertStringSliceNotContains(t, got, "--fingerprint-gpu-host=RTX-4090")
	assertStringSliceNotContains(t, got, "--fingerprint-webrtc-udp=disable")
	assertStringSliceNotContains(t, got, "--force-webrtc-ip-handling-policy=disable_non_proxied_udp")
}

type failingSetExtensionDAO struct {
	ExtensionDAO
	setErr error
}

func (d *failingSetExtensionDAO) SetProfileSettings(profileID string, extensionIDs []string, configured bool) (ProfileExtensionSettings, error) {
	if d.setErr != nil {
		return ProfileExtensionSettings{}, d.setErr
	}
	return d.ExtensionDAO.SetProfileSettings(profileID, extensionIDs, configured)
}

func TestCopyProfileInheritsExtensionSettingsAndRollsBackOnError(t *testing.T) {
	appRoot := t.TempDir()
	dao := newTestExtensionDAO(t, appRoot)
	if err := dao.Upsert(Extension{
		ExtensionID: "ext-1",
		Name:        "Test Ext",
		Version:     "1.0.0",
		Enabled:     true,
		InstallDir:  appRoot,
	}); err != nil {
		t.Fatalf("Upsert extension failed: %v", err)
	}
	if _, err := dao.SetProfileSettings("source-profile", []string{"ext-1"}, true); err != nil {
		t.Fatalf("SetProfileSettings failed: %v", err)
	}

	manager := NewManager(&config.Config{}, appRoot)
	manager.ExtensionDAO = dao
	manager.Profiles["source-profile"] = &Profile{
		ProfileId:   "source-profile",
		ProfileName: "源实例",
		ProxyId:     directProxyID,
		ProxyConfig: "direct://",
	}

	copied, err := manager.CopyWithOptions("source-profile", "继承插件副本", ProfileCopyOptions{Mode: copyModeRegular})
	if err != nil {
		t.Fatalf("CopyWithOptions failed: %v", err)
	}
	gotSettings, err := dao.GetProfileSettings(copied.ProfileId)
	if err != nil {
		t.Fatalf("GetProfileSettings(copied) failed: %v", err)
	}
	if !gotSettings.Configured || len(gotSettings.ExtensionIDs) != 1 || gotSettings.ExtensionIDs[0] != "ext-1" {
		t.Fatalf("copied extension settings = %+v, want configured=true with ext-1", gotSettings)
	}

	// 验证 SetProfileSettings 失败时回滚新副本
	manager.ExtensionDAO = &failingSetExtensionDAO{
		ExtensionDAO: dao,
		setErr:       errors.New("simulated set profile settings failure"),
	}
	beforeCount := len(manager.Profiles)
	if _, err := manager.CopyWithOptions("source-profile", "失败回滚副本", ProfileCopyOptions{Mode: copyModeRegular}); err == nil {
		t.Fatal("expected CopyWithOptions to fail when SetProfileSettings errors")
	}
	if len(manager.Profiles) != beforeCount {
		t.Fatalf("profile count = %d, want %d after rollback", len(manager.Profiles), beforeCount)
	}
}

func TestCopyProfileWithOptionsStripsAllFiveAliasmodeFlagsWhenAbsentFromDefaults(t *testing.T) {
	appRoot := t.TempDir()
	cfg := config.DefaultConfig()
	cfg.Browser.DefaultFingerprintArgs = []string{"--fingerprint-brand=Chrome"}
	manager := NewManager(cfg, appRoot)
	manager.Profiles["src"] = &Profile{
		ProfileId: "src",
		ProxyId:   directProxyID,
		FingerprintArgs: []string{
			"--fingerprint=111",
			"--fingerprint-locale=zh-CN",
			"--fingerprint-timezone=Asia/Shanghai",
			"--fingerprint-webrtc-udp=disable",
			"--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
			"--fingerprint-gpu-host=RTX-4090",
			"--fingerprint-platform=windows",
		},
	}

	copied, err := manager.CopyWithOptions("src", "Aliasmode Reset", ProfileCopyOptions{
		Mode:              copyModeAutoFingerprint,
		AutomationTargets: []string{"locale", "hardware", "network"},
	})
	if err != nil {
		t.Fatalf("CopyWithOptions failed: %v", err)
	}
	for _, flag := range []string{
		"--fingerprint-locale=zh-CN",
		"--fingerprint-timezone=Asia/Shanghai",
		"--fingerprint-webrtc-udp=disable",
		"--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
		"--fingerprint-gpu-host=RTX-4090",
	} {
		assertStringSliceNotContains(t, copied.FingerprintArgs, flag)
	}
	assertStringSliceContains(t, copied.FingerprintArgs, "--fingerprint=111")
	assertStringSliceContains(t, copied.FingerprintArgs, "--fingerprint-platform=windows")
}

func TestCopyProfileInheritsConfiguredEmptyExtensionsAndRollsBackSQLiteOnError(t *testing.T) {
	appRoot := t.TempDir()
	db, err := database.NewDB(filepath.Join(appRoot, "profiles.db"))
	if err != nil {
		t.Fatalf("NewDB failed: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(); err != nil {
		t.Fatalf("Migrate failed: %v", err)
	}
	extDAO := NewSQLiteExtensionDAO(db.GetConn())
	profileDAO := NewSQLiteProfileDAO(db.GetConn())
	if _, err := extDAO.SetProfileSettings("src-empty-manual", nil, true); err != nil {
		t.Fatalf("SetProfileSettings failed: %v", err)
	}

	cfg := config.DefaultConfig()
	cfg.Browser.UserDataRoot = filepath.Join(appRoot, "data")
	manager := NewManager(cfg, appRoot)
	manager.ProfileDAO = profileDAO
	manager.ExtensionDAO = extDAO
	srcProfile := &Profile{
		ProfileId:   "src-empty-manual",
		ProfileName: "Empty Manual Ext",
		UserDataDir: "src-empty-manual",
		ProxyId:     directProxyID,
		ProxyConfig: "direct://",
	}
	if err := profileDAO.Upsert(srcProfile); err != nil {
		t.Fatalf("Upsert src profile failed: %v", err)
	}
	manager.Profiles[srcProfile.ProfileId] = srcProfile

	// 1. configured=true 且 extensionIds=[] 必须完整继承
	copied, err := manager.CopyWithOptions(srcProfile.ProfileId, "Copy Empty Manual", ProfileCopyOptions{Mode: copyModeRegular})
	if err != nil {
		t.Fatalf("CopyWithOptions failed: %v", err)
	}
	gotSettings, err := extDAO.GetProfileSettings(copied.ProfileId)
	if err != nil {
		t.Fatalf("GetProfileSettings failed: %v", err)
	}
	if !gotSettings.Configured || len(gotSettings.ExtensionIDs) != 0 {
		t.Fatalf("copied extension settings = %+v, want configured=true with empty slice", gotSettings)
	}

	// 2. SetProfileSettings 失败时必须从 SQLite 与内存中回滚新副本
	manager.ExtensionDAO = &failingSetExtensionDAO{
		ExtensionDAO: extDAO,
		setErr:       errors.New("sqlite ext write failed"),
	}
	if _, err := manager.CopyWithOptions(srcProfile.ProfileId, "Rollback SQLite", ProfileCopyOptions{Mode: copyModeRegular}); err == nil {
		t.Fatal("expected CopyWithOptions to fail when SetProfileSettings errors")
	}
	persisted, err := profileDAO.List()
	if err != nil {
		t.Fatalf("profileDAO.List failed: %v", err)
	}
	if len(persisted) != 2 {
		t.Fatalf("SQLite profile count = %d, want 2 after rollback", len(persisted))
	}
}
