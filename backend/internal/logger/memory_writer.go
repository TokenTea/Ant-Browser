package logger

import "sync"

const defaultMemoryBufferSize = 2000

// MemoryLogEntry 内存日志条目（供前端消费）
type MemoryLogEntry struct {
	Time      string                 `json:"time"`
	Level     string                 `json:"level"`
	Component string                 `json:"component"`
	Message   string                 `json:"message"`
	Fields    map[string]interface{} `json:"fields,omitempty"`
}

// MemoryWriter 固定容量内存环形缓冲写入器，线程安全
type MemoryWriter struct {
	mu      sync.RWMutex
	entries []MemoryLogEntry
	head    int
	count   int
	maxSize int
}

var globalMemoryWriter *MemoryWriter

func init() {
	globalMemoryWriter = NewMemoryWriter(defaultMemoryBufferSize)
}

// NewMemoryWriter 创建指定容量的内存环形缓冲写入器
func NewMemoryWriter(maxSize int) *MemoryWriter {
	if maxSize <= 0 {
		maxSize = defaultMemoryBufferSize
	}
	return &MemoryWriter{
		entries: make([]MemoryLogEntry, maxSize),
		maxSize: maxSize,
	}
}

// GetMemoryWriter 获取全局内存写入器
func GetMemoryWriter() *MemoryWriter {
	return globalMemoryWriter
}

func (w *MemoryWriter) Write(entry *LogEntry) error {
	if entry == nil {
		return nil
	}
	w.mu.Lock()
	defer w.mu.Unlock()

	item := MemoryLogEntry{
		Time:      entry.Timestamp.Format("2006-01-02 15:04:05"),
		Level:     entry.Level.String(),
		Component: entry.Component,
		Message:   entry.Message,
		Fields:    entry.Fields,
	}
	if w.count < w.maxSize {
		idx := (w.head + w.count) % w.maxSize
		w.entries[idx] = item
		w.count++
		return nil
	}
	w.entries[w.head] = item
	w.head = (w.head + 1) % w.maxSize
	return nil
}

func (w *MemoryWriter) Close() error { return nil }

// GetEntries 返回所有缓冲日志（按时间升序，最新在后）
func (w *MemoryWriter) GetEntries() []MemoryLogEntry {
	w.mu.RLock()
	defer w.mu.RUnlock()
	if w.count == 0 {
		return []MemoryLogEntry{}
	}
	result := make([]MemoryLogEntry, w.count)
	firstPart := w.maxSize - w.head
	if firstPart >= w.count {
		copy(result, w.entries[w.head:w.head+w.count])
		return result
	}
	copy(result, w.entries[w.head:])
	copy(result[firstPart:], w.entries[:w.count-firstPart])
	return result
}

// Clear 清空缓冲并释放旧条目引用
func (w *MemoryWriter) Clear() {
	w.mu.Lock()
	defer w.mu.Unlock()
	clear(w.entries)
	w.head = 0
	w.count = 0
}
