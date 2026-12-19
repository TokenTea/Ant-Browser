package logger

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestAsyncFileWriterConcurrentWriteAndCloseNoPanic(t *testing.T) {
	logPath := filepath.Join(t.TempDir(), "concurrent.log")
	cfg := DefaultFileWriterConfig(logPath)
	cfg.AsyncQueueSize = 128
	cfg.FlushInterval = 10 * time.Millisecond

	w, err := NewAsyncFileWriter(cfg, NewTextFormatter())
	if err != nil {
		t.Fatalf("NewAsyncFileWriter() error = %v", err)
	}

	const writers = 8
	const perWriter = 100
	var wg sync.WaitGroup
	wg.Add(writers + 1)

	for i := 0; i < writers; i++ {
		go func(id int) {
			defer wg.Done()
			for j := 0; j < perWriter; j++ {
				_ = w.Write(NewLogEntry(INFO, "Test", "concurrent write"))
			}
		}(i)
	}

	go func() {
		defer wg.Done()
		time.Sleep(2 * time.Millisecond)
		if closeErr := w.Close(); closeErr != nil {
			t.Errorf("Close() error = %v", closeErr)
		}
		// 重复关闭应保持幂等
		if closeErr := w.Close(); closeErr != nil {
			t.Errorf("second Close() error = %v", closeErr)
		}
	}()

	wg.Wait()

	if err := w.Write(NewLogEntry(INFO, "Test", "after close")); err == nil {
		t.Fatal("expected Write() after Close() to return error")
	}
}

func TestFileWriterIntegratesRotationManagerReopensAndResetsBuffer(t *testing.T) {
	dir := t.TempDir()
	logPath := filepath.Join(dir, "app.log")
	rm := NewRotationManager(RotationManagerConfig{
		BasePath:   logPath,
		MaxBackups: 2,
		Policy:     NewSizeRotationPolicy(80),
	})

	cfg := DefaultFileWriterConfig(logPath)
	cfg.BufferSize = 32
	cfg.RotationManager = rm

	w, err := NewFileWriter(cfg, NewTextFormatter())
	if err != nil {
		t.Fatalf("NewFileWriter() error = %v", err)
	}
	defer w.Close()

	for i := 0; i < 12; i++ {
		entry := NewLogEntry(INFO, "Rotate", strings.Repeat("x", 40))
		if err := w.Write(entry); err != nil {
			t.Fatalf("Write(%d) error = %v", i, err)
		}
	}
	if err := w.Flush(); err != nil {
		t.Fatalf("Flush() error = %v", err)
	}

	count, err := rm.GetRotatedFileCount()
	if err != nil {
		t.Fatalf("GetRotatedFileCount() error = %v", err)
	}
	if count == 0 {
		t.Fatal("expected at least 1 rotated file, got 0")
	}
	if count > 2 {
		t.Fatalf("rotated file count = %d, want <= MaxBackups(2)", count)
	}

	// 验证分片后当前活动文件可继续写入
	marker := "POST_ROTATE_ACTIVE_MARKER"
	if err := w.Write(NewLogEntry(INFO, "Rotate", marker)); err != nil {
		t.Fatalf("Write(marker) error = %v", err)
	}
	if err := w.Close(); err != nil {
		t.Fatalf("Close() error = %v", err)
	}

	activeBytes, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatalf("ReadFile(active) error = %v", err)
	}
	if !strings.Contains(string(activeBytes), marker) {
		t.Fatalf("active log file missing marker %q after rotation; content=%q", marker, string(activeBytes))
	}
}

func TestRotationManagerCleanupOldFilesIgnoresNotExist(t *testing.T) {
	dir := t.TempDir()
	basePath := filepath.Join(dir, "app.log")
	if err := os.WriteFile(basePath, []byte("active"), 0o644); err != nil {
		t.Fatal(err)
	}

	// 创建 3 个过期且超过 MaxBackups(1) 的分片文件：
	// 第 1 轮 MaxBackups 会删掉旧的 2 个文件，第 2 轮 MaxAge 会再次遍历 files 切片，
	// 必须忽略已不存在文件的 ENOENT。
	oldTime := time.Now().AddDate(0, 0, -10)
	rotatedNames := []string{
		"app.2026-12-01.log",
		"app.2026-12-01.1.log",
		"app.2026-12-01.2.log",
	}
	for i, name := range rotatedNames {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte("old"), 0o644); err != nil {
			t.Fatal(err)
		}
		mt := oldTime.Add(time.Duration(i) * time.Hour)
		if err := os.Chtimes(p, mt, mt); err != nil {
			t.Fatal(err)
		}
	}

	rm := NewRotationManager(RotationManagerConfig{
		BasePath:   basePath,
		MaxBackups: 1,
		MaxAge:     3,
		Policy:     NewSizeRotationPolicy(10),
	})
	if err := rm.cleanupOldFiles(); err != nil {
		t.Fatalf("cleanupOldFiles() error = %v, want nil even when MaxBackups already removed files", err)
	}

	count, err := rm.GetRotatedFileCount()
	if err != nil {
		t.Fatalf("GetRotatedFileCount() error = %v", err)
	}
	if count != 0 {
		t.Fatalf("remaining expired rotated files = %d, want 0", count)
	}
}

func TestTimeRotationUpdatesLastRotateToPreventRepeatRotation(t *testing.T) {
	dir := t.TempDir()
	logPath := filepath.Join(dir, "daily.log")
	if err := os.WriteFile(logPath, []byte("yesterday\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	yesterday := time.Now().AddDate(0, 0, -1)
	if err := os.Chtimes(logPath, yesterday, yesterday); err != nil {
		t.Fatal(err)
	}

	rm := NewRotationManager(RotationManagerConfig{
		BasePath:   logPath,
		MaxBackups: 5,
		Policy:     NewTimeRotationPolicy(Daily),
	})
	w, err := NewFileWriter(FileWriterConfig{
		FilePath:        logPath,
		BufferSize:      256,
		RotationManager: rm,
	}, NewTextFormatter())
	if err != nil {
		t.Fatalf("NewFileWriter() error = %v", err)
	}
	defer w.Close()

	// 连续写入多条同一天的日志，应该只触发 1 次跨天分片
	for i := 0; i < 5; i++ {
		if err := w.Write(NewLogEntry(INFO, "Daily", "entry")); err != nil {
			t.Fatalf("Write(%d) error = %v", i, err)
		}
	}
	count, err := rm.GetRotatedFileCount()
	if err != nil {
		t.Fatalf("GetRotatedFileCount() error = %v", err)
	}
	if count != 1 {
		t.Fatalf("rotated file count = %d, want 1", count)
	}
}

func TestInitWithConfigWiresRotationManagerIntoFileWriter(t *testing.T) {
	logPath := filepath.Join(t.TempDir(), "init.log")
	InitWithConfig(context.Background(), LoggerConfig{
		Level:           "info",
		FileEnabled:     true,
		FilePath:        logPath,
		Format:          "text",
		BufferSize:      1,
		AsyncQueueSize:  32,
		FlushIntervalMs: 50,
		Rotation: RotationConfig{
			Enabled:    true,
			MaxSizeMB:  1,
			MaxBackups: 3,
			MaxAge:     7,
		},
	})
	defer func() { _ = Close() }()

	l := New("InitTest")
	if l.fileWriter == nil {
		t.Fatal("expected fileWriter to be initialized")
	}
	if l.rotationManager == nil {
		t.Fatal("expected rotationManager to be initialized")
	}
	if l.fileWriter.rotationManager != l.rotationManager {
		t.Fatal("expected fileWriter.rotationManager to be wired to logger.rotationManager")
	}
}
