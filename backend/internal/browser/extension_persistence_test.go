package browser

import (
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/database"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func seedLegacyProfileExtensionRegistration(t *testing.T, userDataDir string, runtimeID string, version string) string {
	t.Helper()
	codePath := filepath.Join(userDataDir, "Default", "Extensions", runtimeID, version+"_0")
	if err := os.MkdirAll(codePath, 0o755); err != nil {
		t.Fatalf("MkdirAll code returned error: %v", err)
	}
	if err := os.WriteFile(filepath.Join(codePath, "manifest.json"), []byte(`{"name":"Test","version":"`+version+`"}`), 0o644); err != nil {
		t.Fatalf("WriteFile manifest returned error: %v", err)
	}
	root := profileExtensionJSON{
		"extensions": profileExtensionJSON{
			"settings": profileExtensionJSON{
				runtimeID: profileExtensionJSON{
					"location": 1,
					"path":     filepath.Join("Extensions", runtimeID, version+"_0"),
					"manifest": profileExtensionJSON{"version": version},
				},
			},
		},
		"protection": profileExtensionJSON{
			"macs": profileExtensionJSON{
				"extensions": profileExtensionJSON{
					"settings":                profileExtensionJSON{runtimeID: "hmac"},
					"settings_encrypted_hash": profileExtensionJSON{runtimeID: "hash"},
				},
			},
		},
	}
	if err := writeProfileJSON(filepath.Join(userDataDir, "Default", "Secure Preferences"), root); err != nil {
		t.Fatalf("writeProfileJSON returned error: %v", err)
	}
	return codePath
}

func hasProfileExtensionRegistration(t *testing.T, userDataDir string, runtimeID string) bool {
	t.Helper()
	root, err := readProfileJSON(filepath.Join(userDataDir, "Default", "Secure Preferences"), false)
	if err != nil || root == nil {
		return false
	}
	extensions, ok := root["extensions"].(map[string]any)
	if !ok {
		return false
	}
	settings, ok := extensions["settings"].(map[string]any)
	if !ok {
		return false
	}
	_, exists := settings[runtimeID]
	return exists
}

func TestCleanupProfileExtensionRuntimeKeepsWorkflowStorageAndRemovesRegistration(t *testing.T) {
	userDataDir := t.TempDir()
	runtimeID := "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	codePath := seedLegacyProfileExtensionRegistration(t, userDataDir, runtimeID, "1.0.0")
	workflowPath := filepath.Join(userDataDir, "Default", "Local Extension Settings", runtimeID, "workflow.json")
	if err := os.MkdirAll(filepath.Dir(workflowPath), 0o755); err != nil {
		t.Fatalf("MkdirAll workflow returned error: %v", err)
	}
	if err := os.WriteFile(workflowPath, []byte("workflow"), 0o644); err != nil {
		t.Fatalf("WriteFile workflow returned error: %v", err)
	}
	if err := cleanupProfileExtensionRuntime(userDataDir, runtimeID); err != nil {
		t.Fatalf("cleanupProfileExtensionRuntime returned error: %v", err)
	}
	if _, err := os.Stat(codePath); !os.IsNotExist(err) {
		t.Fatalf("code path still exists, stat error = %v", err)
	}
	if _, err := os.Stat(workflowPath); err != nil {
		t.Fatalf("workflow storage was removed: %v", err)
	}
	if hasProfileExtensionRegistration(t, userDataDir, runtimeID) {
		t.Fatal("profile extension registration still exists after cleanup")
	}
	root, err := readProfileJSON(filepath.Join(userDataDir, "Default", "Secure Preferences"), false)
	if err != nil {
		t.Fatalf("readProfileJSON returned error: %v", err)
	}
	data, _ := json.Marshal(root)
	if len(data) == 0 {
		t.Fatal("Secure Preferences was unexpectedly empty")
	}
}

func TestSaveProfileExtensionSettingsRejectsDetectedRuntime(t *testing.T) {
	appRoot := t.TempDir()
	runtimeID := `bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb`
	manager := NewManager(config.DefaultConfig(), appRoot)
	manager.Profiles[`profile`] = &Profile{ProfileId: `profile`, ProfileName: `Profile`}
	manager.ProfileRuntimeDetector = func(*Profile) bool { return true }
	manager.ExtensionDAO = newTestExtensionDAO(t, appRoot)
	if err := manager.ExtensionDAO.Upsert(Extension{
		ExtensionID: runtimeID,
		Name:        `Persistent test`,
		Version:     `1.0.0`,
		InstallMode: ExtensionInstallModePersistent,
	}); err != nil {
		t.Fatalf(`Upsert returned error: %v`, err)
	}
	if _, err := manager.ExtensionDAO.SetProfileSettings(`profile`, []string{runtimeID}, true); err != nil {
		t.Fatalf(`SetProfileSettings returned error: %v`, err)
	}

	if _, err := manager.SaveProfileExtensionSettings(`profile`, nil, true); err == nil {
		t.Fatal(`SaveProfileExtensionSettings unexpectedly allowed a detected runtime`)
	}
	settings, err := manager.ExtensionDAO.GetProfileSettings(`profile`)
	if err != nil {
		t.Fatalf(`GetProfileSettings returned error: %v`, err)
	}
	if len(settings.ExtensionIDs) != 1 || settings.ExtensionIDs[0] != runtimeID || !settings.Configured {
		t.Fatalf(`profile settings changed after rejected save: %#v`, settings)
	}
}

func TestSaveProfileExtensionSettingsOnlyTouchesTargetProfile(t *testing.T) {
	appRoot := t.TempDir()
	runtimeID := "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	version := "1.0.0"
	profileAPath := filepath.Join(appRoot, "profile-a")
	profileBPath := filepath.Join(appRoot, "profile-b")
	for _, userDataDir := range []string{profileAPath, profileBPath} {
		seedLegacyProfileExtensionRegistration(t, userDataDir, runtimeID, version)
	}

	manager := NewManager(config.DefaultConfig(), appRoot)
	manager.Profiles = map[string]*Profile{
		"profile-a": {ProfileId: "profile-a", ProfileName: "A", UserDataDir: profileAPath},
		"profile-b": {ProfileId: "profile-b", ProfileName: "B", UserDataDir: profileBPath},
	}
	manager.ExtensionDAO = newTestExtensionDAO(t, appRoot)
	extension := Extension{
		ExtensionID: runtimeID,
		Name:        "Test",
		Version:     version,
		InstallMode: ExtensionInstallModePersistent,
		Enabled:     true,
	}
	if err := manager.ExtensionDAO.Upsert(extension); err != nil {
		t.Fatalf("Upsert returned error: %v", err)
	}
	for _, profileID := range []string{"profile-a", "profile-b"} {
		if _, err := manager.ExtensionDAO.SetProfileSettings(profileID, []string{runtimeID}, true); err != nil {
			t.Fatalf("SetProfileSettings returned error: %v", err)
		}
		if err := manager.ExtensionDAO.UpsertProfileExtensionRuntime(ProfileExtensionRuntime{
			ProfileID:          profileID,
			ExtensionID:        runtimeID,
			RuntimeExtensionID: runtimeID,
			InstallMode:        ExtensionInstallModePersistent,
			InstalledVersion:   version,
			Status:             ExtensionRuntimeStatusInstalled,
		}); err != nil {
			t.Fatalf("UpsertProfileExtensionRuntime returned error: %v", err)
		}
	}

	if _, err := manager.SaveProfileExtensionSettings("profile-a", nil, true); err != nil {
		t.Fatalf("SaveProfileExtensionSettings returned error: %v", err)
	}
	if _, err := os.Stat(filepath.Join(profileAPath, "Default", "Extensions", runtimeID)); !os.IsNotExist(err) {
		t.Fatalf("profile A extension code still exists, stat error = %v", err)
	}
	if _, err := os.Stat(filepath.Join(profileBPath, "Default", "Extensions", runtimeID)); err != nil {
		t.Fatalf("profile B extension code was removed: %v", err)
	}
	if hasProfileExtensionRegistration(t, profileAPath, runtimeID) {
		t.Fatal("profile A extension registration still exists")
	}
	if !hasProfileExtensionRegistration(t, profileBPath, runtimeID) {
		t.Fatal("profile B extension registration was removed")
	}
	profileARuntime, err := manager.ExtensionDAO.GetProfileExtensionRuntime("profile-a", runtimeID)
	if err != nil {
		t.Fatalf("Get profile A runtime returned error: %v", err)
	}
	if profileARuntime.Status != ExtensionRuntimeStatusDisabled {
		t.Fatalf("profile A runtime status = %q, want disabled", profileARuntime.Status)
	}
	profileBRuntime, err := manager.ExtensionDAO.GetProfileExtensionRuntime("profile-b", runtimeID)
	if err != nil {
		t.Fatalf("Get profile B runtime returned error: %v", err)
	}
	if profileBRuntime.Status != ExtensionRuntimeStatusInstalled {
		t.Fatalf("profile B runtime status = %q, want installed", profileBRuntime.Status)
	}
}

func TestSaveProfileExtensionSettingsPreservesInheritedDefault(t *testing.T) {
	appRoot := t.TempDir()
	userDataDir := filepath.Join(appRoot, "profile")
	runtimeID := "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	version := "1.0.0"
	seedLegacyProfileExtensionRegistration(t, userDataDir, runtimeID, version)

	manager := NewManager(config.DefaultConfig(), appRoot)
	manager.Profiles["profile"] = &Profile{ProfileId: "profile", ProfileName: "Profile", UserDataDir: userDataDir}
	manager.ExtensionDAO = newTestExtensionDAO(t, appRoot)
	if err := manager.ExtensionDAO.Upsert(Extension{
		ExtensionID: runtimeID,
		Name:        "Test",
		Version:     version,
		InstallMode: ExtensionInstallModePersistent,
		Enabled:     true,
	}); err != nil {
		t.Fatalf("Upsert returned error: %v", err)
	}
	if err := manager.ExtensionDAO.SetDefaultInstall(runtimeID, true); err != nil {
		t.Fatalf("SetDefaultInstall returned error: %v", err)
	}
	if _, err := manager.ExtensionDAO.SetProfileSettings("profile", []string{runtimeID}, true); err != nil {
		t.Fatalf("SetProfileSettings returned error: %v", err)
	}
	if err := manager.ExtensionDAO.UpsertProfileExtensionRuntime(ProfileExtensionRuntime{
		ProfileID:          "profile",
		ExtensionID:        runtimeID,
		RuntimeExtensionID: runtimeID,
		InstallMode:        ExtensionInstallModePersistent,
		InstalledVersion:   version,
		Status:             ExtensionRuntimeStatusInstalled,
	}); err != nil {
		t.Fatalf("UpsertProfileExtensionRuntime returned error: %v", err)
	}

	settings, err := manager.SaveProfileExtensionSettings("profile", nil, false)
	if err != nil {
		t.Fatalf("SaveProfileExtensionSettings returned error: %v", err)
	}
	if settings.Configured {
		t.Fatal("profile settings remain explicitly configured")
	}
	if _, err := os.Stat(filepath.Join(userDataDir, "Default", "Extensions", runtimeID)); err != nil {
		t.Fatalf("inherited default extension code was removed: %v", err)
	}
	runtimeState, err := manager.ExtensionDAO.GetProfileExtensionRuntime("profile", runtimeID)
	if err != nil {
		t.Fatalf("GetProfileExtensionRuntime returned error: %v", err)
	}
	if runtimeState.Status != ExtensionRuntimeStatusInstalled {
		t.Fatalf("runtime status = %q, want installed", runtimeState.Status)
	}
}

func TestExtensionIDFromCRX2PublicKey(t *testing.T) {
	publicKey := []byte("test-public-key")
	data := make([]byte, 16+len(publicKey)+4)
	copy(data[:4], []byte("Cr24"))
	binary.LittleEndian.PutUint32(data[4:8], 2)
	binary.LittleEndian.PutUint32(data[8:12], uint32(len(publicKey)))
	binary.LittleEndian.PutUint32(data[12:16], 4)
	copy(data[16:], publicKey)
	if extensionIDFromCRX(data) == "" {
		t.Fatal("extensionIDFromCRX returned empty ID for valid CRX2 header")
	}
}

func TestExtensionIDFromCRX3DeclaredID(t *testing.T) {
	rawID, err := hex.DecodeString("8d5ff66de04dc50615ad5a0d2f1b9220")
	if err != nil {
		t.Fatalf("DecodeString returned error: %v", err)
	}
	signedHeaderData := appendCRX3LengthDelimitedField(nil, 1, rawID)
	header := appendCRX3LengthDelimitedField(nil, 10000, signedHeaderData)
	data := make([]byte, 12+len(header))
	copy(data[:4], []byte("Cr24"))
	binary.LittleEndian.PutUint32(data[4:8], 3)
	binary.LittleEndian.PutUint32(data[8:12], uint32(len(header)))
	copy(data[12:], header)

	const want = "infppggnoaenmfagbfknfkancpbljcca"
	if got := extensionIDFromCRX(data); got != want {
		t.Fatalf("extensionIDFromCRX = %q, want %q", got, want)
	}
}

func appendCRX3LengthDelimitedField(data []byte, fieldNumber uint64, value []byte) []byte {
	data = appendCRX3Varint(data, fieldNumber<<3|2)
	data = appendCRX3Varint(data, uint64(len(value)))
	return append(data, value...)
}

func appendCRX3Varint(data []byte, value uint64) []byte {
	for value >= 0x80 {
		data = append(data, byte(value)|0x80)
		value >>= 7
	}
	return append(data, byte(value))
}

func TestLegacyDirectorySourceUsesPersistentInstallMode(t *testing.T) {
	appRoot := t.TempDir()
	directorySource := filepath.Join(appRoot, "source-extension")
	if err := os.MkdirAll(directorySource, 0o755); err != nil {
		t.Fatalf("MkdirAll returned error: %v", err)
	}
	manager := NewManager(config.DefaultConfig(), appRoot)
	if manager == nil {
		t.Fatal("NewManager returned nil")
	}

	dao := newTestExtensionDAO(t, appRoot)
	manager.ExtensionDAO = dao
	legacy := Extension{
		ExtensionID: "cccccccccccccccccccccccccccccccc",
		Name:        "legacy directory",
		Version:     "1.0.0",
		SourceURL:   directorySource,
		InstallDir:  filepath.Join(appRoot, "stored-extension"),
		Enabled:     true,
	}
	if err := dao.Upsert(legacy); err != nil {
		t.Fatalf("Upsert returned error: %v", err)
	}
	stored, err := dao.Get(legacy.ExtensionID)
	if err != nil {
		t.Fatalf("Get returned error: %v", err)
	}
	if stored.InstallMode != ExtensionInstallModePersistent {
		t.Fatalf("legacy InstallMode = %q, want persistent", stored.InstallMode)
	}
}

func newTestExtensionDAO(t *testing.T, appRoot string) *SQLiteExtensionDAO {
	t.Helper()
	db, err := database.NewDB(filepath.Join(appRoot, "extensions.db"))
	if err != nil {
		t.Fatalf("NewDB returned error: %v", err)
	}
	if err := db.Migrate(); err != nil {
		db.Close()
		t.Fatalf("Migrate returned error: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return NewSQLiteExtensionDAO(db.GetConn())
}
