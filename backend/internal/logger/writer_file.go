package logger

import (
	"bufio"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// FileWriterConfig 文件写入器配置
type FileWriterConfig struct {
	FilePath        string           // 日志文件路径
	BufferSize      int              // 缓冲区大小（字节），默认 4KB
	FlushInterval   time.Duration    // 刷新间隔，默认 1s
	AsyncQueueSize  int              // 异步队列大小，默认 1000
	RotationManager *RotationManager // 可选分片管理器
}

// DefaultFileWriterConfig 返回默认的文件写入器配置
func DefaultFileWriterConfig(filePath string) FileWriterConfig {
	return FileWriterConfig{
		FilePath:       filePath,
		BufferSize:     4 * 1024, // 4KB
		FlushInterval:  time.Second,
		AsyncQueueSize: 1000,
	}
}

// FileWriter 文件写入器
// 支持缓冲写入和异步写入
type FileWriter struct {
	config          FileWriterConfig
	formatter       Formatter
	file            *os.File
	buffer          *bufio.Writer
	bufferSize      int
	rotationManager *RotationManager
	mu              sync.Mutex

	// 异步写入与关闭并发保护
	asyncMu     sync.RWMutex
	asyncChan   chan *LogEntry
	done        chan struct{}
	wg          sync.WaitGroup
	asyncMode   bool
	closed      bool
	flushTicker *time.Ticker
}

type bufferedFileInfo struct {
	os.FileInfo
	size int64
}

func (i *bufferedFileInfo) Size() int64 {
	return i.size
}

// NewFileWriter 创建新的文件写入器（同步模式）
func NewFileWriter(config FileWriterConfig, formatter Formatter) (*FileWriter, error) {
	if formatter == nil {
		formatter = NewTextFormatter()
	}

	// 确保目录存在
	dir := filepath.Dir(config.FilePath)
	if dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0755); err != nil {
			return nil, fmt.Errorf("failed to create log directory: %w", err)
		}
	}

	// 打开文件（追加模式）
	file, err := os.OpenFile(config.FilePath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0644)
	if err != nil {
		return nil, fmt.Errorf("failed to open log file: %w", err)
	}

	// 设置默认缓冲区大小
	bufferSize := config.BufferSize
	if bufferSize <= 0 {
		bufferSize = 4 * 1024 // 4KB
	}

	w := &FileWriter{
		config:          config,
		formatter:       formatter,
		file:            file,
		buffer:          bufio.NewWriterSize(file, bufferSize),
		bufferSize:      bufferSize,
		rotationManager: config.RotationManager,
		asyncMode:       false,
	}

	return w, nil
}

// SetRotationManager 设置或替换分片管理器
func (w *FileWriter) SetRotationManager(rm *RotationManager) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.rotationManager = rm
}

// Write 写入日志条目到文件
func (w *FileWriter) Write(entry *LogEntry) error {
	if entry == nil {
		return nil
	}

	w.asyncMu.RLock()
	if w.closed {
		w.asyncMu.RUnlock()
		return fmt.Errorf("file writer is closed")
	}
	if w.asyncMode {
		err := w.writeAsyncLocked(entry)
		w.asyncMu.RUnlock()
		return err
	}
	w.asyncMu.RUnlock()

	return w.writeSync(entry)
}

// writeSync 同步写入
func (w *FileWriter) writeSync(entry *LogEntry) error {
	data, err := w.formatter.Format(entry)
	if err != nil {
		return fmt.Errorf("failed to format log entry: %w", err)
	}

	w.mu.Lock()
	defer w.mu.Unlock()

	if w.file == nil || w.buffer == nil {
		return fmt.Errorf("file writer is closed")
	}

	if w.rotationManager != nil {
		if fileInfo, statErr := w.file.Stat(); statErr == nil {
			effective := &bufferedFileInfo{
				FileInfo: fileInfo,
				size:     fileInfo.Size() + int64(w.buffer.Buffered()),
			}
			if w.rotationManager.ShouldRotate(effective, entry) {
				if rotErr := w.rotateLocked(); rotErr != nil {
					return rotErr
				}
			}
		}
	}

	_, err = w.buffer.Write(data)
	if err != nil {
		return fmt.Errorf("failed to write to buffer: %w", err)
	}

	return nil
}

// rotateLocked 在持有 w.mu 的前提下执行分片并重开文件与重置缓冲区
func (w *FileWriter) rotateLocked() error {
	if w.buffer != nil {
		if err := w.buffer.Flush(); err != nil {
			fmt.Fprintf(os.Stderr, "failed to flush log buffer before rotation: %v\n", err)
		}
	}

	currentFile := w.file
	w.file = nil
	_, rotErr := w.rotationManager.Rotate(currentFile)

	newFile, openErr := os.OpenFile(w.config.FilePath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0644)
	if openErr != nil {
		w.buffer = nil
		if rotErr != nil {
			return fmt.Errorf("rotation failed (%v) and failed to reopen log file: %w", rotErr, openErr)
		}
		return fmt.Errorf("failed to reopen log file after rotation: %w", openErr)
	}

	w.file = newFile
	if w.buffer != nil {
		w.buffer.Reset(newFile)
	} else {
		w.buffer = bufio.NewWriterSize(newFile, w.bufferSize)
	}

	if rotErr != nil {
		fmt.Fprintf(os.Stderr, "failed to rotate log file: %v\n", rotErr)
	}
	return nil
}

// Flush 刷新缓冲区到文件
func (w *FileWriter) Flush() error {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.buffer != nil {
		return w.buffer.Flush()
	}
	return nil
}

// Close 关闭文件写入器
func (w *FileWriter) Close() error {
	w.asyncMu.Lock()
	if w.closed {
		w.asyncMu.Unlock()
		return nil
	}
	w.closed = true
	wasAsync := w.asyncMode
	if wasAsync {
		if w.flushTicker != nil {
			w.flushTicker.Stop()
		}
		close(w.done)
	}
	w.asyncMu.Unlock()

	if wasAsync {
		w.wg.Wait()
		w.asyncMu.Lock()
		close(w.asyncChan)
		w.asyncMode = false
		w.asyncMu.Unlock()
	}

	w.mu.Lock()
	defer w.mu.Unlock()

	var errs []error

	// 刷新缓冲区
	if w.buffer != nil {
		if err := w.buffer.Flush(); err != nil {
			errs = append(errs, fmt.Errorf("failed to flush buffer: %w", err))
		}
		w.buffer = nil
	}

	// 关闭文件
	if w.file != nil {
		if err := w.file.Close(); err != nil {
			errs = append(errs, fmt.Errorf("failed to close file: %w", err))
		}
		w.file = nil
	}

	if len(errs) > 0 {
		return errs[0]
	}
	return nil
}

// GetFilePath 获取当前日志文件路径
func (w *FileWriter) GetFilePath() string {
	return w.config.FilePath
}

// NewAsyncFileWriter 创建新的异步文件写入器
func NewAsyncFileWriter(config FileWriterConfig, formatter Formatter) (*FileWriter, error) {
	w, err := NewFileWriter(config, formatter)
	if err != nil {
		return nil, err
	}

	// 启用异步模式
	w.enableAsync()

	return w, nil
}

// enableAsync 启用异步写入模式
func (w *FileWriter) enableAsync() {
	w.asyncMu.Lock()
	defer w.asyncMu.Unlock()

	if w.asyncMode || w.closed {
		return
	}

	queueSize := w.config.AsyncQueueSize
	if queueSize <= 0 {
		queueSize = 1000
	}

	flushInterval := w.config.FlushInterval
	if flushInterval <= 0 {
		flushInterval = time.Second
	}

	w.asyncChan = make(chan *LogEntry, queueSize)
	w.done = make(chan struct{})
	w.flushTicker = time.NewTicker(flushInterval)
	w.asyncMode = true

	// 启动后台写入 goroutine
	w.wg.Add(1)
	go w.asyncWriteLoop()
}

// asyncWriteLoop 异步写入循环
func (w *FileWriter) asyncWriteLoop() {
	defer w.wg.Done()

	for {
		select {
		case entry, ok := <-w.asyncChan:
			if !ok {
				// 通道已关闭，处理剩余日志
				return
			}
			// 写入日志（忽略错误，避免阻塞）
			_ = w.writeSync(entry)

		case <-w.flushTicker.C:
			// 定期刷新缓冲区
			_ = w.Flush()

		case <-w.done:
			// 收到停止信号，处理剩余日志
			w.drainQueue()
			return
		}
	}
}

// drainQueue 清空队列中的剩余日志
func (w *FileWriter) drainQueue() {
	for {
		select {
		case entry, ok := <-w.asyncChan:
			if !ok {
				return
			}
			_ = w.writeSync(entry)
		default:
			// 队列已空
			return
		}
	}
}

// writeAsyncLocked 异步写入（调用方已持有 w.asyncMu.RLock）
func (w *FileWriter) writeAsyncLocked(entry *LogEntry) error {
	select {
	case <-w.done:
		return fmt.Errorf("file writer is closed")
	case w.asyncChan <- entry:
		return nil
	default:
		// 队列满，丢弃日志（非阻塞）
		return fmt.Errorf("async queue full, log entry dropped")
	}
}

// IsAsync 返回是否为异步模式
func (w *FileWriter) IsAsync() bool {
	w.asyncMu.RLock()
	defer w.asyncMu.RUnlock()
	return w.asyncMode
}

// QueueLength 返回当前异步队列长度（用于监控）
func (w *FileWriter) QueueLength() int {
	w.asyncMu.RLock()
	defer w.asyncMu.RUnlock()
	if !w.asyncMode || w.asyncChan == nil {
		return 0
	}
	return len(w.asyncChan)
}
