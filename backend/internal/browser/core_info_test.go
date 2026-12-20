package browser

import (
	"os"
	"path/filepath"
	"testing"
)

func TestGetChromeVersion(t *testing.T) {
	m := &Manager{}

	t.Run("empty path", func(t *testing.T) {
		if got := m.GetChromeVersion("   "); got != "" {
			t.Fatalf("expected empty version, got %q", got)
		}
	})

	t.Run("manifest json", func(t *testing.T) {
		dir := t.TempDir()
		if err := os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(`{"version":"144.0.7559.132"}`), 0o644); err != nil {
			t.Fatal(err)
		}
		if got := m.GetChromeVersion(dir); got != "144.0.7559.132" {
			t.Fatalf("expected 144.0.7559.132, got %q", got)
		}
	})

	t.Run("top-level manifest file", func(t *testing.T) {
		dir := t.TempDir()
		if err := os.WriteFile(filepath.Join(dir, "142.0.7444.175.manifest"), []byte{}, 0o644); err != nil {
			t.Fatal(err)
		}
		if got := m.GetChromeVersion(dir); got != "142.0.7444.175" {
			t.Fatalf("expected 142.0.7444.175, got %q", got)
		}
	})

	t.Run("windows multi version subdirs", func(t *testing.T) {
		dir := t.TempDir()
		for _, sub := range []string{"158.0.4370.61", "159.0.4402.55", "SetupMetrics"} {
			if err := os.Mkdir(filepath.Join(dir, sub), 0o755); err != nil {
				t.Fatal(err)
			}
		}
		if got := m.GetChromeVersion(dir); got != "159.0.4402.55" {
			t.Fatalf("expected 159.0.4402.55, got %q", got)
		}
	})

	t.Run("numeric segment comparison", func(t *testing.T) {
		dir := t.TempDir()
		for _, sub := range []string{"99.0.1.1", "100.0.1.1"} {
			if err := os.Mkdir(filepath.Join(dir, sub), 0o755); err != nil {
				t.Fatal(err)
			}
		}
		if got := m.GetChromeVersion(dir); got != "100.0.1.1" {
			t.Fatalf("expected 100.0.1.1, got %q", got)
		}
	})

	t.Run("executable path resolves parent dir with nested manifest", func(t *testing.T) {
		dir := t.TempDir()
		exe := filepath.Join(dir, "chrome.exe")
		if err := os.WriteFile(exe, []byte{}, 0o644); err != nil {
			t.Fatal(err)
		}
		verDir := filepath.Join(dir, "159.0.8154.59")
		if err := os.Mkdir(verDir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(verDir, "159.0.8154.59.manifest"), []byte{}, 0o644); err != nil {
			t.Fatal(err)
		}
		if got := m.GetChromeVersion(exe); got != "159.0.8154.59" {
			t.Fatalf("expected 159.0.8154.59, got %q", got)
		}
	})

	t.Run("non-version dirs only", func(t *testing.T) {
		dir := t.TempDir()
		for _, sub := range []string{"SetupMetrics", "Dictionaries", "1.2.3"} {
			if err := os.Mkdir(filepath.Join(dir, sub), 0o755); err != nil {
				t.Fatal(err)
			}
		}
		if got := m.GetChromeVersion(dir); got != "" {
			t.Fatalf("expected empty version, got %q", got)
		}
	})
}
