//go:build windows
// +build windows

package backend

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestResolveMainApplicationWindowIconPath(t *testing.T) {
	t.Run("prefers existing disk icon in appRoot", func(t *testing.T) {
		root := t.TempDir()
		existing := filepath.Join(root, "AntBrowser.ico")
		if err := os.WriteFile(existing, []byte("disk-ico"), 0o600); err != nil {
			t.Fatalf("write existing ico: %v", err)
		}

		got := resolveMainApplicationWindowIconPath(root, []byte("embedded-ico"))
		if got != existing {
			t.Fatalf("resolveMainApplicationWindowIconPath() = %q, want %q", got, existing)
		}
	})

	t.Run("writes fallback icon into data cache and reuses matching file", func(t *testing.T) {
		root := t.TempDir()
		payload := []byte("embedded-ico-v1")

		first := resolveMainApplicationWindowIconPath(root, payload)
		want := filepath.Join(root, "data", "cache", "app-icon.ico")
		if first != want {
			t.Fatalf("first resolve = %q, want %q", first, want)
		}
		data, err := os.ReadFile(want)
		if err != nil {
			t.Fatalf("read fallback ico: %v", err)
		}
		if !bytes.Equal(data, payload) {
			t.Fatalf("fallback ico content mismatch: got %q, want %q", data, payload)
		}

		second := resolveMainApplicationWindowIconPath(root, payload)
		if second != want {
			t.Fatalf("second resolve = %q, want %q", second, want)
		}
	})

	t.Run("returns empty when no disk icon and no fallback bytes", func(t *testing.T) {
		root := t.TempDir()
		if got := resolveMainApplicationWindowIconPath(root, nil); got != "" {
			t.Fatalf("resolveMainApplicationWindowIconPath(empty) = %q, want empty", got)
		}
	})
}

func TestSelectMainApplicationWindowWithTitles(t *testing.T) {
	titles := map[uintptr]string{
		1: "Other",
		2: "Ant Browser",
		3: "Ant Browser",
		4: "Ant Browser",
	}
	titleOf := func(hwnd uintptr) string { return titles[hwnd] }

	t.Run("prefers visible matching title over hidden matching title", func(t *testing.T) {
		candidates := []profileWindowMarkerWindow{
			{hwnd: 2, visible: false, titled: true},
			{hwnd: 3, visible: true, titled: true},
		}
		got, ok := selectMainApplicationWindowWithTitles(candidates, "Ant Browser", titleOf)
		if !ok || got.hwnd != 3 {
			t.Fatalf("got (%v, %v), want hwnd 3", got.hwnd, ok)
		}
	})

	t.Run("selects hidden unowned matching title during early startup", func(t *testing.T) {
		candidates := []profileWindowMarkerWindow{
			{hwnd: 1, visible: true, titled: true},
			{hwnd: 4, visible: false, owned: true, titled: true},
			{hwnd: 2, visible: false, owned: false, titled: true},
		}
		got, ok := selectMainApplicationWindowWithTitles(candidates, "Ant Browser", titleOf)
		if !ok || got.hwnd != 2 {
			t.Fatalf("got (%v, %v), want hwnd 2", got.hwnd, ok)
		}
	})

	t.Run("falls back to visible unowned titled window when title does not match", func(t *testing.T) {
		candidates := []profileWindowMarkerWindow{
			{hwnd: 2, visible: false, titled: true},
			{hwnd: 1, visible: true, titled: true},
		}
		got, ok := selectMainApplicationWindowWithTitles(candidates, "Missing", titleOf)
		if !ok || got.hwnd != 1 {
			t.Fatalf("got (%v, %v), want hwnd 1", got.hwnd, ok)
		}
	})
}
