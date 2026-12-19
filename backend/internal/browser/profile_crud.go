package browser

import (
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/logger"
	"fmt"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
)

// List 获取配置列表
func (m *Manager) List() []Profile {
	log := logger.New("Browser")
	m.InitData()
	m.Mutex.Lock()
	defer m.Mutex.Unlock()
	list := make([]Profile, 0, len(m.Profiles))
	for _, profile := range m.Profiles {
		p := *profile
		list = append(list, p)
	}
	sort.Slice(list, func(i, j int) bool {
		return list[i].ProfileId < list[j].ProfileId
	})
	log.Debug("浏览器配置列表查询", logger.F("count", len(list)))
	return list
}

// ListByTag 按标签筛选配置列表
func (m *Manager) ListByTag(tag string) []Profile {
	tag = strings.TrimSpace(tag)
	all := m.List()
	if tag == "" {
		return all
	}
	result := make([]Profile, 0)
	for _, p := range all {
		for _, t := range p.Tags {
			if strings.EqualFold(t, tag) {
				result = append(result, p)
				break
			}
		}
	}
	return result
}

// GetAllTags 获取所有已使用的标签（去重排序）
func (m *Manager) GetAllTags() []string {
	m.InitData()
	m.Mutex.Lock()
	defer m.Mutex.Unlock()
	seen := make(map[string]struct{})
	for _, p := range m.Profiles {
		for _, t := range p.Tags {
			t = strings.TrimSpace(t)
			if t != "" {
				seen[t] = struct{}{}
			}
		}
	}
	tags := make([]string, 0, len(seen))
	for t := range seen {
		tags = append(tags, t)
	}
	sort.Strings(tags)
	return tags
}

// Create 创建配置
func (m *Manager) Create(input ProfileInput) (*Profile, error) {
	log := logger.New("Browser")
	m.InitData()

	var defaultFingerprintArgs []string
	if m.Config != nil {
		unlock := config.LockConfigWrite()
		defaultFingerprintArgs = append([]string{}, m.Config.Browser.DefaultFingerprintArgs...)
		unlock()
	}

	m.Mutex.Lock()
	defer m.Mutex.Unlock()

	now := time.Now().Format(time.RFC3339)
	profileId := uuid.NewString()
	userDataDir := strings.TrimSpace(input.UserDataDir)
	if userDataDir == "" {
		userDataDir = profileId
	}
	resolvedProxy, err := m.resolveProfileProxyInput(input)
	if err != nil {
		log.Error("代理绑定失败", logger.F("profile_id", profileId), logger.F("proxy_id", strings.TrimSpace(input.ProxyId)), logger.F("error", err.Error()))
		return nil, err
	}
	coreId := normalizeProfileCoreID(input.CoreId)
	if coreId == "" {
		if defaultCore, ok := m.GetDefaultCore(); ok {
			coreId = defaultCore.CoreId
		}
	}
	fingerprintArgs := SanitizeManagedLaunchArgs(input.FingerprintArgs)
	if len(fingerprintArgs) == 0 {
		fingerprintArgs = SanitizeManagedLaunchArgs(defaultFingerprintArgs)
	}
	fingerprintArgs = upgradeLegacyMinimalFingerprintArgs(fingerprintArgs)
	fingerprintArgs = EnsureExplicitFingerprintSeed(fingerprintArgs, profileId)
	launchArgs := SanitizeManagedLaunchArgs(input.LaunchArgs)
	profile := &Profile{
		ProfileId:          profileId,
		ProfileName:        input.ProfileName,
		UserDataDir:        userDataDir,
		CoreId:             coreId,
		RestoreLastSession: NormalizeRestoreLastSessionMode(input.RestoreLastSession),
		FingerprintArgs:    fingerprintArgs,
		ProxyMode:          resolvedProxy.ProxyMode,
		ProxyId:            resolvedProxy.ProxyId,
		ProxyConfig:        resolvedProxy.ProxyConfig,
		ProxyGroupName:     resolvedProxy.ProxyGroupName,
		MemoryLimitMB:      normalizeMemoryLimitMB(input.MemoryLimitMB),
		LaunchArgs:         launchArgs,
		Tags:               input.Tags,
		Keywords:           append([]string{}, input.Keywords...),
		GroupId:            strings.TrimSpace(input.GroupId),
		Running:            false,
		Pid:                0,
		LastError:          "",
		CreatedAt:          now,
		UpdatedAt:          now,
	}
	if resolvedProxy.HasSelectedProxy {
		_ = BindProfileToProxy(profile, resolvedProxy.SelectedProxy, true)
	} else if resolvedProxy.FallbackToDirect {
		log.Error("创建实例时未提供代理绑定",
			logger.F("profile_id", profileId),
			logger.F("proxy_mode", resolvedProxy.ProxyMode),
		)
		return nil, fmt.Errorf("实例未提供代理绑定：请显式选择代理池节点或直连后再创建（不支持静默直连）")
	}
	log.Info("浏览器配置创建", logger.F("profile_id", profileId), logger.F("profile_name", input.ProfileName))
	// 只写新增的这条记录：全量保存会随已有实例数量线性变慢（每条一次 SQLite 事务提交）。
	if err := m.addProfile(profile); err != nil {
		return nil, err
	}
	return profile, nil
}

func buildProfileGroupID(value string) string {
	return strings.TrimSpace(value)
}

func sameProfileUserDataDir(current string, next string) bool {
	c := strings.TrimSpace(current)
	n := strings.TrimSpace(next)
	if c == "" || n == "" {
		return c == n
	}
	cleanCurrent := filepath.ToSlash(filepath.Clean(c))
	cleanNext := filepath.ToSlash(filepath.Clean(n))
	if runtime.GOOS == "windows" {
		return strings.EqualFold(cleanCurrent, cleanNext)
	}
	return cleanCurrent == cleanNext
}

func cloneProfileStringSlice(items []string) []string {
	if items == nil {
		return nil
	}
	return append([]string{}, items...)
}

func cloneProfile(profile *Profile) *Profile {
	if profile == nil {
		return nil
	}
	copied := *profile
	copied.FingerprintArgs = cloneProfileStringSlice(profile.FingerprintArgs)
	copied.LaunchArgs = cloneProfileStringSlice(profile.LaunchArgs)
	copied.LastLaunchArgs = cloneProfileStringSlice(profile.LastLaunchArgs)
	copied.Tags = cloneProfileStringSlice(profile.Tags)
	copied.Keywords = cloneProfileStringSlice(profile.Keywords)
	return &copied
}

// Update 更新配置
func (m *Manager) Update(profileId string, input ProfileInput) (*Profile, error) {
	log := logger.New("Browser")
	m.InitData()
	m.Mutex.Lock()
	defer m.Mutex.Unlock()

	profile, exists := m.Profiles[profileId]
	if !exists {
		log.Error("浏览器配置不存在", logger.F("profile_id", profileId))
		return nil, fmt.Errorf("profile not found")
	}
	if profile.Running && !sameProfileUserDataDir(profile.UserDataDir, input.UserDataDir) {
		return nil, fmt.Errorf("实例正在运行，不能修改用户数据目录，请先停止后再试")
	}
	resolvedProxy, err := m.resolveProfileProxyInput(input)
	if err != nil {
		log.Error("代理绑定失败", logger.F("profile_id", profileId), logger.F("proxy_id", strings.TrimSpace(input.ProxyId)), logger.F("error", err.Error()))
		return nil, err
	}

	candidate := cloneProfile(profile)
	candidate.ProfileName = input.ProfileName
	if !profile.Running {
		candidate.UserDataDir = input.UserDataDir
	}
	candidate.CoreId = normalizeProfileCoreID(input.CoreId)
	candidate.RestoreLastSession = NormalizeRestoreLastSessionMode(input.RestoreLastSession)
	candidate.FingerprintArgs = upgradeLegacyMinimalFingerprintArgs(SanitizeManagedLaunchArgs(input.FingerprintArgs))
	candidate.ProxyMode = resolvedProxy.ProxyMode
	candidate.ProxyGroupName = resolvedProxy.ProxyGroupName
	if resolvedProxy.HasSelectedProxy {
		_ = BindProfileToProxy(candidate, resolvedProxy.SelectedProxy, true)
	} else if resolvedProxy.FallbackToDirect {
		// 空代理输入既不保留（用户以为改了）也不自动改直连（暴露真实 IP）：直接报错。
		// 调用方必须显式传入代理池节点 ID，或显式传入直连 ID。
		log.Error("更新实例时未提供代理绑定",
			logger.F("profile_id", profileId),
			logger.F("current_proxy_id", profile.ProxyId),
		)
		return nil, fmt.Errorf("实例未提供代理绑定：请显式选择代理池节点或直连后再保存（不支持清空代理）")
	} else {
		candidate.ProxyId = resolvedProxy.ProxyId
		candidate.ProxyConfig = resolvedProxy.ProxyConfig
		_ = ClearProfileProxyBinding(candidate)
	}
	candidate.MemoryLimitMB = normalizeMemoryLimitMB(input.MemoryLimitMB)
	candidate.LaunchArgs = SanitizeManagedLaunchArgs(input.LaunchArgs)
	candidate.Tags = cloneProfileStringSlice(input.Tags)
	candidate.Keywords = append([]string{}, input.Keywords...)
	candidate.GroupId = buildProfileGroupID(input.GroupId)
	candidate.UpdatedAt = time.Now().Format(time.RFC3339)

	// 先持久化副本再提交内存状态；保存失败时不污染当前运行态配置。
	if m.ProfileDAO != nil {
		if err := m.saveProfile(candidate); err != nil {
			return nil, err
		}
		*profile = *candidate
	} else {
		previous := m.Config.Browser.Profiles
		m.Profiles[profileId] = candidate
		if err := m.SaveProfiles(); err != nil {
			m.Profiles[profileId] = profile
			m.Config.Browser.Profiles = previous
			return nil, err
		}
		*profile = *candidate
		m.Profiles[profileId] = profile
	}

	log.Info("浏览器配置更新", logger.F("profile_id", profileId), logger.F("profile_name", input.ProfileName))
	return profile, nil
}

// SetKeywords 设置实例关键字（独立接口，不影响其他字段）
func (m *Manager) SetKeywords(profileId string, keywords []string) (*Profile, error) {
	log := logger.New("Browser")
	m.InitData()
	m.Mutex.Lock()
	defer m.Mutex.Unlock()

	profile, exists := m.Profiles[profileId]
	if !exists {
		return nil, fmt.Errorf("profile not found")
	}
	profile.Keywords = append([]string{}, keywords...)
	profile.UpdatedAt = time.Now().Format(time.RFC3339)

	log.Info("关键字更新", logger.F("profile_id", profileId))
	if err := m.saveProfile(profile); err != nil {
		return nil, err
	}
	return profile, nil
}

type managedLaunchArgSpec struct {
	prefix     string
	takesValue bool
}

var managedLaunchArgSpecs = []managedLaunchArgSpec{
	{prefix: "--user-data-dir", takesValue: true},
	{prefix: "--remote-debugging-port", takesValue: true},
	{prefix: "--remote-debugging-address", takesValue: true},
	{prefix: "--remote-debugging-pipe", takesValue: false},
	{prefix: "--remote-allow-origins", takesValue: true},
	{prefix: "--proxy-server", takesValue: true},
	{prefix: "--no-proxy-server", takesValue: false},
	{prefix: "--proxy-pac-url", takesValue: true},
	{prefix: "--proxy-auto-detect", takesValue: false},
	{prefix: "--load-extension", takesValue: true},
	{prefix: "--disable-extensions-except", takesValue: true},
	{prefix: "--restore-last-session", takesValue: false},
}

// SanitizeManagedLaunchArgs strips system-managed, proxy-bypass, and CDP flags from args.
func SanitizeManagedLaunchArgs(args []string) []string {
	sanitized, _ := SanitizeManagedLaunchArgsWithRemoved(args)
	return sanitized
}

// SanitizeManagedLaunchArgsWithRemoved strips managed flags and returns both sanitized args and removed flag prefixes.
func SanitizeManagedLaunchArgsWithRemoved(args []string) ([]string, []string) {
	if len(args) == 0 {
		return nil, nil
	}

	sanitized := make([]string, 0, len(args))
	removed := make([]string, 0, 4)

	for i := 0; i < len(args); i++ {
		arg := strings.TrimSpace(args[i])
		if arg == "" {
			continue
		}

		spec, matched := matchManagedLaunchArg(arg)
		if !matched {
			sanitized = append(sanitized, arg)
			continue
		}

		removed = appendUniqueFold(removed, spec.prefix)
		if spec.takesValue && !strings.Contains(arg, "=") && i+1 < len(args) {
			next := strings.TrimSpace(args[i+1])
			if next != "" && !strings.HasPrefix(next, "-") {
				i++
			}
		}
	}

	return sanitized, removed
}

func matchManagedLaunchArg(arg string) (managedLaunchArgSpec, bool) {
	lowerArg := strings.ToLower(arg)
	for _, spec := range managedLaunchArgSpecs {
		lowerPrefix := strings.ToLower(spec.prefix)
		if lowerArg == lowerPrefix || strings.HasPrefix(lowerArg, lowerPrefix+"=") {
			return spec, true
		}
	}
	return managedLaunchArgSpec{}, false
}

func appendUniqueFold(items []string, value string) []string {
	for _, item := range items {
		if strings.EqualFold(item, value) {
			return items
		}
	}
	return append(items, value)
}
