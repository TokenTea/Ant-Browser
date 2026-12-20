package backend

import (
	"os"
	"path/filepath"
	"testing"
)

func TestResolveOpenableBackupPath(t *testing.T) {
	app := &App{}
	dir := t.TempDir()

	// Accepts existing directory.
	gotDir, err := app.resolveOpenableBackupPath(dir)
	if err != nil {
		t.Fatalf("expected directory to be accepted, got error: %v", err)
	}
	wantDir, _ := filepath.Abs(dir)
	if gotDir != wantDir {
		t.Fatalf("got dir %q, want %q", gotDir, wantDir)
	}

	// Accepts existing regular .zip file.
	zipPath := filepath.Join(dir, "sample.zip")
	if err := os.WriteFile(zipPath, []byte("zip-placeholder"), 0600); err != nil {
		t.Fatalf("write zip placeholder: %v", err)
	}
	gotZip, err := app.resolveOpenableBackupPath(zipPath)
	if err != nil {
		t.Fatalf("expected zip file to be accepted, got error: %v", err)
	}
	wantZip, _ := filepath.Abs(zipPath)
	if gotZip != wantZip {
		t.Fatalf("got zip %q, want %q", gotZip, wantZip)
	}

	// Rejects non-zip file.
	txtPath := filepath.Join(dir, "notes.txt")
	if err := os.WriteFile(txtPath, []byte("not a zip"), 0600); err != nil {
		t.Fatalf("write txt placeholder: %v", err)
	}
	if _, err := app.resolveOpenableBackupPath(txtPath); err == nil {
		t.Fatal("expected non-zip file to be rejected")
	}

	// Rejects missing path.
	missingPath := filepath.Join(dir, "does-not-exist.zip")
	if _, err := app.resolveOpenableBackupPath(missingPath); err == nil {
		t.Fatal("expected missing path to be rejected")
	}

	// Rejects empty path.
	if _, err := app.resolveOpenableBackupPath("   "); err == nil {
		t.Fatal("expected empty path to be rejected")
	}
}
