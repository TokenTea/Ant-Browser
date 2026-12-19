package browser

import (
	"ant-chrome/backend/internal/config"
	"archive/tar"
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

type failingUpsertCoreDAO struct {
	cores []Core
	err   error
}

func (d *failingUpsertCoreDAO) List() ([]Core, error) {
	return append([]Core(nil), d.cores...), nil
}

func (d *failingUpsertCoreDAO) Upsert(core Core) error {
	return d.err
}

func (d *failingUpsertCoreDAO) Delete(coreId string) error {
	return nil
}

func (d *failingUpsertCoreDAO) SetDefault(coreId string) error {
	return nil
}

func buildTestCoreZipBytes(t *testing.T, entries map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range entries {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("zip.Create(%q) failed: %v", name, err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatalf("zip.Write(%q) failed: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip.Close failed: %v", err)
	}
	return buf.Bytes()
}

type tarTestEntry struct {
	Name     string
	Typeflag byte
	Body     string
	Linkname string
}

func buildTestTarFile(t *testing.T, dir string, name string, entries []tarTestEntry) string {
	t.Helper()
	archivePath := filepath.Join(dir, name)
	f, err := os.Create(archivePath)
	if err != nil {
		t.Fatalf("os.Create(%q) failed: %v", archivePath, err)
	}
	defer f.Close()

	tw := tar.NewWriter(f)
	for _, entry := range entries {
		hdr := &tar.Header{
			Name:     entry.Name,
			Typeflag: entry.Typeflag,
			Mode:     0o755,
			Size:     int64(len(entry.Body)),
			Linkname: entry.Linkname,
		}
		if entry.Typeflag == tar.TypeDir {
			hdr.Mode = 0o755
			hdr.Size = 0
		}
		if err := tw.WriteHeader(hdr); err != nil {
			t.Fatalf("tar.WriteHeader(%q) failed: %v", entry.Name, err)
		}
		if entry.Typeflag == tar.TypeReg && len(entry.Body) > 0 {
			if _, err := tw.Write([]byte(entry.Body)); err != nil {
				t.Fatalf("tar.Write(%q) failed: %v", entry.Name, err)
			}
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatalf("tar.Close failed: %v", err)
	}
	return archivePath
}

func TestDownloadCoreSanitizeCoreName(t *testing.T) {
	invalid := []string{
		"",
		"   ",
		".",
		"..",
		"../evil",
		"..\\evil",
		"a/b",
		`a\b`,
		"C:foo",
		"D:\\bar",
		"CON",
		"nul.txt",
		"chrome.",
		"bad*name",
		"bad?name",
		"bad\x00name",
	}
	for _, raw := range invalid {
		if got, err := sanitizeCoreName(raw); err == nil {
			t.Fatalf("sanitizeCoreName(%q) unexpectedly succeeded with %q", raw, got)
		}
	}

	valid := []string{"chrome-148", "aliasmode-chromium-160", "Edge_Portable"}
	for _, raw := range valid {
		got, err := sanitizeCoreName(raw)
		if err != nil || got != raw {
			t.Fatalf("sanitizeCoreName(%q) = (%q, %v), want (%q, nil)", raw, got, err, raw)
		}
	}
}

func TestDownloadCoreTaskRejectsTraversalCoreName(t *testing.T) {
	root := t.TempDir()
	mgr := NewManager(config.DefaultConfig(), root)
	var events []DownloadProgress
	mgr.EventEmitter = func(eventName string, data ...interface{}) {
		if eventName == "download:progress" && len(data) > 0 {
			if p, ok := data[0].(DownloadProgress); ok {
				events = append(events, p)
			}
		}
	}

	mgr.DownloadAndExtractCoreWithEngine(context.Background(), "../escape-core", "http://127.0.0.1:1/unused.zip", "__direct__", CoreEngineFingerprintChromium)

	if len(events) == 0 || events[len(events)-1].Phase != "error" {
		t.Fatalf("expected error download:progress event, got %+v", events)
	}
	if _, err := os.Stat(filepath.Join(root, "escape-core")); !os.IsNotExist(err) {
		t.Fatalf("expected no escaped directory outside chrome root, stat err=%v", err)
	}
}

func TestDownloadCoreRollbackOnSaveCoreFailure(t *testing.T) {
	candidates := CoreExecutableCandidates()
	if len(candidates) == 0 {
		t.Fatal("CoreExecutableCandidates returned empty")
	}
	zipData := buildTestCoreZipBytes(t, map[string]string{
		"chrome-148/" + filepath.ToSlash(candidates[0]): "stub-binary",
	})

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/zip")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(zipData)
	}))
	defer srv.Close()

	root := t.TempDir()
	mgr := NewManager(config.DefaultConfig(), root)
	mgr.CoreDAO = &failingUpsertCoreDAO{err: errors.New("simulated db failure")}

	var events []DownloadProgress
	mgr.EventEmitter = func(eventName string, data ...interface{}) {
		if eventName == "download:progress" && len(data) > 0 {
			if p, ok := data[0].(DownloadProgress); ok {
				events = append(events, p)
			}
		}
	}

	mgr.DownloadAndExtractCoreWithEngine(context.Background(), "chrome-rollback-test", srv.URL+"/chrome.zip", "__direct__", CoreEngineFingerprintChromium)

	if len(events) == 0 || events[len(events)-1].Phase != "error" {
		t.Fatalf("expected final error event when SaveCore fails, got %+v", events)
	}
	if !strings.Contains(events[len(events)-1].Message, "保存配置入库失败") {
		t.Fatalf("unexpected error message: %q", events[len(events)-1].Message)
	}
	targetDir := filepath.Join(root, "chrome", "chrome-rollback-test")
	if _, err := os.Stat(targetDir); !os.IsNotExist(err) {
		t.Fatalf("expected targetDir %q to be rolled back on SaveCore failure, stat err=%v", targetDir, err)
	}
}

func TestDownloadCoreExtractZipClosesReadersAndEnforcesLimits(t *testing.T) {
	dir := t.TempDir()
	zipPath := filepath.Join(dir, "core.zip")
	payload := buildTestCoreZipBytes(t, map[string]string{
		"chrome-148/chrome.exe":   "binary-content",
		"chrome-148/sub/data.txt": "hello-world",
	})
	if err := os.WriteFile(zipPath, payload, 0o644); err != nil {
		t.Fatalf("write zip failed: %v", err)
	}

	dest := filepath.Join(dir, "out")
	if err := extractCoreArchiveAndStripRoot(zipPath, dest, nil); err != nil {
		t.Fatalf("extractCoreArchiveAndStripRoot failed: %v", err)
	}

	// Verify handles were closed immediately by removing extracted files and archive.
	if err := os.RemoveAll(dest); err != nil {
		t.Fatalf("RemoveAll extracted dir failed (leaked handle?): %v", err)
	}

	// Entry count limit.
	if err := extractCoreArchiveWithLimits(zipPath, filepath.Join(dir, "limit-entries"), coreArchiveExtractLimits{
		MaxEntries:           1,
		MaxSingleFileBytes:   1024,
		MaxUncompressedBytes: 4096,
	}, nil); err == nil {
		t.Fatal("expected entry count limit error")
	}

	// Uncompressed total size limit.
	if err := extractCoreArchiveWithLimits(zipPath, filepath.Join(dir, "limit-size"), coreArchiveExtractLimits{
		MaxEntries:           10,
		MaxSingleFileBytes:   1024,
		MaxUncompressedBytes: 10,
	}, nil); err == nil {
		t.Fatal("expected total uncompressed size limit error")
	}

	// Zip-Slip path traversal rejection.
	slipZip := filepath.Join(dir, "slip.zip")
	slipBytes := buildTestCoreZipBytes(t, map[string]string{
		"../../outside.txt": "pwn",
	})
	if err := os.WriteFile(slipZip, slipBytes, 0o644); err != nil {
		t.Fatalf("write slip zip failed: %v", err)
	}
	if err := extractCoreArchiveAndStripRoot(slipZip, filepath.Join(dir, "slip-out"), nil); err == nil {
		t.Fatal("expected Zip-Slip traversal error")
	}

	// Symlink entry inside ZIP must be rejected.
	var symBuf bytes.Buffer
	zw := zip.NewWriter(&symBuf)
	hdr := &zip.FileHeader{Name: "chrome/link", Method: zip.Deflate}
	hdr.SetMode(os.ModeSymlink | 0o777)
	w, err := zw.CreateHeader(hdr)
	if err != nil {
		t.Fatalf("CreateHeader failed: %v", err)
	}
	_, _ = w.Write([]byte("/etc/passwd"))
	_ = zw.Close()
	symZip := filepath.Join(dir, "sym.zip")
	if err := os.WriteFile(symZip, symBuf.Bytes(), 0o644); err != nil {
		t.Fatalf("write sym zip failed: %v", err)
	}
	if err := extractCoreArchiveAndStripRoot(symZip, filepath.Join(dir, "sym-out"), nil); err == nil {
		t.Fatal("expected ZIP symlink rejection error")
	}
}

func TestDownloadCoreExtractTarRejectsEscapingLinksAndEnforcesLimits(t *testing.T) {
	dir := t.TempDir()

	// 1. Direct escaping relative symlink.
	directEscapeTar := buildTestTarFile(t, dir, "direct-escape.tar", []tarTestEntry{
		{Name: "root/evil", Typeflag: tar.TypeSymlink, Linkname: "../../outside"},
	})
	if err := extractCoreArchiveAndStripRoot(directEscapeTar, filepath.Join(dir, "out1"), nil); err == nil {
		t.Fatal("expected direct escaping TAR symlink to be rejected")
	}

	// 2. Absolute symlink.
	absTar := buildTestTarFile(t, dir, "abs.tar", []tarTestEntry{
		{Name: "root/abs", Typeflag: tar.TypeSymlink, Linkname: "/etc/passwd"},
	})
	if err := extractCoreArchiveAndStripRoot(absTar, filepath.Join(dir, "out2"), nil); err == nil {
		t.Fatal("expected absolute TAR symlink to be rejected")
	}

	// 3. Symlink that stays inside dest before stripSingleExtractedRoot, but escapes dest after stripping top-level dir.
	postStripEscapeTar := buildTestTarFile(t, dir, "post-strip-escape.tar", []tarTestEntry{
		{Name: "root/sub/sneaky", Typeflag: tar.TypeSymlink, Linkname: "../../outside"},
	})
	out3 := filepath.Join(dir, "out3")
	if err := extractCoreArchiveAndStripRoot(postStripEscapeTar, out3, nil); err == nil {
		t.Fatal("expected post-strip escaping TAR symlink to be rejected")
	}

	// 4. Escaping hardlink.
	hardlinkEscapeTar := buildTestTarFile(t, dir, "hardlink-escape.tar", []tarTestEntry{
		{Name: "root/hard", Typeflag: tar.TypeLink, Linkname: "../../etc/passwd"},
	})
	if err := extractCoreArchiveAndStripRoot(hardlinkEscapeTar, filepath.Join(dir, "out4"), nil); err == nil {
		t.Fatal("expected escaping TAR hardlink to be rejected")
	}

	// 5. Multi-entry symlink-chain escape when len(topLevels) != 1 (prevents stripSingleExtractedRoot).
	outsideDir := filepath.Join(dir, "outside_dir")
	if err := os.MkdirAll(outsideDir, 0o755); err != nil {
		t.Fatalf("mkdir outside_dir failed: %v", err)
	}
	chainEscapeTar := buildTestTarFile(t, dir, "chain-escape.tar", []tarTestEntry{
		{Name: "other/keep.txt", Typeflag: tar.TypeReg, Body: "keep"},
		{Name: "root/a/b", Typeflag: tar.TypeSymlink, Linkname: "../.."},
		{Name: "root/a/b/c", Typeflag: tar.TypeSymlink, Linkname: "../outside_dir"},
		{Name: "c/pwned.txt", Typeflag: tar.TypeReg, Body: "pwned"},
	})
	chainErr := extractCoreArchiveAndStripRoot(chainEscapeTar, filepath.Join(dir, "out-chain"), nil)
	if chainErr == nil {
		t.Fatal("expected multi-entry TAR symlink-chain escape to be rejected")
	}
	if strings.Contains(chainErr.Error(), "创建符号链接失败") {
		t.Logf("note: os.Symlink unsupported in current environment: %v", chainErr)
	} else if !strings.Contains(chainErr.Error(), "符号链接") {
		t.Fatalf("unexpected error for symlink-chain escape: %v", chainErr)
	}
	if _, err := os.Stat(filepath.Join(outsideDir, "pwned.txt")); !os.IsNotExist(err) {
		t.Fatalf("expected outside_dir/pwned.txt not to be created, stat err=%v", err)
	}

	// 6. Verify EvalSymlinks parent + symlink-target validation directly and with an existing link/junction on disk.
	// When root/a/b points to dest, evalParent of root/a/b/c resolves to evalDestDir, so ../outside_dir must be rejected.
	outJunction := filepath.Join(dir, "out-junction")
	if err := os.MkdirAll(filepath.Join(outJunction, "root", "a"), 0o755); err != nil {
		t.Fatalf("mkdir out-junction failed: %v", err)
	}
	evalOutJunction, err := filepath.EvalSymlinks(outJunction)
	if err != nil {
		t.Fatalf("EvalSymlinks(outJunction) failed: %v", err)
	}
	if err := validateArchiveSymlinkTarget(evalOutJunction, evalOutJunction, "../outside_dir"); err == nil {
		t.Fatal("expected validateArchiveSymlinkTarget to reject ../outside_dir from evalDestDir parent")
	}

	linkPath := filepath.Join(outJunction, "root", "a", "b")
	var linkCreated bool
	if runtime.GOOS == "windows" {
		if err := exec.Command("cmd", "/c", "mklink", "/J", linkPath, outJunction).Run(); err == nil {
			linkCreated = true
		}
	} else {
		if err := os.Symlink("../..", linkPath); err == nil {
			linkCreated = true
		}
	}
	if linkCreated {
		traverseTar := buildTestTarFile(t, dir, "traverse-link.tar", []tarTestEntry{
			{Name: "other/keep.txt", Typeflag: tar.TypeReg, Body: "keep"},
			{Name: "root/a/b/c", Typeflag: tar.TypeSymlink, Linkname: "../outside_dir"},
			{Name: "root/a/b/outside_file.txt", Typeflag: tar.TypeReg, Body: "pwned"},
		})
		if err := extractCoreArchiveAndStripRoot(traverseTar, outJunction, nil); err == nil {
			t.Fatal("expected extraction traversing existing symlink/junction directory to be rejected")
		} else if !strings.Contains(err.Error(), "符号链接") {
			t.Fatalf("unexpected error traversing symlink/junction: %v", err)
		}
	}

	// 7. Regular file write through an existing symlink inside dest must also be rejected.
	regThroughSymlinkTar := buildTestTarFile(t, dir, "reg-through-symlink.tar", []tarTestEntry{
		{Name: "other/keep.txt", Typeflag: tar.TypeReg, Body: "keep"},
		{Name: "root/sub/target.txt", Typeflag: tar.TypeReg, Body: "orig"},
		{Name: "root/link.txt", Typeflag: tar.TypeSymlink, Linkname: "sub/target.txt"},
		{Name: "root/link.txt", Typeflag: tar.TypeReg, Body: "overwritten"},
	})
	outSymReg := filepath.Join(dir, "out-sym-reg")
	if regErr := extractCoreArchiveAndStripRoot(regThroughSymlinkTar, outSymReg, nil); regErr == nil {
		t.Fatal("expected regular file overwrite through symlink to be rejected")
	} else if !strings.Contains(regErr.Error(), "符号链接") {
		t.Fatalf("unexpected error for regular file symlink overwrite: %v", regErr)
	}

	// 8. TAR limits enforcement.
	validTar := buildTestTarFile(t, dir, "valid.tar", []tarTestEntry{
		{Name: "root/a.txt", Typeflag: tar.TypeReg, Body: "1234567890"},
		{Name: "root/b.txt", Typeflag: tar.TypeReg, Body: "1234567890"},
	})
	if err := extractCoreArchiveWithLimits(validTar, filepath.Join(dir, "out5"), coreArchiveExtractLimits{
		MaxEntries:           1,
		MaxSingleFileBytes:   1024,
		MaxUncompressedBytes: 4096,
	}, nil); err == nil {
		t.Fatal("expected TAR max entries limit error")
	}
	if err := extractCoreArchiveWithLimits(validTar, filepath.Join(dir, "out6"), coreArchiveExtractLimits{
		MaxEntries:           10,
		MaxSingleFileBytes:   1024,
		MaxUncompressedBytes: 15,
	}, nil); err == nil {
		t.Fatal("expected TAR max uncompressed bytes limit error")
	}
}
