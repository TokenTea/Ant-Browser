package browser

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"

	"ant-chrome/backend/internal/config"
)

func buildProtobufVarint(val uint64) []byte {
	var buf [10]byte
	n := binary.PutUvarint(buf[:], val)
	return buf[:n]
}

func buildProtobufBytesField(fieldNum uint64, payload []byte) []byte {
	tag := (fieldNum << 3) | 2
	out := make([]byte, 0, 16+len(payload))
	out = append(out, buildProtobufVarint(tag)...)
	out = append(out, buildProtobufVarint(uint64(len(payload)))...)
	out = append(out, payload...)
	return out
}

func buildSyntheticCRX3(t *testing.T, rsaDER []byte, ecdsaDER []byte, zipBytes []byte) (string, []byte) {
	t.Helper()
	sum := sha256.Sum256(rsaDER)
	crxIDBytes := sum[:16]
	crxID := extensionIDFromBytes(crxIDBytes)

	signedData := buildProtobufBytesField(1, crxIDBytes)
	var header []byte
	if len(ecdsaDER) > 0 {
		ecdsaProof := buildProtobufBytesField(1, ecdsaDER)
		header = append(header, buildProtobufBytesField(3, ecdsaProof)...)
	}
	rsaProof := buildProtobufBytesField(1, rsaDER)
	header = append(header, buildProtobufBytesField(2, rsaProof)...)
	header = append(header, buildProtobufBytesField(10000, signedData)...)

	var out []byte
	out = append(out, []byte("Cr24")...)
	var ver [4]byte
	binary.LittleEndian.PutUint32(ver[:], 3)
	out = append(out, ver[:]...)
	var hLen [4]byte
	binary.LittleEndian.PutUint32(hLen[:], uint32(len(header)))
	out = append(out, hLen[:]...)
	out = append(out, header...)
	out = append(out, zipBytes...)
	return crxID, out
}

func buildSyntheticCRX2(t *testing.T, rsaDER []byte, zipBytes []byte) (string, []byte) {
	t.Helper()
	sig := []byte("sig-stub")
	var out []byte
	out = append(out, []byte("Cr24")...)
	var hdr [12]byte
	binary.LittleEndian.PutUint32(hdr[0:4], 2)
	binary.LittleEndian.PutUint32(hdr[4:8], uint32(len(rsaDER)))
	binary.LittleEndian.PutUint32(hdr[8:12], uint32(len(sig)))
	out = append(out, hdr[:]...)
	out = append(out, rsaDER...)
	out = append(out, sig...)
	out = append(out, zipBytes...)
	return extensionIDFromPublicKey(rsaDER), out
}

func TestInstallKeylessZipInjectsRSAKeyAndPreservesAcrossUpgrade(t *testing.T) {
	mgr := newIsolationManager(t)

	v1Zip := buildTestZipBytes(t, []testZipEntrySpec{
		{name: "manifest.json", content: []byte(`{"manifest_version":3,"name":"Keyless Ext","version":"1.0.0","description":"same"}`)},
		{name: "bg.js", content: []byte("console.log('v1');")},
	})
	ext1, err := mgr.InstallExtensionPackageBytes("", "ext-v1.zip", v1Zip)
	if err != nil {
		t.Fatalf("InstallExtensionPackageBytes(v1) error = %v", err)
	}
	if ext1.InstallDir != ManagedExtensionRelativeInstallDir(ext1.ExtensionID) {
		t.Fatalf("v1 InstallDir = %q, want relative %q", ext1.InstallDir, ManagedExtensionRelativeInstallDir(ext1.ExtensionID))
	}
	if ext1.PackagePath != "" {
		t.Fatalf("zip install PackagePath = %q, want empty", ext1.PackagePath)
	}

	resolvedDir1 := mgr.ResolveRelativePath(ext1.InstallDir)
	key1 := readExtensionManifestKeyFromDir(resolvedDir1)
	if key1 == "" {
		t.Fatal("expected generated RSA key in unpacked manifest.json")
	}
	if gotID := extensionIDFromBase64Key(key1); gotID != ext1.ExtensionID {
		t.Fatalf("extensionIDFromBase64Key(key1) = %q, want %q", gotID, ext1.ExtensionID)
	}

	v2Zip := buildTestZipBytes(t, []testZipEntrySpec{
		{name: "manifest.json", content: []byte(`{"manifest_version":3,"name":"Keyless Ext","version":"2.0.0","description":"same"}`)},
		{name: "bg.js", content: []byte("console.log('v2');")},
	})
	ext2, err := mgr.InstallExtensionPackageBytes("", "ext-v2.zip", v2Zip)
	if err != nil {
		t.Fatalf("InstallExtensionPackageBytes(v2) error = %v", err)
	}
	if ext2.ExtensionID != ext1.ExtensionID {
		t.Fatalf("v2 ExtensionID = %q, want upgrade to keep %q", ext2.ExtensionID, ext1.ExtensionID)
	}
	key2 := readExtensionManifestKeyFromDir(mgr.ResolveRelativePath(ext2.InstallDir))
	if key2 != key1 {
		t.Fatalf("upgrade lost or changed manifest key: got %q, want %q", key2, key1)
	}
}

func TestInstallKeylessDirectoryInjectsRSAKey(t *testing.T) {
	mgr := newIsolationManager(t)
	srcDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(srcDir, "manifest.json"), []byte(`{"manifest_version":3,"name":"Dir Ext","version":"1.0.0"}`), 0o644); err != nil {
		t.Fatalf("write src manifest: %v", err)
	}

	ext, err := mgr.InstallExtensionDirectory(srcDir)
	if err != nil {
		t.Fatalf("InstallExtensionDirectory error = %v", err)
	}
	if ext.InstallDir != ManagedExtensionRelativeInstallDir(ext.ExtensionID) {
		t.Fatalf("InstallDir = %q, want %q", ext.InstallDir, ManagedExtensionRelativeInstallDir(ext.ExtensionID))
	}
	key := readExtensionManifestKeyFromDir(mgr.ResolveRelativePath(ext.InstallDir))
	if key == "" || extensionIDFromBase64Key(key) != ext.ExtensionID {
		t.Fatalf("directory manifest key invalid: key=%q id=%q", key, ext.ExtensionID)
	}
}

func TestInstallCRX3AndCRX2InjectsMatchingRSAPublicKeyIntoManifest(t *testing.T) {
	mgr := newIsolationManager(t)

	rsaKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("generate rsa key: %v", err)
	}
	rsaDER, err := x509.MarshalPKIXPublicKey(&rsaKey.PublicKey)
	if err != nil {
		t.Fatalf("marshal rsa pubkey: %v", err)
	}
	ecKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate ecdsa key: %v", err)
	}
	ecDER, err := x509.MarshalPKIXPublicKey(&ecKey.PublicKey)
	if err != nil {
		t.Fatalf("marshal ecdsa pubkey: %v", err)
	}

	crxZip := buildTestZipBytes(t, []testZipEntrySpec{
		{name: "manifest.json", content: []byte(`{"manifest_version":3,"name":"CRX3 Ext","version":"1.0.0"}`)},
	})
	crx3ID, crx3Bytes := buildSyntheticCRX3(t, rsaDER, ecDER, crxZip)
	ext3, err := mgr.InstallExtensionPackageBytes("", "sample.crx", crx3Bytes)
	if err != nil {
		t.Fatalf("InstallExtensionPackageBytes(crx3) error = %v", err)
	}
	if ext3.ExtensionID != crx3ID {
		t.Fatalf("crx3 ExtensionID = %q, want %q", ext3.ExtensionID, crx3ID)
	}
	if ext3.PackagePath != ManagedExtensionRelativePackagePath(crx3ID) {
		t.Fatalf("crx3 PackagePath = %q, want %q", ext3.PackagePath, ManagedExtensionRelativePackagePath(crx3ID))
	}
	key3 := readExtensionManifestKeyFromDir(mgr.ResolveRelativePath(ext3.InstallDir))
	if gotID := extensionIDFromBase64Key(key3); gotID != crx3ID {
		t.Fatalf("crx3 injected key derives ID %q, want RSA ID %q (not ECDSA)", gotID, crx3ID)
	}

	rsaKey2, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("generate rsa key2: %v", err)
	}
	rsaDER2, err := x509.MarshalPKIXPublicKey(&rsaKey2.PublicKey)
	if err != nil {
		t.Fatalf("marshal rsa pubkey2: %v", err)
	}
	crx2Zip := buildTestZipBytes(t, []testZipEntrySpec{
		{name: "manifest.json", content: []byte(`{"manifest_version":3,"name":"CRX2 Ext","version":"1.0.0"}`)},
	})
	crx2ID, crx2Bytes := buildSyntheticCRX2(t, rsaDER2, crx2Zip)
	ext2, err := mgr.InstallExtensionPackageBytes("", "sample2.crx", crx2Bytes)
	if err != nil {
		t.Fatalf("InstallExtensionPackageBytes(crx2) error = %v", err)
	}
	if ext2.ExtensionID != crx2ID {
		t.Fatalf("crx2 ExtensionID = %q, want %q", ext2.ExtensionID, crx2ID)
	}
	key2 := readExtensionManifestKeyFromDir(mgr.ResolveRelativePath(ext2.InstallDir))
	if gotID := extensionIDFromBase64Key(key2); gotID != crx2ID {
		t.Fatalf("crx2 injected key derives ID %q, want %q", gotID, crx2ID)
	}
}

func TestUpgradeLegacyKeylessExtensionNeverInjectsKey(t *testing.T) {
	mgr := newIsolationManager(t)

	legacyManifest := []byte(`{"manifest_version":3,"name":"Legacy No Key","version":"1.0.0"}`)
	legacyID := extensionIDFromIdentityManifest(legacyManifest)
	legacyDir := filepath.Join(mgr.AppRoot, "data", "extensions", legacyID)
	if err := os.MkdirAll(legacyDir, 0o755); err != nil {
		t.Fatalf("mkdir legacy dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(legacyDir, "manifest.json"), legacyManifest, 0o644); err != nil {
		t.Fatalf("write legacy manifest: %v", err)
	}
	if err := mgr.ExtensionDAO.Upsert(Extension{
		ExtensionID:  legacyID,
		Name:         "Legacy No Key",
		Version:      "1.0.0",
		ManifestJSON: string(legacyManifest),
		InstallDir:   ManagedExtensionRelativeInstallDir(legacyID),
		Enabled:      true,
	}); err != nil {
		t.Fatalf("upsert legacy extension: %v", err)
	}

	upgradeZip := buildTestZipBytes(t, []testZipEntrySpec{
		{name: "manifest.json", content: []byte(`{"manifest_version":3,"name":"Legacy No Key","version":"2.0.0"}`)},
	})
	upgraded, err := mgr.InstallExtensionPackageBytes("", "legacy-upgrade.zip", upgradeZip)
	if err != nil {
		t.Fatalf("upgrade keyless legacy extension failed: %v", err)
	}
	if upgraded.ExtensionID != legacyID {
		t.Fatalf("upgraded ExtensionID = %q, want %q", upgraded.ExtensionID, legacyID)
	}
	if key := readExtensionManifestKeyFromDir(mgr.ResolveRelativePath(upgraded.InstallDir)); key != "" {
		t.Fatalf("legacy keyless extension unexpectedly got injected key %q", key)
	}
}

func TestMovedFolderSuffixFallbackAndNormalizeManagedPaths(t *testing.T) {
	mgr := newIsolationManager(t)
	mgr.Config = config.DefaultConfig()
	mgr.Config.Browser.UserDataRoot = filepath.Join(mgr.AppRoot, "user-data")

	managedID := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	customID := "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	managedDir := filepath.Join(mgr.AppRoot, "data", "extensions", managedID)
	managedPkg := filepath.Join(mgr.AppRoot, "data", "extensions", "packages", managedID+".crx")
	if err := os.MkdirAll(managedDir, 0o755); err != nil {
		t.Fatalf("mkdir managedDir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(managedDir, "manifest.json"), []byte(`{"manifest_version":3,"name":"Moved","version":"1.0.0"}`), 0o644); err != nil {
		t.Fatalf("write manifest: %v", err)
	}
	if err := os.MkdirAll(filepath.Dir(managedPkg), 0o755); err != nil {
		t.Fatalf("mkdir pkg dir: %v", err)
	}
	if err := os.WriteFile(managedPkg, []byte("Cr24stub"), 0o644); err != nil {
		t.Fatalf("write pkg: %v", err)
	}

	oldRoot := filepath.Join(t.TempDir(), "old-machine-ant-browser")
	oldAbsInstallDir := filepath.Join(oldRoot, "data", "extensions", managedID)
	oldAbsPkgPath := filepath.Join(oldRoot, "data", "extensions", "packages", managedID+".crx")
	customAbsDir := filepath.Join(oldRoot, "custom-unmanaged-ext")

	if err := mgr.ExtensionDAO.Upsert(Extension{
		ExtensionID:    managedID,
		Name:           "Moved",
		Version:        "1.0.0",
		ManifestJSON:   `{"manifest_version":3,"name":"Moved","version":"1.0.0"}`,
		InstallDir:     oldAbsInstallDir,
		PackagePath:    oldAbsPkgPath,
		Enabled:        true,
		DefaultInstall: true,
	}); err != nil {
		t.Fatalf("upsert moved ext: %v", err)
	}
	if err := mgr.ExtensionDAO.Upsert(Extension{
		ExtensionID:  customID,
		Name:         "Custom",
		Version:      "1.0.0",
		ManifestJSON: `{"manifest_version":3,"name":"Custom","version":"1.0.0"}`,
		InstallDir:   customAbsDir,
		Enabled:      true,
	}); err != nil {
		t.Fatalf("upsert custom ext: %v", err)
	}

	profile := &Profile{ProfileId: "p-moved", UserDataDir: "p-moved"}
	loadPaths := mgr.ProfileExtensionLoadPaths(profile)
	if len(loadPaths) != 1 || filepath.Clean(loadPaths[0]) != filepath.Clean(managedDir) {
		t.Fatalf("ProfileExtensionLoadPaths(moved) = %v, want [%q]", loadPaths, managedDir)
	}

	if err := mgr.NormalizeManagedExtensionPaths(); err != nil {
		t.Fatalf("NormalizeManagedExtensionPaths() error = %v", err)
	}
	normalized, err := mgr.ExtensionDAO.Get(managedID)
	if err != nil {
		t.Fatalf("Get(managedID) error = %v", err)
	}
	if normalized.InstallDir != ManagedExtensionRelativeInstallDir(managedID) {
		t.Fatalf("normalized InstallDir = %q, want %q", normalized.InstallDir, ManagedExtensionRelativeInstallDir(managedID))
	}
	if normalized.PackagePath != ManagedExtensionRelativePackagePath(managedID) {
		t.Fatalf("normalized PackagePath = %q, want %q", normalized.PackagePath, ManagedExtensionRelativePackagePath(managedID))
	}
	customAfter, err := mgr.ExtensionDAO.Get(customID)
	if err != nil {
		t.Fatalf("Get(customID) error = %v", err)
	}
	if customAfter.InstallDir != customAbsDir {
		t.Fatalf("unmanaged custom InstallDir changed from %q to %q", customAbsDir, customAfter.InstallDir)
	}

	if err := mgr.removeExtensionFromStoppedProfile(profile, managedID, normalized, nil); err != nil {
		t.Fatalf("removeExtensionFromStoppedProfile with relative InstallDir returned error: %v", err)
	}
}
