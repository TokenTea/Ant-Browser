package browser

import (
	"archive/zip"
	"bytes"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"ant-chrome/backend/internal/config"
)

type testZipEntrySpec struct {
	name    string
	content []byte
	mode    os.FileMode
}

func buildTestZipBytes(t *testing.T, entries []testZipEntrySpec) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, item := range entries {
		header := &zip.FileHeader{
			Name:   item.name,
			Method: zip.Deflate,
		}
		if item.mode != 0 {
			header.SetMode(item.mode)
		}
		w, err := zw.CreateHeader(header)
		if err != nil {
			t.Fatalf("CreateHeader(%s) failed: %v", item.name, err)
		}
		if len(item.content) > 0 {
			if _, err := w.Write(item.content); err != nil {
				t.Fatalf("Write(%s) failed: %v", item.name, err)
			}
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("Close zip writer failed: %v", err)
	}
	return buf.Bytes()
}

func buildTinyPNGBytes(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 1, 1))
	img.Set(0, 0, color.RGBA{R: 10, G: 20, B: 30, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("png.Encode failed: %v", err)
	}
	return buf.Bytes()
}

func TestExtensionZipStripsCommonWrapperDirAcrossAllEntries(t *testing.T) {
	manifestJSON := []byte(`{
  "manifest_version": 3,
  "name": "__MSG_extName__",
  "version": "1.2.3",
  "description": "__MSG_extDesc__",
  "default_locale": "en",
  "icons": {"16": "assets/icon16.png"}
}`)
	messagesJSON := []byte(`{
  "extName": {"message": "Wrapped Ext"},
  "extDesc": {"message": "Nested locale resolved"}
}`)
	pngBytes := buildTinyPNGBytes(t)

	zipData := buildTestZipBytes(t, []testZipEntrySpec{
		{name: "my-wrapper-dir/manifest.json", content: manifestJSON},
		{name: "my-wrapper-dir/_locales/en/messages.json", content: messagesJSON},
		{name: "my-wrapper-dir/assets/icon16.png", content: pngBytes},
		{name: "my-wrapper-dir/scripts/bg.js", content: []byte("console.log('ok');")},
	})

	appRoot := t.TempDir()
	mgr := NewManager(config.DefaultConfig(), appRoot)
	ext, err := mgr.InstallExtensionPackageBytes("", "local.zip", zipData)
	if err != nil {
		t.Fatalf("InstallExtensionPackageBytes failed: %v", err)
	}
	if ext.Name != "Wrapped Ext" || ext.Description != "Nested locale resolved" {
		t.Fatalf("resolved extension metadata = %+v, want localized name & description", ext)
	}
	if !strings.HasPrefix(ext.IconDataURL, "data:image/png;base64,") {
		t.Fatalf("IconDataURL = %q, want png data url", ext.IconDataURL)
	}

	wantRelDir := ManagedExtensionRelativeInstallDir(ext.ExtensionID)
	if ext.InstallDir != wantRelDir {
		t.Fatalf("InstallDir = %q, want %q", ext.InstallDir, wantRelDir)
	}
	resolvedInstallDir := mgr.ResolveRelativePath(ext.InstallDir)
	for _, rel := range []string{
		"manifest.json",
		filepath.Join("_locales", "en", "messages.json"),
		filepath.Join("assets", "icon16.png"),
		filepath.Join("scripts", "bg.js"),
	} {
		if _, err := os.Stat(filepath.Join(resolvedInstallDir, rel)); err != nil {
			t.Fatalf("expected stripped file %q missing: %v", rel, err)
		}
	}
	if _, err := os.Stat(filepath.Join(resolvedInstallDir, "my-wrapper-dir")); !os.IsNotExist(err) {
		t.Fatalf("wrapper dir should not remain inside installDir, stat err = %v", err)
	}
}

func TestExtensionZipRejectsMixedTopLevelDirsWithoutRootManifest(t *testing.T) {
	zipData := buildTestZipBytes(t, []testZipEntrySpec{
		{name: "dirA/manifest.json", content: []byte(`{"name":"A","version":"1.0.0"}`)},
		{name: "dirB/extra.txt", content: []byte("stray")},
	})

	if _, err := readExtensionManifestFromZip(zipData); err == nil {
		t.Fatal("expected error when top-level dirs are not unified and root manifest.json is missing")
	}
	if err := replaceExtensionDirFromZip(zipData, filepath.Join(t.TempDir(), "ext")); err == nil {
		t.Fatal("replaceExtensionDirFromZip expected error without unified root or root manifest.json")
	}
}

func TestExtensionZipRejectsSymlinksAndZipSlip(t *testing.T) {
	symlinkZip := buildTestZipBytes(t, []testZipEntrySpec{
		{name: "manifest.json", content: []byte(`{"name":"Sym","version":"1.0.0"}`)},
		{name: "evil-link", content: []byte("/etc/passwd"), mode: os.ModeSymlink | 0o777},
	})
	if err := replaceExtensionDirFromZip(symlinkZip, filepath.Join(t.TempDir(), "sym")); err == nil || !strings.Contains(err.Error(), "符号链接") {
		t.Fatalf("replaceExtensionDirFromZip(symlink) error = %v, want symlink rejection", err)
	}

	zipSlipZip := buildTestZipBytes(t, []testZipEntrySpec{
		{name: "manifest.json", content: []byte(`{"name":"Slip","version":"1.0.0"}`)},
		{name: "../outside.txt", content: []byte("evil")},
	})
	if err := replaceExtensionDirFromZip(zipSlipZip, filepath.Join(t.TempDir(), "slip")); err == nil || !strings.Contains(err.Error(), "非法路径") {
		t.Fatalf("replaceExtensionDirFromZip(zip-slip) error = %v, want zip-slip rejection", err)
	}
}

func TestExtensionZipRejectsCumulativeUncompressedSizeOverLimit(t *testing.T) {
	chunk := bytes.Repeat([]byte("A"), 512)
	zipData := buildTestZipBytes(t, []testZipEntrySpec{
		{name: "manifest.json", content: []byte(`{"name":"Big","version":"1.0.0"}`)},
		{name: "a.bin", content: chunk},
		{name: "b.bin", content: chunk},
	})

	// Total uncompressed bytes = len(manifest) + 1024 > 900 bytes limit.
	err := replaceExtensionDirFromZipWithLimits(zipData, filepath.Join(t.TempDir(), "big"), 900, 100)
	if err == nil || !strings.Contains(err.Error(), "超过限制") {
		t.Fatalf("replaceExtensionDirFromZipWithLimits error = %v, want cumulative size limit rejection", err)
	}
}
