package config

import (
	"net"
	"net/url"
	"strings"

	"gopkg.in/yaml.v3"
)

// ProxySourceRefreshConfig 订阅源定时刷新（后端调度器）。
type ProxySourceRefreshConfig struct {
	Enabled           *bool           `yaml:"enabled,omitempty" json:"enabled,omitempty"`
	AllowCountryMatch map[string]bool `yaml:"allow_country_match,omitempty" json:"allowCountryMatch,omitempty"`
}

// IsEnabled 未显式配置时默认开启：URL 导入的订阅按各自间隔定期拉取。
func (c ProxySourceRefreshConfig) IsEnabled() bool {
	return c.Enabled == nil || *c.Enabled
}

// UpdateConfig 应用更新检查与安装。
type UpdateConfig struct {
	Enabled            *bool  `yaml:"enabled,omitempty" json:"enabled,omitempty"`
	AutoCheck          *bool  `yaml:"auto_check,omitempty" json:"autoCheck,omitempty"`
	CheckIntervalHours int    `yaml:"check_interval_hours,omitempty" json:"checkIntervalHours,omitempty"`
	Repo               string `yaml:"repo,omitempty" json:"repo,omitempty"`
	Proxy              string `yaml:"proxy,omitempty" json:"proxy,omitempty"`
	VerifyChecksum     *bool  `yaml:"verify_checksum,omitempty" json:"verifyChecksum,omitempty"`
}

// IsEnabled 未显式配置时默认开启更新检查。
func (c UpdateConfig) IsEnabled() bool {
	return c.Enabled == nil || *c.Enabled
}

// ShouldAutoCheck 未显式配置时默认开启自动检查。
func (c UpdateConfig) ShouldAutoCheck() bool {
	return c.AutoCheck == nil || *c.AutoCheck
}

// VerifySHA256 未显式配置时默认校验下载包。
func (c UpdateConfig) VerifySHA256() bool {
	return c.VerifyChecksum == nil || *c.VerifyChecksum
}

func (c UpdateConfig) IntervalHours() int {
	if c.CheckIntervalHours <= 0 {
		return 24
	}
	return c.CheckIntervalHours
}

// Config 应用配置
type Config struct {
	Database           DatabaseConfig           `yaml:"database"`
	App                AppConfig                `yaml:"app"`
	Runtime            RuntimeConfig            `yaml:"runtime"`
	Logging            LoggingConfig            `yaml:"logging"`
	Browser            BrowserConfig            `yaml:"browser"`
	ProxyCheck         ProxyCheckConfig         `yaml:"proxy_check"`
	ProxySourceRefresh ProxySourceRefreshConfig `yaml:"proxy_source_refresh,omitempty"`
	Backup             BackupConfig             `yaml:"backup"`
	Update             UpdateConfig             `yaml:"update,omitempty"`
}

// SourceAlignPair 一次对齐明细：旧节点名 → 新节点名及匹配方式。
type SourceAlignPair struct {
	OldName string `yaml:"old_name" json:"oldName"`
	NewName string `yaml:"new_name" json:"newName"`
	Match   string `yaml:"match" json:"match"` // name / endpoint / country
}

// SourceAlignRecord 订阅源对齐记录（刷新自动对齐或对齐工作台手动对齐）。
type SourceAlignRecord struct {
	At          string            `yaml:"at" json:"at"`
	Mode        string            `yaml:"mode" json:"mode"` // auto / manual
	Pairs       []SourceAlignPair `yaml:"pairs,omitempty" json:"pairs,omitempty"`
	Added       int               `yaml:"added" json:"added"`
	KeptMissing int               `yaml:"kept_missing" json:"keptMissing"`
}

type ProxyCheckConfig struct {
	SpeedIntervalMinutes int                `yaml:"speed_interval_minutes" json:"speedIntervalMinutes"`
	BridgeStartTimeoutMs int                `yaml:"bridge_start_timeout_ms" json:"bridgeStartTimeoutMs"`
	FailureRetryMinutes  int                `yaml:"failure_retry_minutes" json:"failureRetryMinutes"`
	SpeedConcurrency     int                `yaml:"speed_concurrency" json:"speedConcurrency"`
	SpeedTargetID        string             `yaml:"speed_target_id" json:"speedTargetId"`
	IPHealthTargetID     string             `yaml:"ip_health_target_id" json:"ipHealthTargetId"`
	Targets              []ProxyCheckTarget `yaml:"targets" json:"targets"`
}

type ProxyCheckTarget struct {
	ID             string `yaml:"id" json:"id"`
	Name           string `yaml:"name" json:"name"`
	Type           string `yaml:"type" json:"type"`
	URL            string `yaml:"url" json:"url"`
	Parser         string `yaml:"parser,omitempty" json:"parser,omitempty"`
	TimeoutMs      int    `yaml:"timeout_ms,omitempty" json:"timeoutMs,omitempty"`
	ExpectedStatus []int  `yaml:"expected_status,omitempty" json:"expectedStatus,omitempty"`
}

type DatabaseConfig struct {
	Type   string       `yaml:"type"`
	SQLite SQLiteConfig `yaml:"sqlite"`
}

type SQLiteConfig struct {
	Path string `yaml:"path"`
}

type BackupConfig struct {
	LocalDirectory string               `yaml:"local_directory,omitempty"`
	Channels       BackupChannelsConfig `yaml:"channels"`
	Schedule       BackupScheduleConfig `yaml:"schedule"`
}

type BackupChannelsConfig struct {
	OpenList OpenListChannelConfig `yaml:"openlist"`
	S3       S3ChannelConfig       `yaml:"s3,omitempty"`
}

type OpenListChannelConfig struct {
	BaseURL             string `yaml:"base_url,omitempty"`
	RemotePath          string `yaml:"remote_path,omitempty"`
	AuthMode            string `yaml:"auth_mode,omitempty"`
	Username            string `yaml:"username,omitempty"`
	Password            string `yaml:"password,omitempty"`
	Token               string `yaml:"token,omitempty"`
	UploadRateLimitMBps int    `yaml:"upload_rate_limit_mbps,omitempty"`
}

type S3ChannelConfig struct {
	Endpoint        string `yaml:"endpoint,omitempty"`
	Region          string `yaml:"region,omitempty"`
	Bucket          string `yaml:"bucket,omitempty"`
	Prefix          string `yaml:"prefix,omitempty"`
	AccessKeyID     string `yaml:"access_key_id,omitempty"`
	SecretAccessKey string `yaml:"secret_access_key,omitempty"`
	SessionToken    string `yaml:"session_token,omitempty"`
	ForcePathStyle  bool   `yaml:"force_path_style,omitempty"`
}

func (c *BackupConfig) UnmarshalYAML(node *yaml.Node) error {
	var decoded struct {
		LocalDirectory string                `yaml:"local_directory"`
		Channels       BackupChannelsConfig  `yaml:"channels"`
		OpenList       OpenListChannelConfig `yaml:"openlist"`
		Schedule       BackupScheduleConfig  `yaml:"schedule"`
	}
	if err := node.Decode(&decoded); err != nil {
		return err
	}

	channels := decoded.Channels
	openList := channels.OpenList
	if strings.TrimSpace(openList.BaseURL) == "" {
		openList.BaseURL = decoded.OpenList.BaseURL
	}
	if strings.TrimSpace(openList.RemotePath) == "" {
		openList.RemotePath = decoded.OpenList.RemotePath
	}
	if strings.TrimSpace(openList.Token) == "" {
		openList.Token = decoded.OpenList.Token
	}
	if strings.TrimSpace(openList.AuthMode) == "" {
		openList.AuthMode = decoded.OpenList.AuthMode
	}
	if strings.TrimSpace(openList.Username) == "" {
		openList.Username = decoded.OpenList.Username
	}
	if strings.TrimSpace(openList.Password) == "" {
		openList.Password = decoded.OpenList.Password
	}
	if openList.UploadRateLimitMBps == 0 {
		openList.UploadRateLimitMBps = decoded.OpenList.UploadRateLimitMBps
	}
	channels.OpenList = openList
	c.LocalDirectory = strings.TrimSpace(decoded.LocalDirectory)
	c.Channels = channels
	c.Schedule = decoded.Schedule
	c.Schedule.Targets = NormalizeBackupScheduleTargets(c.Schedule.Targets)
	if len(c.Schedule.Targets) == 0 && c.Schedule.Enabled && strings.TrimSpace(openList.BaseURL) != "" {
		c.Schedule.Targets = []string{"openlist"}
	}
	if c.Schedule.RetentionCount < 0 {
		c.Schedule.RetentionCount = 0
	}
	return nil
}

type BackupScheduleConfig struct {
	Enabled           bool     `yaml:"enabled" json:"enabled"`
	DailyTime         string   `yaml:"daily_time" json:"dailyTime"`
	Targets           []string `yaml:"targets,omitempty" json:"targets,omitempty"`
	RetentionCount    int      `yaml:"retention_count,omitempty" json:"retentionCount,omitempty"`
	RecentBackupTimes []string `yaml:"recent_backup_times,omitempty" json:"recentBackupTimes,omitempty"`
}

// NormalizeBackupScheduleTargets 规范化定时备份目标列表，仅保留 local / openlist / s3 并去重。
func NormalizeBackupScheduleTargets(targets []string) []string {
	if len(targets) == 0 {
		return nil
	}
	result := make([]string, 0, len(targets))
	seen := make(map[string]struct{}, len(targets))
	for _, raw := range targets {
		target := strings.ToLower(strings.TrimSpace(raw))
		switch target {
		case "local", "openlist", "s3":
		default:
			continue
		}
		if _, exists := seen[target]; exists {
			continue
		}
		seen[target] = struct{}{}
		result = append(result, target)
	}
	if len(result) == 0 {
		return nil
	}
	return result
}

// EffectiveTargets 返回规范化后的定时备份目标；旧配置未显式设置 targets 且启用了定时备份并配置了 OpenList 时兼容回退为 ["openlist"]。
func (s BackupScheduleConfig) EffectiveTargets(openListConfigured bool) []string {
	if targets := NormalizeBackupScheduleTargets(s.Targets); len(targets) > 0 {
		return targets
	}
	if s.Enabled && openListConfigured {
		return []string{"openlist"}
	}
	return nil
}

// NormalizedRetentionCount 返回规范化后的保留份数（<=0 表示不自动清理）。
func (s BackupScheduleConfig) NormalizedRetentionCount() int {
	if s.RetentionCount <= 0 {
		return 0
	}
	return s.RetentionCount
}

type AppConfig struct {
	Name   string       `yaml:"name"`
	Window WindowConfig `yaml:"window"`
}

type WindowConfig struct {
	Width     int `yaml:"width"`
	Height    int `yaml:"height"`
	MinWidth  int `yaml:"min_width"`
	MinHeight int `yaml:"min_height"`
}

type RuntimeConfig struct {
	MaxMemoryMB int `yaml:"max_memory_mb"`
	GCPercent   int `yaml:"gc_percent"`
}

type BrowserBookmark struct {
	Name        string `yaml:"name" json:"name"`
	URL         string `yaml:"url" json:"url"`
	OpenOnStart bool   `yaml:"open_on_start,omitempty" json:"openOnStart"`
}

type BrowserConfig struct {
	UserDataRoot           string   `yaml:"user_data_root"`
	DefaultFingerprintArgs []string `yaml:"default_fingerprint_args"`
	DefaultLaunchArgs      []string `yaml:"default_launch_args"`
	DefaultStartURLs       []string `yaml:"default_start_urls"`
	// Deprecated: 不再生效，仅保留旧 config.yaml 兼容反序列化。
	LightStartEnabled  *bool `yaml:"light_start_enabled,omitempty"`
	RestoreLastSession bool  `yaml:"restore_last_session"`
	// AutoSyncDisplayScale 未显式配置时默认开启：Aliasmode 内核在非 100% 缩放宿主机上自动注入 --force-device-scale-factor。
	AutoSyncDisplayScale *bool `yaml:"auto_sync_display_scale,omitempty"`
	// Deprecated: 不再生效，仅保留旧 config.yaml 兼容反序列化。
	StartReadyTimeoutMs int `yaml:"start_ready_timeout_ms,omitempty"`
	// Deprecated: 不再生效，仅保留旧 config.yaml 兼容反序列化。
	StartStableWindowMs int `yaml:"start_stable_window_ms,omitempty"`
	// MaxConcurrentInstances 同时运行实例数上限；0 表示不限制，超出后启动请求排队等待空闲名额。
	MaxConcurrentInstances int                    `yaml:"max_concurrent_instances,omitempty"`
	DefaultBookmarks       []BrowserBookmark      `yaml:"default_bookmarks,omitempty"`
	DeletedBookmarkURLs    []string               `yaml:"deleted_bookmark_urls,omitempty"`
	Cores                  []BrowserCore          `yaml:"cores,omitempty"`
	Proxies                []BrowserProxy         `yaml:"proxies,omitempty"`
	Profiles               []BrowserProfileConfig `yaml:"profiles,omitempty"`
	// AlignRecords 订阅源对齐记录（sourceId -> 最近 3 条），由刷新自动对齐与对齐工作台写入。
	AlignRecords     map[string][]SourceAlignRecord `yaml:"align_records,omitempty" json:"align_records,omitempty"`
	ChromeBinaryPath string                         `yaml:"chrome_binary_path,omitempty"`
	MihomoBinaryPath string                         `yaml:"mihomo_binary_path,omitempty"`
	ClashBinaryPath  string                         `yaml:"clash_binary_path,omitempty"`
	CoreRoot         string                         `yaml:"core_root,omitempty"`
	DefaultCoreId    string                         `yaml:"default_core_id,omitempty"`
	// BridgeCustomDNS 全局自定义桥接 DNS：非空时覆盖节点/订阅 DNS，
	// 支持每行一个地址或整段 Clash dns: YAML；留空则使用节点自带的订阅 DNS。
	BridgeCustomDNS string `yaml:"bridge_custom_dns,omitempty" json:"bridgeCustomDns,omitempty"`
	// ProxyWorkdirRetentionDays 代理内核工作目录保留天数；<=0 使用默认值 3。
	ProxyWorkdirRetentionDays int                  `yaml:"proxy_workdir_retention_days,omitempty"`
	Environments              []BrowserEnvironment `yaml:"environments,omitempty"`
	// ProxySourceIgnoredNames 按 sourceId 记录订阅刷新时要跳过的节点名（导入预览里被用户取消勾选的节点）。
	// 之前只存在前端 localStorage，后端定时刷新无法感知，导致被忽略节点反复“复活”。
	ProxySourceIgnoredNames map[string][]string `yaml:"proxy_source_ignored_names,omitempty" json:"proxySourceIgnoredNames,omitempty"`
	// ExternalURLRules 按域名记忆的外部链接默认打开规则。
	ExternalURLRules []ExternalURLRule `yaml:"external_url_rules,omitempty" json:"externalUrlRules,omitempty"`
	// FingerprintCheckURL 可选覆盖默认在线环境体检页地址（留空使用默认官方检测站 https://fingerprint.horizon2nd.com/，支持 HTTP 请求头回显）。
	FingerprintCheckURL string `yaml:"fingerprint_check_url,omitempty" json:"fingerprintCheckUrl,omitempty"`
}

// ExternalURLRule 按域名记忆的外部 URL 打开方式规则。
type ExternalURLRule struct {
	Domain     string `yaml:"domain" json:"domain"`
	TargetType string `yaml:"target_type" json:"targetType"`
	TargetID   string `yaml:"target_id" json:"targetId"`
	UpdatedAt  string `yaml:"updated_at" json:"updatedAt"`
}

// NormalizeExternalURLDomain 规范化外部 URL 域名（小写、去除协议/路径/端口与末尾点）。
func NormalizeExternalURLDomain(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	host := trimmed
	if strings.Contains(trimmed, "://") {
		if parsed, err := url.Parse(trimmed); err == nil && parsed != nil && strings.TrimSpace(parsed.Host) != "" {
			host = parsed.Host
		}
	} else if idx := strings.IndexAny(trimmed, "/?#"); idx >= 0 {
		host = trimmed[:idx]
	}
	host = strings.TrimSpace(host)
	if parsedHost, _, err := net.SplitHostPort(host); err == nil {
		host = parsedHost
	} else if strings.Count(host, ":") == 1 {
		if colonIdx := strings.Index(host, ":"); colonIdx > 0 {
			host = host[:colonIdx]
		}
	}
	host = strings.TrimPrefix(host, "[")
	host = strings.TrimSuffix(host, "]")
	host = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(host)), ".")
	return host
}

// AutoSyncDisplayScaleEnabled 未显式配置时默认开启高分屏自适应缩放（仅 Aliasmode 生效）。
func (c BrowserConfig) AutoSyncDisplayScaleEnabled() bool {
	return c.AutoSyncDisplayScale == nil || *c.AutoSyncDisplayScale
}

// BridgeCustomDNSValue 返回全局自定义桥接 DNS；未配置时返回空串（回退节点/订阅 DNS）。
func BridgeCustomDNSValue(cfg *Config) string {
	if cfg == nil {
		return ""
	}
	return strings.TrimSpace(cfg.Browser.BridgeCustomDNS)
}

type BrowserCore struct {
	CoreId     string `yaml:"core_id" json:"coreId"`
	CoreName   string `yaml:"core_name" json:"coreName"`
	CorePath   string `yaml:"core_path" json:"corePath"`
	EngineType string `yaml:"engine_type,omitempty" json:"engineType,omitempty"`
	IsDefault  bool   `yaml:"is_default" json:"isDefault"`
}

type BrowserProxy struct {
	ProxyId                string `yaml:"proxy_id" json:"proxyId"`
	ProxyName              string `yaml:"proxy_name" json:"proxyName"`
	ProxyConfig            string `yaml:"proxy_config" json:"proxyConfig"`
	DnsServers             string `yaml:"dns_servers,omitempty" json:"dnsServers,omitempty"`
	GroupName              string `yaml:"group_name,omitempty" json:"groupName,omitempty"`
	SortOrder              int    `yaml:"sort_order,omitempty" json:"sortOrder,omitempty"`
	SourceID               string `yaml:"source_id,omitempty" json:"sourceId,omitempty"`
	SourceURL              string `yaml:"source_url,omitempty" json:"sourceUrl,omitempty"`
	SourceNamePrefix       string `yaml:"source_name_prefix,omitempty" json:"sourceNamePrefix,omitempty"`
	SourceAutoRefresh      bool   `yaml:"source_auto_refresh,omitempty" json:"sourceAutoRefresh,omitempty"`
	SourceRefreshIntervalM int    `yaml:"source_refresh_interval_m,omitempty" json:"sourceRefreshIntervalM,omitempty"`
	SourceLastRefreshAt    string `yaml:"source_last_refresh_at,omitempty" json:"sourceLastRefreshAt,omitempty"`
	// SourceFetchProxyID 该订阅源拉取订阅内容时使用的代理（导入时选定并持久化）。
	// 为空表示直连；定时刷新与手动刷新都会复用它，避免被墙订阅导入后无法再刷新。
	SourceFetchProxyID string `yaml:"source_fetch_proxy_id,omitempty" json:"sourceFetchProxyId,omitempty"`
	// SourceLastRefreshError 最近一次刷新失败的错误信息（成功刷新后清空）。
	// 失败必须留下明确记录，不能只靠日志，否则前端无法展示"上次刷新失败"。
	SourceLastRefreshError string `yaml:"source_last_refresh_error,omitempty" json:"sourceLastRefreshError,omitempty"`
	// SourceMissing 订阅刷新后该节点已不在来源列表中（名称/国家都匹配不上）。
	// 节点保留在池内、实例绑定不变，仅标记异常供 UI 与排查使用。
	SourceMissing        bool   `yaml:"source_missing,omitempty" json:"sourceMissing,omitempty"`
	SourceMissingSince   string `yaml:"source_missing_since,omitempty" json:"sourceMissingSince,omitempty"`
	LastLatencyMs        int64  `yaml:"-" json:"lastLatencyMs"`
	LastTestOk           bool   `yaml:"-" json:"lastTestOk"`
	LastTestedAt         string `yaml:"-" json:"lastTestedAt"`
	LastTestEngine       string `yaml:"-" json:"lastTestEngine,omitempty"`
	LastTestFingerprint  string `yaml:"-" json:"-"`
	SpeedTestFingerprint string `yaml:"-" json:"speedTestFingerprint"`
	LastIPHealthJSON     string `yaml:"-" json:"lastIPHealthJson,omitempty"`
}

type BrowserEnvironment struct {
	CoreId      string `yaml:"core_id" json:"coreId"`
	CoreName    string `yaml:"core_name" json:"coreName"`
	CorePath    string `yaml:"core_path" json:"corePath"`
	ProxyConfig string `yaml:"proxy_config" json:"proxyConfig"`
	IsDefault   bool   `yaml:"is_default" json:"isDefault"`
}

type BrowserProfileConfig struct {
	ProfileId          string   `yaml:"profile_id" json:"profileId"`
	ProfileName        string   `yaml:"profile_name" json:"profileName"`
	UserDataDir        string   `yaml:"user_data_dir" json:"userDataDir"`
	CoreId             string   `yaml:"core_id" json:"coreId"`
	RestoreLastSession string   `yaml:"restore_last_session,omitempty" json:"restoreLastSession,omitempty"`
	FingerprintArgs    []string `yaml:"fingerprint_args" json:"fingerprintArgs"`
	ProxyMode          string   `yaml:"proxy_mode,omitempty" json:"proxyMode,omitempty"`
	ProxyId            string   `yaml:"proxy_id" json:"proxyId"`
	ProxyConfig        string   `yaml:"proxy_config" json:"proxyConfig"`
	ProxyGroupName     string   `yaml:"proxy_group_name,omitempty" json:"proxyGroupName,omitempty"`
	ProxyBindSourceID  string   `yaml:"proxy_bind_source_id,omitempty" json:"proxyBindSourceId,omitempty"`
	ProxyBindSourceURL string   `yaml:"proxy_bind_source_url,omitempty" json:"proxyBindSourceUrl,omitempty"`
	ProxyBindName      string   `yaml:"proxy_bind_name,omitempty" json:"proxyBindName,omitempty"`
	ProxyBindUpdatedAt string   `yaml:"proxy_bind_updated_at,omitempty" json:"proxyBindUpdatedAt,omitempty"`
	MemoryLimitMB      int      `yaml:"memory_limit_mb,omitempty" json:"memoryLimitMb,omitempty"`
	LaunchArgs         []string `yaml:"launch_args" json:"launchArgs"`
	Tags               []string `yaml:"tags" json:"tags"`
	Keywords           []string `yaml:"keywords,omitempty" json:"keywords,omitempty"`
	CreatedAt          string   `yaml:"created_at" json:"createdAt"`
	UpdatedAt          string   `yaml:"updated_at" json:"updatedAt"`
}

type LoggingConfig struct {
	Level           string            `yaml:"level"`
	FileEnabled     bool              `yaml:"file_enabled"`
	FilePath        string            `yaml:"file_path"`
	Format          string            `yaml:"format"`
	BufferSize      int               `yaml:"buffer_size"`
	AsyncQueueSize  int               `yaml:"async_queue_size"`
	FlushIntervalMs int               `yaml:"flush_interval_ms"`
	Rotation        RotationConfig    `yaml:"rotation"`
	Interceptor     InterceptorConfig `yaml:"interceptor"`
}

type RotationConfig struct {
	Enabled      bool   `yaml:"enabled"`
	MaxSizeMB    int    `yaml:"max_size_mb"`
	MaxAge       int    `yaml:"max_age"`
	MaxBackups   int    `yaml:"max_backups"`
	TimeInterval string `yaml:"time_interval"`
}

type InterceptorConfig struct {
	Enabled         bool     `yaml:"enabled"`
	LogParameters   bool     `yaml:"log_parameters"`
	LogResults      bool     `yaml:"log_results"`
	SensitiveFields []string `yaml:"sensitive_fields"`
}
