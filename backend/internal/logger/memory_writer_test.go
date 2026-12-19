package logger

import (
	"testing"
	"time"
)

func TestMemoryWriterRingBufferOrderAndClear(t *testing.T) {
	w := NewMemoryWriter(3)
	base := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)

	for i, msg := range []string{"m1", "m2", "m3", "m4", "m5"} {
		if err := w.Write(&LogEntry{
			Timestamp: base.Add(time.Duration(i) * time.Second),
			Level:     INFO,
			Component: "Test",
			Message:   msg,
		}); err != nil {
			t.Fatalf("Write(%s) error = %v", msg, err)
		}
	}

	got := w.GetEntries()
	if len(got) != 3 {
		t.Fatalf("len(GetEntries()) = %d, want 3", len(got))
	}
	wantMsgs := []string{"m3", "m4", "m5"}
	for i, want := range wantMsgs {
		if got[i].Message != want {
			t.Fatalf("entry[%d].Message = %q, want %q", i, got[i].Message, want)
		}
	}

	w.Clear()
	if afterClear := w.GetEntries(); len(afterClear) != 0 {
		t.Fatalf("len(GetEntries()) after Clear = %d, want 0", len(afterClear))
	}
}
