package channels

import (
	"bytes"
	"io"
	"os"
	"syscall"
	"testing"
)

func TestUploadProgressReaderReportsFinalTransfer(t *testing.T) {
	payload := bytes.Repeat([]byte("x"), 256*1024)
	updates := make([]UploadProgress, 0, 1)
	reader := NewUploadProgressReader(bytes.NewReader(payload), int64(len(payload)), func(progress UploadProgress) {
		updates = append(updates, progress)
	})

	written, err := io.Copy(io.Discard, reader)
	if err != nil {
		t.Fatalf("copy through progress reader: %v", err)
	}
	if written != int64(len(payload)) {
		t.Fatalf("written bytes = %d, want %d", written, len(payload))
	}
	if len(updates) == 0 {
		t.Fatal("expected at least one upload progress update")
	}
	last := updates[len(updates)-1]
	if last.BytesTransferred != int64(len(payload)) || last.TotalBytes != int64(len(payload)) {
		t.Fatalf("last progress = %+v, want completed transfer", last)
	}
	if last.BytesPerSecond < 0 {
		t.Fatalf("last speed = %f, want non-negative", last.BytesPerSecond)
	}
	if last.Stage != UploadProgressStageAwaitingResponse {
		t.Fatalf("last progress stage = %q, want %q", last.Stage, UploadProgressStageAwaitingResponse)
	}
}

func TestUploadProgressReaderReturnsOriginalReaderWhenDisabled(t *testing.T) {
	reader := bytes.NewReader([]byte("content"))
	if got := NewUploadProgressReader(reader, int64(reader.Len()), nil); got != reader {
		t.Fatal("disabled progress should return the original reader")
	}
}

func TestPlainReaderHidesConcreteFileInterfacesAndReadsContent(t *testing.T) {
	if PlainReader(nil) != nil {
		t.Fatal("PlainReader(nil) must return nil")
	}

	tempPath := t.TempDir() + "/sample.bin"
	payload := []byte("plain-reader-payload")
	if err := os.WriteFile(tempPath, payload, 0o644); err != nil {
		t.Fatal(err)
	}
	file, err := os.Open(tempPath)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()

	wrapped := PlainReader(file)
	if _, isFile := wrapped.(*os.File); isFile {
		t.Fatal("PlainReader must not expose *os.File directly")
	}
	if _, isCloser := wrapped.(io.Closer); isCloser {
		t.Fatal("PlainReader must not expose io.Closer")
	}
	if _, isWriterTo := wrapped.(io.WriterTo); isWriterTo {
		t.Fatal("PlainReader must not expose io.WriterTo")
	}
	if _, isSyscallConn := wrapped.(syscall.Conn); isSyscallConn {
		t.Fatal("PlainReader must not expose syscall.Conn (which triggers net.sendFile)")
	}
	if PlainReader(wrapped) != wrapped {
		t.Fatal("PlainReader should be idempotent on already-wrapped readers")
	}

	got, err := io.ReadAll(wrapped)
	if err != nil {
		t.Fatalf("read PlainReader: %v", err)
	}
	if !bytes.Equal(got, payload) {
		t.Fatalf("read payload = %q, want %q", got, payload)
	}
}
