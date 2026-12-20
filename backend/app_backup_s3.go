package backend

import (
	"ant-chrome/backend/internal/backup/channels/s3"
	"ant-chrome/backend/internal/config"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

func (a *App) BackupS3Test(input map[string]string) (map[string]interface{}, error) {
	client, err := a.backupS3Client(input)
	if err != nil {
		return nil, err
	}
	ctx, cancel := a.backupS3Context(s3.ControlTimeout)
	defer cancel()
	if err := client.Test(ctx); err != nil {
		return nil, fmt.Errorf("S3 连接测试失败：%w", err)
	}
	return map[string]interface{}{
		"ok":      true,
		"message": "S3 连接测试成功",
	}, nil
}

func (a *App) BackupS3List(input map[string]string) ([]map[string]interface{}, error) {
	client, err := a.backupS3Client(input)
	if err != nil {
		return nil, err
	}
	ctx, cancel := a.backupS3Context(s3.ControlTimeout)
	defer cancel()
	items, err := client.List(ctx)
	if err != nil {
		return nil, fmt.Errorf("S3 \u5907\u4efd\u5217\u8868\u8bfb\u53d6\u5931\u8d25\uff1a%w", err)
	}
	return a.backupRemoteHistoryEntries(client, items, s3.ControlTimeout), nil
}

func (a *App) backupS3Client(input map[string]string) (*s3.Client, error) {
	settings, err := a.backupResolvedS3Config(input)
	if err != nil {
		return nil, err
	}
	return newS3Client(settings)
}

func (a *App) BackupS3Upload(input map[string]string) (map[string]interface{}, error) {
	if err := a.lockBackupMaintenance(); err != nil {
		a.backupEmitExportProgress("error", 100, fmt.Sprintf("S3 备份失败: %v", err))
		return nil, err
	}
	defer a.maintenanceMu.Unlock()
	return a.backupS3UploadLocked(input)
}

func (a *App) backupS3UploadLocked(input map[string]string) (map[string]interface{}, error) {
	return a.backupS3UploadLockedWithOptions(input, backupExportOptions{})
}

func (a *App) backupS3UploadLockedWithOptions(input map[string]string, opts backupExportOptions) (map[string]interface{}, error) {
	client, err := a.backupS3Client(input)
	if err != nil {
		return nil, err
	}
	temporaryRoot, err := os.MkdirTemp("", "ant-chrome-s3-upload-")
	if err != nil {
		return nil, fmt.Errorf("\u521b\u5efa\u4e34\u65f6\u5907\u4efd\u76ee\u5f55\u5931\u8d25\uff1a%w", err)
	}
	defer os.RemoveAll(temporaryRoot)

	fileName := fmt.Sprintf("ant-chrome-backup-%s.zip", time.Now().Format("20060102-150405.000000000"))
	localPath := filepath.Join(temporaryRoot, fileName)
	result, err := a.backupExportPackageToPathWithOptions(localPath, opts)
	if err != nil {
		return nil, err
	}
	outcome, err := a.backupUploadRemoteArtifacts(backupRemoteUploadTarget{
		label:   "S3",
		client:  client,
		timeout: s3.TransferTimeout,
	}, localPath, fileName)
	if err != nil {
		a.backupEmitExportProgress("error", 100, err.Error())
		return nil, err
	}
	result["remoteName"] = outcome.File.Name
	result["remoteSize"] = outcome.File.Size
	result["remoteUploaded"] = true
	if outcome.Warning != "" {
		result["remoteWarning"] = outcome.Warning
	}
	result["message"] = "S3 \u5907\u4efd\u5b8c\u6210"
	a.backupEmitExportProgress("done", 100, result["message"].(string))
	return result, nil
}

func (a *App) BackupS3Restore(input map[string]string, fileName string) (map[string]interface{}, error) {
	if err := a.lockBackupImportMaintenance(); err != nil {
		a.backupEmitImportProgress("error", 100, fmt.Sprintf("S3 备份恢复失败: %v", err))
		return nil, err
	}
	defer a.maintenanceMu.Unlock()

	client, err := a.backupS3Client(input)
	if err != nil {
		return nil, err
	}
	return a.backupRestoreRemoteLocked(client, "S3", s3.TransferTimeout, fileName, "ant-chrome-s3-restore-")
}

func (a *App) BackupS3Download(input map[string]string, fileName string) (map[string]interface{}, error) {
	client, err := a.backupS3Client(input)
	if err != nil {
		return nil, err
	}
	return a.backupDownloadRemoteFile(client, "S3", s3.TransferTimeout, fileName)
}

func newS3Client(settings config.S3ChannelConfig) (*s3.Client, error) {
	return s3.NewClient(s3.Config{
		Endpoint:        settings.Endpoint,
		Region:          settings.Region,
		Bucket:          settings.Bucket,
		Prefix:          settings.Prefix,
		AccessKeyID:     settings.AccessKeyID,
		SecretAccessKey: settings.SecretAccessKey,
		SessionToken:    settings.SessionToken,
		ForcePathStyle:  settings.ForcePathStyle,
	})
}

func (a *App) backupResolvedS3Config(input map[string]string) (config.S3ChannelConfig, error) {
	settings := a.backupStoredS3Config()
	if err := applyS3InputToConfig(&settings, input); err != nil {
		return config.S3ChannelConfig{}, err
	}
	return settings, nil
}

func applyS3InputToConfig(settings *config.S3ChannelConfig, input map[string]string) error {
	if settings == nil {
		return nil
	}
	backupConfig := config.BackupConfig{}
	backupConfig.Channels.S3 = *settings
	if err := applyS3Input(&backupConfig, input); err != nil {
		return err
	}
	*settings = normalizeBackupSettings(backupConfig).Channels.S3
	return nil
}

func (a *App) backupStoredS3Config() config.S3ChannelConfig {
	if a == nil {
		return config.DefaultConfig().Backup.Channels.S3
	}
	if a.backupScheduler != nil {
		a.backupScheduler.mu.RLock()
		defer a.backupScheduler.mu.RUnlock()
		return a.backupScheduler.settings.Channels.S3
	}
	if a.config != nil {
		return a.config.Backup.Channels.S3
	}
	return config.DefaultConfig().Backup.Channels.S3
}

func (a *App) backupS3Context(timeout time.Duration) (context.Context, context.CancelFunc) {
	parent := context.Background()
	if a != nil && a.ctx != nil {
		parent = a.ctx
	}
	return context.WithTimeout(parent, timeout)
}

func (a *App) BackupS3GetSettings() (map[string]interface{}, error) {
	scheduler, err := a.ensureBackupScheduler()
	if err != nil {
		return nil, err
	}
	scheduler.mu.RLock()
	defer scheduler.mu.RUnlock()
	return backupS3SettingsResult(scheduler.settings.Channels.S3), nil
}

func (a *App) BackupS3RevealCredential(field string) (string, error) {
	scheduler, err := a.ensureBackupScheduler()
	if err != nil {
		return ``, err
	}

	scheduler.mu.RLock()
	defer scheduler.mu.RUnlock()

	switch strings.TrimSpace(field) {
	case `accessKeyID`:
		return scheduler.settings.Channels.S3.AccessKeyID, nil
	case `secretAccessKey`:
		return scheduler.settings.Channels.S3.SecretAccessKey, nil
	case `sessionToken`:
		return scheduler.settings.Channels.S3.SessionToken, nil
	default:
		return ``, fmt.Errorf(`不支持的 S3 凭据字段`)
	}
}

func (a *App) BackupS3SaveSettings(input map[string]string) (map[string]interface{}, error) {
	scheduler, err := a.ensureBackupScheduler()
	if err != nil {
		return nil, err
	}
	return scheduler.saveS3(input)
}

func backupS3SettingsResult(settings config.S3ChannelConfig) map[string]interface{} {
	accessKeyIDConfigured := strings.TrimSpace(settings.AccessKeyID) != ""
	secretAccessKeyConfigured := strings.TrimSpace(settings.SecretAccessKey) != ""
	return map[string]interface{}{
		"endpoint":                  settings.Endpoint,
		"region":                    settings.Region,
		"bucket":                    settings.Bucket,
		"prefix":                    settings.Prefix,
		"forcePathStyle":            settings.ForcePathStyle,
		"accessKeyIDConfigured":     accessKeyIDConfigured,
		"secretAccessKeyConfigured": secretAccessKeyConfigured,
		"credentialsConfigured":     accessKeyIDConfigured && secretAccessKeyConfigured,
		"sessionTokenConfigured":    strings.TrimSpace(settings.SessionToken) != "",
	}
}

func (s *backupScheduler) saveS3(input map[string]string) (map[string]interface{}, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.app == nil || s.app.config == nil {
		return nil, fmt.Errorf("应用配置未初始化")
	}

	next := normalizeBackupSettings(s.settings)
	if err := applyS3Input(&next, input); err != nil {
		return nil, err
	}
	if _, err := newS3Client(next.Channels.S3); err != nil {
		return nil, fmt.Errorf("S3 配置无效：%w", err)
	}

	if _, err := s.commitSettingsLocked(next); err != nil {
		return nil, err
	}
	return backupS3SettingsResult(s.settings.Channels.S3), nil
}

func applyS3Input(next *config.BackupConfig, input map[string]string) error {
	if next == nil {
		return nil
	}
	if value, ok := backupS3InputValueWithPresence(input, "endpoint", "baseURL", "baseUrl"); ok {
		next.Channels.S3.Endpoint = value
	}
	if value := backupS3InputValue(input, "region"); value != "" {
		next.Channels.S3.Region = value
	}
	if value := backupS3InputValue(input, "bucket"); value != "" {
		next.Channels.S3.Bucket = value
	}
	if value, ok := backupS3InputValueWithPresence(input, "prefix", "remotePath", "path"); ok {
		next.Channels.S3.Prefix = value
	}
	if value, ok := backupS3InputValueWithPresence(input, "forcePathStyle", "force_path_style"); ok {
		forcePathStyle, err := strconv.ParseBool(value)
		if err != nil {
			return fmt.Errorf("S3 path style 设置无效")
		}
		next.Channels.S3.ForcePathStyle = forcePathStyle
	}
	if value := backupS3InputValue(input, "accessKeyID", "accessKeyId", "access_key_id"); value != "" {
		next.Channels.S3.AccessKeyID = value
	}
	if value := backupS3InputValue(input, "secretAccessKey", "secret_access_key"); value != "" {
		next.Channels.S3.SecretAccessKey = value
	}
	if value, ok := backupS3InputValueWithPresence(input, "sessionToken", "session_token"); ok {
		next.Channels.S3.SessionToken = value
	}
	return nil
}

func backupS3InputValue(input map[string]string, keys ...string) string {
	for _, key := range keys {
		if value := strings.TrimSpace(input[key]); value != "" {
			return value
		}
	}
	return ""
}

func backupS3InputValueWithPresence(input map[string]string, keys ...string) (string, bool) {
	for _, key := range keys {
		if value, ok := input[key]; ok {
			return strings.TrimSpace(value), true
		}
	}
	return "", false
}
