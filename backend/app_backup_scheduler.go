package backend

import (
	"ant-chrome/backend/internal/backup/channels"
	"ant-chrome/backend/internal/backup/channels/openlist"
	"ant-chrome/backend/internal/backup/channels/s3"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/logger"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	backupScheduleStatusNever   = "never"
	backupScheduleStatusRunning = "running"
	backupScheduleStatusSuccess = "success"
	backupScheduleStatusSkipped = "skipped"
	backupScheduleStatusFailed  = "failed"
	backupScheduleHistoryLimit  = 3
	backupScheduleRetryInterval = 5 * time.Minute
)

var scheduledBackupFileNameRegex = regexp.MustCompile(`^ant-chrome-backup-(\d{8}-\d{6})(?:\.(\d+))?\.zip$`)

type backupRemoteClient interface {
	channels.Client
	Delete(ctx context.Context, fileName string) error
}

type backupScheduleState struct {
	Status         string
	LastRunAt      string
	LastSuccessAt  string
	LastError      string
	LastRemoteName string
}

type backupScheduler struct {
	app                *App
	mu                 sync.RWMutex
	settings           config.BackupConfig
	configurationError string
	state              backupScheduleState
	lastDate           string
	nextAttemptAt      time.Time
	running            bool
	resetting          bool
	stopCh             chan struct{}
	done               chan struct{}
	stopOnce           sync.Once
	wg                 sync.WaitGroup

	newOpenListClient func(config.OpenListChannelConfig) (backupRemoteClient, error)
	newS3Client       func(config.S3ChannelConfig) (backupRemoteClient, error)
	exportPackage     func(savePath string, opts backupExportOptions) (map[string]interface{}, error)
	nowFunc           func() time.Time
}

func newBackupScheduler(app *App) *backupScheduler {
	return &backupScheduler{
		app:      app,
		settings: defaultBackupConfig(),
		stopCh:   make(chan struct{}),
		done:     make(chan struct{}),
		state: backupScheduleState{
			Status: backupScheduleStatusNever,
		},
	}
}

func (a *App) startupInitBackupScheduler() {
	if a.backupScheduler != nil {
		return
	}
	scheduler := newBackupScheduler(a)
	if err := scheduler.loadLocalConfig(); err != nil {
		scheduler.configurationError = err.Error()
		scheduler.state.Status = backupScheduleStatusFailed
		scheduler.state.LastError = err.Error()
	}
	a.backupScheduler = scheduler
	a.backupScheduler.start()
}

func (s *backupScheduler) localConfigPath() string {
	if s == nil || s.app == nil {
		return ""
	}
	return s.app.backupLocalConfigPath()
}

func (s *backupScheduler) loadLocalConfig() error {
	if s == nil || s.app == nil || s.app.config == nil {
		return fmt.Errorf("应用配置未初始化")
	}

	if err := s.app.prepareBackupLocalConfig(); err != nil {
		return err
	}
	s.settings = normalizeScheduleBackupSettings(s.app.config.Backup)
	if recent := s.settings.Schedule.RecentBackupTimes; len(recent) > 0 {
		s.state.Status = backupScheduleStatusSuccess
		s.state.LastSuccessAt = recent[0]
		s.lastDate = backupScheduleDateForTimestamp(recent[0])
	}
	return nil
}

func (a *App) stopBackupScheduler() {
	if a == nil || a.backupScheduler == nil {
		return
	}
	a.backupScheduler.stop()
}

func (s *backupScheduler) start() {
	go s.loop()
}

func (s *backupScheduler) stop() {
	s.stopOnce.Do(func() {
		close(s.stopCh)
		<-s.done
		s.wg.Wait()
	})
}

func (s *backupScheduler) loop() {
	defer close(s.done)
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()

	s.check(s.now())
	for {
		select {
		case <-ticker.C:
			s.check(s.now())
		case <-s.stopCh:
			return
		}
	}
}

func (s *backupScheduler) now() time.Time {
	if s != nil && s.nowFunc != nil {
		return s.nowFunc()
	}
	return time.Now()
}

func (s *backupScheduler) check(now time.Time) {
	s.mu.RLock()
	if s.app == nil || s.app.config == nil || s.configurationError != "" || s.resetting {
		s.mu.RUnlock()
		return
	}
	schedule := s.settings.Schedule
	lastDate := s.lastDate
	nextAttemptAt := s.nextAttemptAt
	running := s.running
	s.mu.RUnlock()

	if !schedule.Enabled || running {
		return
	}
	if !backupScheduleDue(schedule.DailyTime, now) {
		return
	}
	today := now.Format("2006-01-02")
	if lastDate == today || (!nextAttemptAt.IsZero() && now.Before(nextAttemptAt)) {
		return
	}

	s.mu.Lock()
	if s.running || s.lastDate == today || s.resetting || (!s.nextAttemptAt.IsZero() && now.Before(s.nextAttemptAt)) {
		s.mu.Unlock()
		return
	}
	settingsSnapshot := cloneBackupConfig(s.settings)
	s.running = true
	s.state.Status = backupScheduleStatusRunning
	s.state.LastRunAt = now.UTC().Format(time.RFC3339)
	s.state.LastError = ""
	s.state.LastRemoteName = ""
	s.mu.Unlock()

	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		s.executeConfig(settingsSnapshot)
	}()
}

func cloneBackupConfig(cfg config.BackupConfig) config.BackupConfig {
	cloned := cfg
	if len(cfg.Schedule.Targets) > 0 {
		cloned.Schedule.Targets = append([]string(nil), cfg.Schedule.Targets...)
	}
	if len(cfg.Schedule.RecentBackupTimes) > 0 {
		cloned.Schedule.RecentBackupTimes = append([]string(nil), cfg.Schedule.RecentBackupTimes...)
	}
	return cloned
}

func backupScheduleMatchesTime(value string, now time.Time) bool {
	parsed, err := backupScheduleParseTime(value, now.Location())
	if err != nil {
		return false
	}
	return parsed.Hour() == now.Hour() && parsed.Minute() == now.Minute()
}

func backupScheduleDue(value string, now time.Time) bool {
	parsed, err := backupScheduleParseTime(value, now.Location())
	if err != nil {
		return false
	}
	scheduled := time.Date(now.Year(), now.Month(), now.Day(), parsed.Hour(), parsed.Minute(), 0, 0, now.Location())
	return !now.Before(scheduled)
}

func backupScheduleDateForTimestamp(value string) string {
	parsed, err := time.Parse(time.RFC3339Nano, strings.TrimSpace(value))
	if err != nil {
		return ""
	}
	return parsed.In(time.Local).Format("2006-01-02")
}

func backupScheduleParseTime(value string, location *time.Location) (time.Time, error) {
	value = strings.TrimSpace(value)
	if len(value) != 5 || value[2] != ':' {
		return time.Time{}, fmt.Errorf("time must use HH:MM format")
	}
	return time.ParseInLocation("15:04", value, location)
}

func (s *backupScheduler) execute(openList config.OpenListChannelConfig) {
	s.mu.RLock()
	cfg := cloneBackupConfig(s.settings)
	s.mu.RUnlock()
	cfg.Channels.OpenList = openList
	s.executeConfig(cfg)
}

func (s *backupScheduler) executeConfig(cfg config.BackupConfig) {
	defer func() {
		s.mu.Lock()
		s.running = false
		s.mu.Unlock()
	}()

	cfg = normalizeScheduleBackupSettings(cfg)
	targets := cfg.Schedule.EffectiveTargets(openListConfigured(cfg))
	if len(targets) == 0 {
		s.recordFailure("未配置定时备份目标")
		return
	}

	if err := s.app.lockMaintenanceWithNotice(nil); err != nil {
		s.recordSkipped(err.Error())
		return
	}
	defer s.app.maintenanceMu.Unlock()

	now := s.now()
	retentionCount := cfg.Schedule.NormalizedRetentionCount()
	hasLocalTarget := containsBackupScheduleTarget(targets, "local")

	var (
		resolvedLocalDir string
		localPrepared    bool
		packagePath      string
		fileName         string
		targetErrors     []string
		successTargets   []string
		notes            []string
		lastSuccessName  string
	)

	if hasLocalTarget {
		dir, err := s.resolveLocalTargetDirectory(cfg.LocalDirectory)
		if err != nil {
			targetErrors = append(targetErrors, fmt.Sprintf("local: %v", err))
		} else {
			resolvedLocalDir = dir
			fileName = scheduledBackupFileName(now, resolvedLocalDir)
			packagePath = filepath.Join(resolvedLocalDir, fileName)
			localPrepared = true
		}
	}

	if !localPrepared {
		tempRoot, err := os.MkdirTemp("", "ant-chrome-scheduled-backup-")
		if err != nil {
			s.recordFailure(fmt.Sprintf("create temporary backup directory failed: %v", err))
			return
		}
		defer os.RemoveAll(tempRoot)
		fileName = fmt.Sprintf("ant-chrome-backup-%s.zip", now.Format("20060102-150405.000000000"))
		packagePath = filepath.Join(tempRoot, fileName)
	}

	exportResult, exportErr := s.runExportPackage(packagePath, backupExportOptions{allowSkipRunning: true})
	if exportErr != nil {
		s.recordFailure(exportErr.Error())
		return
	}
	if skipped, ok := exportResult["skippedProfiles"].([]string); ok && len(skipped) > 0 {
		notes = append(notes, fmt.Sprintf("已跳过运行中实例：%s", strings.Join(skipped, "、")))
	}

	for _, target := range targets {
		switch target {
		case "local":
			if !localPrepared {
				continue
			}
			successTargets = append(successTargets, "local")
			lastSuccessName = filepath.Base(packagePath)
			if retentionCount > 0 {
				if err := cleanupLocalScheduledBackups(resolvedLocalDir, retentionCount); err != nil {
					notes = append(notes, fmt.Sprintf("local retention cleanup: %v", err))
				}
			}
		case "openlist":
			client, err := s.buildOpenListClient(cfg.Channels.OpenList)
			if err != nil {
				targetErrors = append(targetErrors, fmt.Sprintf("openlist: %v", err))
				continue
			}
			outcome, err := s.app.backupUploadRemoteArtifacts(backupRemoteUploadTarget{
				label:               "OpenList",
				client:              client,
				timeout:             openlist.TransferTimeout,
				uploadRateLimitMBps: cfg.Channels.OpenList.UploadRateLimitMBps,
			}, packagePath, fileName)
			if err != nil {
				targetErrors = append(targetErrors, fmt.Sprintf("openlist: %v", err))
				continue
			}
			successTargets = append(successTargets, "openlist")
			lastSuccessName = outcome.File.Name
			if strings.TrimSpace(outcome.Warning) != "" {
				notes = append(notes, fmt.Sprintf("openlist: %s", strings.TrimSpace(outcome.Warning)))
			}
			if retentionCount > 0 {
				if err := s.cleanupRemoteTarget(client, openlist.ControlTimeout, retentionCount); err != nil {
					notes = append(notes, fmt.Sprintf("openlist retention cleanup: %v", err))
				}
			}
		case "s3":
			client, err := s.buildS3Client(cfg.Channels.S3)
			if err != nil {
				targetErrors = append(targetErrors, fmt.Sprintf("s3: %v", err))
				continue
			}
			outcome, err := s.app.backupUploadRemoteArtifacts(backupRemoteUploadTarget{
				label:   "S3",
				client:  client,
				timeout: s3.TransferTimeout,
			}, packagePath, fileName)
			if err != nil {
				targetErrors = append(targetErrors, fmt.Sprintf("s3: %v", err))
				continue
			}
			successTargets = append(successTargets, "s3")
			lastSuccessName = outcome.File.Name
			if strings.TrimSpace(outcome.Warning) != "" {
				notes = append(notes, fmt.Sprintf("s3: %s", strings.TrimSpace(outcome.Warning)))
			}
			if retentionCount > 0 {
				if err := s.cleanupRemoteTarget(client, s3.ControlTimeout, retentionCount); err != nil {
					notes = append(notes, fmt.Sprintf("s3 retention cleanup: %v", err))
				}
			}
		}
	}

	if len(successTargets) == 0 {
		s.recordFailure(strings.Join(targetErrors, "; "))
		return
	}
	if len(targetErrors) > 0 {
		partialNote := fmt.Sprintf("部分目标备份失败 (成功: %s; 失败: %s)", strings.Join(successTargets, ", "), strings.Join(targetErrors, "; "))
		notes = append([]string{partialNote}, notes...)
	}
	s.recordSuccessWithNote(lastSuccessName, strings.Join(notes, "; "))
}

func (s *backupScheduler) resolveLocalTargetDirectory(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", fmt.Errorf("local backup directory is empty")
	}
	resolved := trimmed
	if s != nil && s.app != nil {
		resolved = s.app.resolveAppPath(trimmed)
	}
	absDir, err := filepath.Abs(resolved)
	if err != nil {
		return "", fmt.Errorf("resolve local backup directory failed: %w", err)
	}
	info, err := os.Stat(absDir)
	if err != nil {
		return "", fmt.Errorf("stat local backup directory failed: %w", err)
	}
	if !info.IsDir() {
		return "", fmt.Errorf("local backup path is not a directory: %s", absDir)
	}
	return absDir, nil
}

func (s *backupScheduler) runExportPackage(savePath string, opts backupExportOptions) (map[string]interface{}, error) {
	if s != nil && s.exportPackage != nil {
		return s.exportPackage(savePath, opts)
	}
	if s == nil || s.app == nil {
		return nil, fmt.Errorf("应用未初始化")
	}
	return s.app.backupExportPackageToPathWithOptions(savePath, opts)
}

func (s *backupScheduler) buildOpenListClient(cfg config.OpenListChannelConfig) (backupRemoteClient, error) {
	if s != nil && s.newOpenListClient != nil {
		return s.newOpenListClient(cfg)
	}
	if strings.TrimSpace(cfg.BaseURL) == "" {
		return nil, fmt.Errorf("OpenList URL is empty")
	}
	return openlist.NewClient(openlist.Config{
		BaseURL:             cfg.BaseURL,
		RemotePath:          cfg.RemotePath,
		AuthMode:            cfg.AuthMode,
		Username:            cfg.Username,
		Password:            cfg.Password,
		Token:               cfg.Token,
		UploadRateLimitMBps: cfg.UploadRateLimitMBps,
	})
}

func (s *backupScheduler) buildS3Client(cfg config.S3ChannelConfig) (backupRemoteClient, error) {
	if s != nil && s.newS3Client != nil {
		return s.newS3Client(cfg)
	}
	return newS3Client(cfg)
}

func (s *backupScheduler) cleanupRemoteTarget(client backupRemoteClient, timeout time.Duration, retentionCount int) error {
	ctx, cancel := s.app.backupRemoteContext(timeout)
	defer cancel()
	return cleanupRemoteScheduledBackups(ctx, client, retentionCount)
}

func (s *backupScheduler) recordSuccessWithNote(remoteName, note string) {
	s.recordSuccessAtWithNote(time.Now().UTC().Format(time.RFC3339Nano), remoteName, note)
}

func (s *backupScheduler) recordSuccessAt(successAt, remoteName string) {
	s.recordSuccessAtWithNote(successAt, remoteName, "")
}

func (s *backupScheduler) recordSuccessAtWithNote(successAt, remoteName, note string) {
	successAt = strings.TrimSpace(successAt)
	if successAt == "" {
		successAt = time.Now().UTC().Format(time.RFC3339Nano)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	s.state.Status = backupScheduleStatusSuccess
	s.state.LastSuccessAt = successAt
	s.state.LastError = strings.TrimSpace(note)
	s.state.LastRemoteName = remoteName
	recent := normalizeBackupScheduleTimes(append([]string{successAt}, s.settings.Schedule.RecentBackupTimes...))
	s.settings.Schedule.RecentBackupTimes = recent
	s.lastDate = backupScheduleDateForTimestamp(successAt)
	if s.lastDate == "" {
		s.lastDate = time.Now().Format("2006-01-02")
	}
	s.nextAttemptAt = time.Time{}

	if s.app == nil || s.app.config == nil {
		return
	}
	next := normalizeScheduleBackupSettings(s.app.config.Backup)
	next.Schedule.RecentBackupTimes = append([]string(nil), recent...)
	s.app.config.Backup = next
	if err := s.app.config.Save(s.app.resolveAppPath("config.yaml")); err != nil {
		logger.New("Backup").Warn("保存定时备份历史到 config.yaml 失败", logger.F("error", err))
	}
}

func (s *backupScheduler) recordSkipped(message string) {
	s.mu.Lock()
	s.state.Status = backupScheduleStatusSkipped
	s.state.LastError = message
	s.nextAttemptAt = time.Now().Add(backupScheduleRetryInterval)
	s.mu.Unlock()
}

func (s *backupScheduler) recordFailure(message string) {
	s.mu.Lock()
	s.state.Status = backupScheduleStatusFailed
	s.state.LastError = strings.TrimSpace(message)
	s.nextAttemptAt = time.Now().Add(backupScheduleRetryInterval)
	s.mu.Unlock()
}

func (a *App) BackupScheduledGetSettings() map[string]interface{} {
	if a == nil || a.backupScheduler == nil {
		return backupScheduledSettingsSnapshot(a, nil)
	}
	return a.backupScheduler.snapshot()
}

func (a *App) BackupScheduledSaveSettings(input map[string]string) (map[string]interface{}, error) {
	if a == nil {
		return nil, fmt.Errorf("应用未初始化")
	}
	if a.config == nil {
		return nil, fmt.Errorf("应用配置未初始化")
	}
	if a.backupScheduler == nil {
		a.startupInitBackupScheduler()
	}
	return a.backupScheduler.saveSchedule(input)
}

func (s *backupScheduler) snapshot() map[string]interface{} {
	return backupScheduledSettingsSnapshot(s.app, s)
}

func backupScheduledSettingsResult(settings config.BackupConfig, state backupScheduleState, authConfigured bool) map[string]interface{} {
	settings = normalizeScheduleBackupSettings(settings)
	isOpenListConfigured := openListConfigured(settings)
	targets := settings.Schedule.EffectiveTargets(isOpenListConfigured)
	if targets == nil {
		targets = []string{}
	} else {
		targets = append([]string(nil), targets...)
	}
	return map[string]interface{}{
		"enabled":            settings.Schedule.Enabled,
		"dailyTime":          settings.Schedule.DailyTime,
		"targets":            targets,
		"retentionCount":     settings.Schedule.NormalizedRetentionCount(),
		"localConfigured":    localBackupConfigured(settings),
		"openlistConfigured": isOpenListConfigured,
		"s3Configured":       s3Configured(settings),
		"authConfigured":     authConfigured,
		"tokenConfigured":    strings.TrimSpace(settings.Channels.OpenList.Token) != "",
		"status":             state.Status,
		"lastRunAt":          state.LastRunAt,
		"lastSuccessAt":      state.LastSuccessAt,
		"lastError":          state.LastError,
		"lastRemoteName":     state.LastRemoteName,
		"recentBackupTimes":  append([]string(nil), normalizeBackupScheduleTimes(settings.Schedule.RecentBackupTimes)...),
	}
}

func backupScheduledSettingsSnapshot(app *App, scheduler *backupScheduler) map[string]interface{} {
	if scheduler == nil {
		settings := defaultBackupConfig()
		if app != nil {
			base := settings
			if app.config != nil {
				base = app.config.Backup
			}
			if stored, _, _, err := app.loadBackupLocalConfig(base); err == nil {
				settings = stored
			}
		}
		authConfigured := openListAuthConfigured(settings.Channels.OpenList)
		state := backupScheduleState{Status: backupScheduleStatusNever}
		if recent := settings.Schedule.RecentBackupTimes; len(recent) > 0 {
			state.Status = backupScheduleStatusSuccess
			state.LastSuccessAt = recent[0]
		}
		return backupScheduledSettingsResult(settings, state, authConfigured)
	}
	scheduler.mu.RLock()
	defer scheduler.mu.RUnlock()
	authConfigured := openListAuthConfigured(scheduler.settings.Channels.OpenList)
	return backupScheduledSettingsResult(scheduler.settings, scheduler.state, authConfigured)
}

func openListAuthConfigured(settings config.OpenListChannelConfig) bool {
	mode := strings.ToLower(strings.TrimSpace(settings.AuthMode))
	if mode == "basic" || (mode == "" && strings.TrimSpace(settings.Username) != "") {
		return strings.TrimSpace(settings.Username) != "" && strings.TrimSpace(settings.Password) != ""
	}
	return strings.TrimSpace(settings.Token) != ""
}

func localBackupConfigured(settings config.BackupConfig) bool {
	return strings.TrimSpace(settings.LocalDirectory) != ""
}

func openListConfigured(settings config.BackupConfig) bool {
	ol := settings.Channels.OpenList
	if strings.TrimSpace(ol.BaseURL) == "" || !openListAuthConfigured(ol) {
		return false
	}
	_, err := openlist.NewClient(openlist.Config{
		BaseURL:             ol.BaseURL,
		RemotePath:          ol.RemotePath,
		AuthMode:            ol.AuthMode,
		Username:            ol.Username,
		Password:            ol.Password,
		Token:               ol.Token,
		UploadRateLimitMBps: ol.UploadRateLimitMBps,
	})
	return err == nil
}

func s3Configured(settings config.BackupConfig) bool {
	s3Cfg := settings.Channels.S3
	if strings.TrimSpace(s3Cfg.Bucket) == "" || strings.TrimSpace(s3Cfg.AccessKeyID) == "" || strings.TrimSpace(s3Cfg.SecretAccessKey) == "" {
		return false
	}
	_, err := newS3Client(s3Cfg)
	return err == nil
}

func normalizeScheduleBackupSettings(settings config.BackupConfig) config.BackupConfig {
	normalized := normalizeBackupSettings(settings)
	normalized.Schedule.Targets = config.NormalizeBackupScheduleTargets(normalized.Schedule.Targets)
	normalized.Schedule.RetentionCount = normalized.Schedule.NormalizedRetentionCount()
	return normalized
}

func normalizeBackupScheduleTimes(values []string) []string {
	if len(values) == 0 {
		return nil
	}
	result := make([]string, 0, backupScheduleHistoryLimit)
	seen := make(map[string]struct{}, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		if _, exists := seen[value]; exists {
			continue
		}
		seen[value] = struct{}{}
		result = append(result, value)
		if len(result) == backupScheduleHistoryLimit {
			break
		}
	}
	if len(result) == 0 {
		return nil
	}
	return result
}

func (s *backupScheduler) saveSchedule(input map[string]string) (map[string]interface{}, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.app == nil || s.app.config == nil {
		return nil, fmt.Errorf("应用配置未初始化")
	}

	next := normalizeScheduleBackupSettings(s.settings)
	if value := strings.TrimSpace(input["enabled"]); value != "" {
		enabled, err := strconv.ParseBool(value)
		if err != nil {
			return nil, fmt.Errorf("定时备份启用状态无效")
		}
		next.Schedule.Enabled = enabled
	}
	if value := strings.TrimSpace(input["dailyTime"]); value != "" {
		next.Schedule.DailyTime = value
	}
	if _, err := backupScheduleParseTime(next.Schedule.DailyTime, time.Local); err != nil {
		return nil, fmt.Errorf("定时备份时间必须是 HH:MM")
	}
	if rawTargets, ok := input["targets"]; ok {
		parsedTargets, err := parseBackupScheduleTargetsInput(rawTargets)
		if err != nil {
			return nil, err
		}
		next.Schedule.Targets = parsedTargets
	}
	if rawRetention, ok := input["retentionCount"]; ok {
		retentionCount, err := parseBackupScheduleRetentionInput(rawRetention)
		if err != nil {
			return nil, err
		}
		next.Schedule.RetentionCount = retentionCount
	}

	if next.Schedule.Enabled {
		effectiveTargets := next.Schedule.EffectiveTargets(openListConfigured(next))
		if len(effectiveTargets) == 0 {
			if _, targetsProvided := input["targets"]; !targetsProvided && len(next.Schedule.Targets) == 0 {
				if next.Channels.OpenList.BaseURL == "" {
					return nil, fmt.Errorf("启用定时备份前请配置 OpenList 地址或选择其他备份目标")
				}
				if !openListAuthConfigured(next.Channels.OpenList) {
					return nil, fmt.Errorf("启用定时备份前请配置 OpenList 认证信息或选择其他备份目标")
				}
			}
			return nil, fmt.Errorf("启用定时备份前请至少选择一个备份目标")
		}
		for _, target := range effectiveTargets {
			switch target {
			case "local":
				if !localBackupConfigured(next) {
					return nil, fmt.Errorf("启用本地定时备份前请先配置本地备份目录")
				}
			case "openlist":
				if next.Channels.OpenList.BaseURL == "" {
					return nil, fmt.Errorf("启用定时备份前请配置 OpenList 地址")
				}
				if !openListAuthConfigured(next.Channels.OpenList) {
					return nil, fmt.Errorf("启用定时备份前请配置 OpenList 认证信息")
				}
				if _, err := openlist.NewClient(openlist.Config{
					BaseURL:             next.Channels.OpenList.BaseURL,
					RemotePath:          next.Channels.OpenList.RemotePath,
					AuthMode:            next.Channels.OpenList.AuthMode,
					Username:            next.Channels.OpenList.Username,
					Password:            next.Channels.OpenList.Password,
					Token:               next.Channels.OpenList.Token,
					UploadRateLimitMBps: next.Channels.OpenList.UploadRateLimitMBps,
				}); err != nil {
					return nil, fmt.Errorf("OpenList 配置无效：%w", err)
				}
			case "s3":
				if _, err := newS3Client(next.Channels.S3); err != nil {
					return nil, fmt.Errorf("S3 配置无效：%w", err)
				}
			}
		}
		if len(next.Schedule.Targets) == 0 {
			next.Schedule.Targets = effectiveTargets
		}
	}

	return s.commitSettingsLocked(next)
}

func parseBackupScheduleTargetsInput(raw string) ([]string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, nil
	}
	var items []string
	if strings.HasPrefix(trimmed, "[") {
		if err := json.Unmarshal([]byte(trimmed), &items); err != nil {
			return nil, fmt.Errorf("定时备份目标格式无效: %w", err)
		}
	} else {
		items = strings.Split(trimmed, ",")
	}
	cleaned := make([]string, 0, len(items))
	for _, item := range items {
		token := strings.ToLower(strings.TrimSpace(item))
		if token == "" {
			continue
		}
		switch token {
		case "local", "openlist", "s3":
			cleaned = append(cleaned, token)
		default:
			return nil, fmt.Errorf("不支持的定时备份目标: %s", strings.TrimSpace(item))
		}
	}
	return config.NormalizeBackupScheduleTargets(cleaned), nil
}

func parseBackupScheduleRetentionInput(raw string) (int, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return 0, nil
	}
	count, err := strconv.Atoi(trimmed)
	if err != nil || count < 0 {
		return 0, fmt.Errorf("备份保留份数必须是非负整数")
	}
	return count, nil
}

func containsBackupScheduleTarget(targets []string, target string) bool {
	for _, item := range targets {
		if item == target {
			return true
		}
	}
	return false
}

func scheduledBackupFileName(now time.Time, dir string) string {
	base := fmt.Sprintf("ant-chrome-backup-%s.zip", now.Format("20060102-150405"))
	if dir == "" {
		return base
	}
	if !scheduledBackupArtifactExists(dir, base) {
		return base
	}
	nano := now.Nanosecond()
	for offset := 0; offset < 10000; offset++ {
		suffix := (nano + offset) % 1000000000
		if suffix == 0 {
			suffix = 1
		}
		candidate := fmt.Sprintf("ant-chrome-backup-%s.%09d.zip", now.Format("20060102-150405"), suffix)
		if !scheduledBackupArtifactExists(dir, candidate) {
			return candidate
		}
	}
	return fmt.Sprintf("ant-chrome-backup-%s.%09d.zip", now.Format("20060102-150405"), now.UnixNano()%1000000000)
}

func scheduledBackupArtifactExists(dir, fileName string) bool {
	fullPath := filepath.Join(dir, fileName)
	if _, err := os.Stat(fullPath); !os.IsNotExist(err) {
		return true
	}
	if _, err := os.Stat(backupMetadataPath(fullPath)); !os.IsNotExist(err) {
		return true
	}
	return false
}

type scheduledBackupCandidate struct {
	name       string
	parsedTime time.Time
	modTime    time.Time
}

func parseScheduledBackupCandidate(name string, modTime time.Time) (scheduledBackupCandidate, bool) {
	matches := scheduledBackupFileNameRegex.FindStringSubmatch(name)
	if len(matches) == 0 {
		return scheduledBackupCandidate{}, false
	}
	parsed, err := time.ParseInLocation("20060102-150405", matches[1], time.UTC)
	if err != nil {
		return scheduledBackupCandidate{}, false
	}
	if len(matches) > 2 && matches[2] != "" {
		frac := matches[2]
		if len(frac) > 9 {
			frac = frac[:9]
		} else if len(frac) < 9 {
			frac += strings.Repeat("0", 9-len(frac))
		}
		if nanos, nanoErr := strconv.Atoi(frac); nanoErr == nil && nanos > 0 {
			parsed = parsed.Add(time.Duration(nanos) * time.Nanosecond)
		}
	}
	return scheduledBackupCandidate{
		name:       name,
		parsedTime: parsed,
		modTime:    modTime,
	}, true
}

func sortScheduledBackupCandidatesNewestFirst(items []scheduledBackupCandidate) {
	sort.SliceStable(items, func(i, j int) bool {
		if !items[i].parsedTime.Equal(items[j].parsedTime) {
			return items[i].parsedTime.After(items[j].parsedTime)
		}
		if !items[i].modTime.Equal(items[j].modTime) {
			return items[i].modTime.After(items[j].modTime)
		}
		return items[i].name > items[j].name
	})
}

func cleanupLocalScheduledBackups(dir string, retentionCount int) error {
	if retentionCount <= 0 || strings.TrimSpace(dir) == "" {
		return nil
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return fmt.Errorf("read local backup directory failed: %w", err)
	}
	candidates := make([]scheduledBackupCandidate, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		info, infoErr := entry.Info()
		if infoErr != nil || !info.Mode().IsRegular() {
			continue
		}
		candidate, ok := parseScheduledBackupCandidate(entry.Name(), info.ModTime())
		if !ok {
			continue
		}
		candidates = append(candidates, candidate)
	}
	if len(candidates) <= retentionCount {
		return nil
	}
	sortScheduledBackupCandidatesNewestFirst(candidates)

	var errs []error
	for _, old := range candidates[retentionCount:] {
		zipPath := filepath.Join(dir, old.name)
		if err := os.Remove(zipPath); err != nil && !os.IsNotExist(err) {
			errs = append(errs, fmt.Errorf("remove %s: %w", old.name, err))
			continue
		}
		for _, metaPath := range localBackupMetadataCandidates(zipPath) {
			if err := os.Remove(metaPath); err != nil && !os.IsNotExist(err) {
				errs = append(errs, fmt.Errorf("remove %s: %w", filepath.Base(metaPath), err))
			}
		}
	}
	return errors.Join(errs...)
}

func localBackupMetadataCandidates(zipPath string) []string {
	ext := filepath.Ext(zipPath)
	stem := strings.TrimSuffix(zipPath, ext)
	if stem == "" {
		return nil
	}
	return []string{
		stem + ".json",
		stem + ".meta.json",
		zipPath + ".meta.json",
	}
}

func cleanupRemoteScheduledBackups(ctx context.Context, client backupRemoteClient, retentionCount int) error {
	if client == nil || retentionCount <= 0 {
		return nil
	}
	items, err := client.List(ctx)
	if err != nil {
		return fmt.Errorf("list remote backups failed: %w", err)
	}
	candidates := make([]scheduledBackupCandidate, 0, len(items))
	for _, item := range items {
		if item.Directory {
			continue
		}
		modTime := parseRemoteModifiedAtForRetention(item.ModifiedAt)
		candidate, ok := parseScheduledBackupCandidate(item.Name, modTime)
		if !ok {
			continue
		}
		candidates = append(candidates, candidate)
	}
	if len(candidates) <= retentionCount {
		return nil
	}
	sortScheduledBackupCandidatesNewestFirst(candidates)

	var errs []error
	for _, old := range candidates[retentionCount:] {
		if err := client.Delete(ctx, old.name); err != nil {
			errs = append(errs, fmt.Errorf("delete %s: %w", old.name, err))
		}
	}
	return errors.Join(errs...)
}

func parseRemoteModifiedAtForRetention(value string) time.Time {
	value = strings.TrimSpace(value)
	if value == "" {
		return time.Time{}
	}
	if parsed, err := http.ParseTime(value); err == nil {
		return parsed
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339} {
		if parsed, err := time.Parse(layout, value); err == nil {
			return parsed
		}
	}
	return time.Time{}
}

func (s *backupScheduler) saveOpenList(input map[string]string) (map[string]interface{}, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.app == nil || s.app.config == nil {
		return nil, fmt.Errorf("应用配置未初始化")
	}

	next := normalizeScheduleBackupSettings(s.settings)
	if err := applyOpenListInput(&next, input); err != nil {
		return nil, err
	}
	if next.Channels.OpenList.BaseURL == "" {
		return nil, fmt.Errorf("OpenList 地址不能为空")
	}
	if !openListAuthConfigured(next.Channels.OpenList) {
		return nil, fmt.Errorf("OpenList 认证信息不能为空")
	}
	if _, err := openlist.NewClient(openlist.Config{
		BaseURL:             next.Channels.OpenList.BaseURL,
		RemotePath:          next.Channels.OpenList.RemotePath,
		AuthMode:            next.Channels.OpenList.AuthMode,
		Username:            next.Channels.OpenList.Username,
		Password:            next.Channels.OpenList.Password,
		Token:               next.Channels.OpenList.Token,
		UploadRateLimitMBps: next.Channels.OpenList.UploadRateLimitMBps,
	}); err != nil {
		return nil, fmt.Errorf("OpenList 配置无效：%w", err)
	}

	if _, err := s.commitSettingsLocked(next); err != nil {
		return nil, err
	}
	return backupOpenListSettingsResult(s.settings.Channels.OpenList), nil
}

func applyOpenListInput(next *config.BackupConfig, input map[string]string) error {
	if next == nil {
		return nil
	}
	if value := backupOpenListInputValue(input, "baseURL", "baseUrl"); value != "" {
		next.Channels.OpenList.BaseURL = value
	}
	if value, ok := backupOpenListInputValueWithPresence(input, "remotePath", "path"); ok {
		next.Channels.OpenList.RemotePath = value
	}
	if err := applyOpenListAuthInput(&next.Channels.OpenList, input); err != nil {
		return err
	}
	if value := backupOpenListInputValue(input, "uploadRateLimitMBps", "uploadRateLimitMbps", "upload_rate_limit_mbps"); value != "" {
		rateLimit, err := strconv.Atoi(value)
		if err != nil || rateLimit < 0 {
			return fmt.Errorf("OpenList 上传限速必须是非负整数 MB/s")
		}
		next.Channels.OpenList.UploadRateLimitMBps = rateLimit
	}
	return nil
}

func (s *backupScheduler) commitSettingsLocked(next config.BackupConfig) (map[string]interface{}, error) {
	next = normalizeScheduleBackupSettings(next)
	if err := saveBackupLocalConfig(s.localConfigPath(), next); err != nil {
		return nil, err
	}
	previous := s.app.config.Backup
	s.app.config.Backup = next
	if err := s.app.config.Save(s.app.resolveAppPath("config.yaml")); err != nil {
		s.app.config.Backup = previous
		return nil, err
	}
	s.settings = next
	s.configurationError = ""
	return s.snapshotLocked(), nil
}

func (s *backupScheduler) snapshotLocked() map[string]interface{} {
	authConfigured := openListAuthConfigured(s.settings.Channels.OpenList)
	return backupScheduledSettingsResult(s.settings, s.state, authConfigured)
}
