package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/logger"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
)

type BrowserProfile = browser.Profile
type BrowserProfileInput = browser.ProfileInput
type BrowserSettings = browser.Settings
type BrowserProxy = browser.Proxy
type BrowserCore = browser.Core
type BrowserCoreInput = browser.CoreInput
type BrowserCoreValidateResult = browser.CoreValidateResult
type BrowserCoreExtendedInfo = browser.CoreExtendedInfo
type BrowserProfileCopyOptions = browser.ProfileCopyOptions

// BrowserProfileList 获取所有实例列表
func (a *App) BrowserProfileList() []BrowserProfile {
	if a == nil || a.browserMgr == nil {
		return []BrowserProfile{}
	}
	return a.browserMgr.List()
}

// BrowserProfileListByTag 按标签筛选实例列表
func (a *App) BrowserProfileListByTag(tag string) []BrowserProfile {
	if a == nil || a.browserMgr == nil {
		return []BrowserProfile{}
	}
	return a.browserMgr.ListByTag(tag)
}

// BrowserGetAllTags 获取所有已使用的标签
func (a *App) BrowserGetAllTags() []string {
	if a == nil || a.browserMgr == nil {
		return []string{}
	}
	return a.browserMgr.GetAllTags()
}

// BrowserProfileSetKeywords 设置实例关键字
func (a *App) BrowserProfileSetKeywords(profileId string, keywords []string) (*BrowserProfile, error) {
	return a.browserMgr.SetKeywords(profileId, keywords)
}

func (a *App) BrowserProfileCreate(input BrowserProfileInput) (*BrowserProfile, error) {
	return a.browserMgr.Create(input)
}

func (a *App) BrowserProfileUpdate(profileId string, input BrowserProfileInput) (*BrowserProfile, error) {
	return a.browserMgr.Update(profileId, input)
}

func (a *App) BrowserProfileDelete(profileId string) error {
	if a == nil || a.browserMgr == nil {
		return fmt.Errorf("browser manager is nil")
	}
	for _, profile := range a.browserMgr.List() {
		if profile.ProfileId != profileId || !profile.Running {
			continue
		}
		if _, err := a.BrowserInstanceStop(profileId); err != nil {
			return fmt.Errorf("删除实例前停止浏览器失败：%w", err)
		}
		break
	}
	return a.browserMgr.Delete(profileId)
}

// BrowserProfileTrashList 获取回收站实例列表
func (a *App) BrowserProfileTrashList() []BrowserProfile { return a.browserMgr.ListDeleted() }

// TrashProfileItem 描述回收站中的实例及磁盘占用体积。
type TrashProfileItem struct {
	BrowserProfile
	DiskSizeBytes int64 `json:"diskSizeBytes"`
}

// BrowserProfileTrashListWithSize 获取回收站实例列表及各实例用户数据目录磁盘体积。
func (a *App) BrowserProfileTrashListWithSize() ([]TrashProfileItem, error) {
	if a == nil || a.browserMgr == nil {
		return nil, fmt.Errorf("浏览器管理器未就绪")
	}
	deleted := a.browserMgr.ListDeleted()
	items := make([]TrashProfileItem, 0, len(deleted))
	for _, profile := range deleted {
		p := profile
		items = append(items, TrashProfileItem{
			BrowserProfile: p,
			DiskSizeBytes:  a.browserMgr.BrowserProfileDirSizeBytes(&p),
		})
	}
	return items, nil
}

// BrowserProfileBatchRestore 批量从回收站恢复实例，返回恢复数量。
func (a *App) BrowserProfileBatchRestore(profileIds []string) (int, error) {
	if a == nil || a.browserMgr == nil {
		return 0, fmt.Errorf("浏览器管理器未就绪")
	}
	return a.browserMgr.BatchRestore(profileIds)
}

// BrowserProfileBatchPermanentlyDelete 批量从回收站彻底删除实例并清理磁盘目录，返回删除数量。
func (a *App) BrowserProfileBatchPermanentlyDelete(profileIds []string) (int, error) {
	if a == nil || a.browserMgr == nil {
		return 0, fmt.Errorf("浏览器管理器未就绪")
	}
	return a.browserMgr.BatchPermanentlyDelete(profileIds)
}

// BrowserProfileRestore 从回收站恢复实例
func (a *App) BrowserProfileRestore(profileId string) (*BrowserProfile, error) {
	return a.browserMgr.Restore(profileId)
}

// BrowserProfilePermanentlyDelete 从回收站彻底删除实例
func (a *App) BrowserProfilePermanentlyDelete(profileId string) error {
	return a.browserMgr.PermanentlyDelete(profileId)
}

// BrowserProfileTrashCleanup 清理超过保留期的回收站实例
func (a *App) BrowserProfileTrashCleanup() error { return a.browserMgr.CleanupExpiredTrash() }

// BatchProxyAssignResult 描述批量 1:1 分配空闲代理的结果。
type BatchProxyAssignResult struct {
	AssignedCount     int      `json:"assignedCount"`
	UnassignedCount   int      `json:"unassignedCount"`
	SkippedRunningIds []string `json:"skippedRunningIds"`
	UpdatedProfileIds []string `json:"updatedProfileIds"`
}

// BrowserProfileBatchCreateInput 描述按模板批量创建实例的输入。
type BrowserProfileBatchCreateInput struct {
	NamePrefix           string   `json:"namePrefix"`
	StartIndex           int      `json:"startIndex"`
	Count                int      `json:"count"`
	CoreId               string   `json:"coreId"`
	GroupId              string   `json:"groupId"`
	Tags                 []string `json:"tags"`
	BaseFingerprintArgs  []string `json:"baseFingerprintArgs"`
	LaunchArgs           []string `json:"launchArgs"`
	ProxyStrategy        string   `json:"proxyStrategy"` // "direct" | "dynamic" | "idle_1to1"
	ProxyGroupName       string   `json:"proxyGroupName"`
	RandomizeFingerprint bool     `json:"randomizeFingerprint"`
}

// BrowserProfileBatchUpdateCore 批量切换实例内核；若包含任一运行中实例则原子拒绝整批并返回包含实例名的错误。
func (a *App) BrowserProfileBatchUpdateCore(profileIds []string, coreId string) (int, error) {
	if a == nil || a.browserMgr == nil {
		return 0, fmt.Errorf("浏览器管理器未就绪")
	}
	ids := dedupeProfileBatchIDs(profileIds)
	if len(ids) == 0 {
		return 0, nil
	}
	trimmedCoreID := strings.TrimSpace(coreId)
	if trimmedCoreID == "" || strings.EqualFold(trimmedCoreID, "default") {
		return 0, fmt.Errorf("请选择有效的目标内核")
	}

	cores := a.browserMgr.ListCores()
	canonicalCoreID := ""
	for _, c := range cores {
		if strings.EqualFold(strings.TrimSpace(c.CoreId), trimmedCoreID) {
			canonicalCoreID = strings.TrimSpace(c.CoreId)
			break
		}
	}
	if canonicalCoreID == "" {
		return 0, fmt.Errorf("目标内核不存在：%s", trimmedCoreID)
	}

	a.browserMgr.InitData()
	a.browserMgr.Mutex.Lock()
	defer a.browserMgr.Mutex.Unlock()

	runningNames := make([]string, 0)
	targets := make([]*BrowserProfile, 0, len(ids))
	for _, id := range ids {
		profile, exists := a.browserMgr.Profiles[id]
		if !exists || profile == nil {
			return 0, fmt.Errorf("实例不存在：%s", id)
		}
		if profile.Running || a.browserMgr.BrowserProcesses[id] != nil {
			name := strings.TrimSpace(profile.ProfileName)
			if name == "" {
				name = id
			}
			runningNames = append(runningNames, name)
		}
		targets = append(targets, profile)
	}
	if len(runningNames) > 0 {
		return 0, fmt.Errorf("存在运行中实例（%s），请先停止后再批量切换内核", strings.Join(runningNames, "、"))
	}

	now := time.Now().Format(time.RFC3339)
	candidates := make([]*BrowserProfile, 0, len(targets))
	for _, profile := range targets {
		copied := *profile
		copied.FingerprintArgs = append([]string{}, profile.FingerprintArgs...)
		copied.LaunchArgs = append([]string{}, profile.LaunchArgs...)
		copied.LastLaunchArgs = append([]string{}, profile.LastLaunchArgs...)
		copied.Tags = append([]string{}, profile.Tags...)
		copied.Keywords = append([]string{}, profile.Keywords...)
		copied.CoreId = canonicalCoreID
		copied.UpdatedAt = now
		candidates = append(candidates, &copied)
	}

	if a.browserMgr.ProfileDAO != nil {
		if err := a.browserMgr.ProfileDAO.UpsertMany(candidates); err != nil {
			return 0, err
		}
		for _, c := range candidates {
			a.browserMgr.Profiles[c.ProfileId] = c
		}
	} else {
		prev := make(map[string]*BrowserProfile, len(candidates))
		for _, c := range candidates {
			prev[c.ProfileId] = a.browserMgr.Profiles[c.ProfileId]
			a.browserMgr.Profiles[c.ProfileId] = c
		}
		if err := a.browserMgr.SaveProfiles(); err != nil {
			for id, oldProfile := range prev {
				a.browserMgr.Profiles[id] = oldProfile
			}
			return 0, err
		}
	}
	return len(candidates), nil
}

// BrowserProfileBatchAssignIdleProxies 将未绑定任何未删除实例的代理池节点按 1:1 顺序绑定到目标实例。
func (a *App) BrowserProfileBatchAssignIdleProxies(profileIds []string, groupName string, preferLowLatency bool) (BatchProxyAssignResult, error) {
	result := BatchProxyAssignResult{
		SkippedRunningIds: []string{},
		UpdatedProfileIds: []string{},
	}
	if a == nil || a.browserMgr == nil {
		return result, fmt.Errorf("浏览器管理器未就绪")
	}
	ids := dedupeProfileBatchIDs(profileIds)
	if len(ids) == 0 {
		return result, nil
	}

	proxies := a.getLatestProxies()
	a.browserMgr.InitData()
	a.browserMgr.Mutex.Lock()
	defer a.browserMgr.Mutex.Unlock()

	idleProxies := collectIdlePoolProxies(proxies, a.browserMgr.Profiles, groupName, preferLowLatency)
	now := time.Now().Format(time.RFC3339)

	candidates := make([]*BrowserProfile, 0, len(ids))
	idleIdx := 0
	for _, id := range ids {
		profile, exists := a.browserMgr.Profiles[id]
		if !exists || profile == nil {
			return result, fmt.Errorf("实例不存在：%s", id)
		}
		if profile.Running || a.browserMgr.BrowserProcesses[id] != nil {
			result.SkippedRunningIds = append(result.SkippedRunningIds, id)
			continue
		}
		if idleIdx >= len(idleProxies) {
			result.UnassignedCount++
			continue
		}

		copied := *profile
		copied.FingerprintArgs = append([]string{}, profile.FingerprintArgs...)
		copied.LaunchArgs = append([]string{}, profile.LaunchArgs...)
		copied.LastLaunchArgs = append([]string{}, profile.LastLaunchArgs...)
		copied.Tags = append([]string{}, profile.Tags...)
		copied.Keywords = append([]string{}, profile.Keywords...)
		copied.ProxyMode = browser.ProxyModeFixed
		copied.ProxyGroupName = ""
		_ = browser.BindProfileToProxy(&copied, idleProxies[idleIdx], true)
		copied.UpdatedAt = now
		idleIdx++
		candidates = append(candidates, &copied)
		result.UpdatedProfileIds = append(result.UpdatedProfileIds, id)
	}

	if len(candidates) > 0 {
		if a.browserMgr.ProfileDAO != nil {
			if err := a.browserMgr.ProfileDAO.UpsertMany(candidates); err != nil {
				return BatchProxyAssignResult{SkippedRunningIds: []string{}, UpdatedProfileIds: []string{}}, err
			}
			for _, c := range candidates {
				a.browserMgr.Profiles[c.ProfileId] = c
			}
		} else {
			prev := make(map[string]*BrowserProfile, len(candidates))
			for _, c := range candidates {
				prev[c.ProfileId] = a.browserMgr.Profiles[c.ProfileId]
				a.browserMgr.Profiles[c.ProfileId] = c
			}
			if err := a.browserMgr.SaveProfiles(); err != nil {
				for id, oldProfile := range prev {
					a.browserMgr.Profiles[id] = oldProfile
				}
				return BatchProxyAssignResult{SkippedRunningIds: []string{}, UpdatedProfileIds: []string{}}, err
			}
		}
	}

	result.AssignedCount = len(candidates)
	return result, nil
}

// BrowserProfileBatchCreate 原子预检后批量创建实例；idle_1to1 空闲代理不足时整批拒绝。
func (a *App) BrowserProfileBatchCreate(input BrowserProfileBatchCreateInput) ([]BrowserProfile, error) {
	if a == nil || a.browserMgr == nil {
		return nil, fmt.Errorf("浏览器管理器未就绪")
	}
	if input.Count < 1 || input.Count > 50 {
		return nil, fmt.Errorf("批量创建数量必须在 1 到 50 之间")
	}
	namePrefix := strings.TrimSpace(input.NamePrefix)
	if namePrefix == "" {
		return nil, fmt.Errorf("实例名称前缀不能为空")
	}
	strategy := strings.ToLower(strings.TrimSpace(input.ProxyStrategy))
	if strategy == "" {
		strategy = "direct"
	}
	switch strategy {
	case "direct", "dynamic", "idle_1to1":
	default:
		return nil, fmt.Errorf("不支持的代理分配策略：%s", input.ProxyStrategy)
	}

	cores := a.browserMgr.ListCores()
	resolvedCoreID := strings.TrimSpace(input.CoreId)
	if strings.EqualFold(resolvedCoreID, "default") {
		resolvedCoreID = ""
	}
	if resolvedCoreID != "" {
		matched := ""
		for _, c := range cores {
			if strings.EqualFold(strings.TrimSpace(c.CoreId), resolvedCoreID) {
				matched = strings.TrimSpace(c.CoreId)
				break
			}
		}
		if matched == "" {
			return nil, fmt.Errorf("指定的内核不存在：%s", resolvedCoreID)
		}
		resolvedCoreID = matched
	} else {
		for _, c := range cores {
			if c.IsDefault {
				resolvedCoreID = strings.TrimSpace(c.CoreId)
				break
			}
		}
		if resolvedCoreID == "" && len(cores) > 0 {
			resolvedCoreID = strings.TrimSpace(cores[0].CoreId)
		}
	}

	var defaultFingerprintArgs []string
	if a.config != nil {
		unlock := config.LockConfigWrite()
		defaultFingerprintArgs = append([]string{}, a.config.Browser.DefaultFingerprintArgs...)
		unlock()
	}

	proxies := a.getLatestProxies()
	a.browserMgr.InitData()
	a.browserMgr.Mutex.Lock()
	defer a.browserMgr.Mutex.Unlock()

	existingNames := make(map[string]struct{}, len(a.browserMgr.Profiles))
	for _, existing := range a.browserMgr.Profiles {
		if existing != nil {
			existingNames[strings.TrimSpace(existing.ProfileName)] = struct{}{}
		}
	}

	candidateNames := make([]string, input.Count)
	for i := 0; i < input.Count; i++ {
		name := fmt.Sprintf("%s%d", namePrefix, input.StartIndex+i)
		if _, exists := existingNames[name]; exists {
			return nil, fmt.Errorf("实例名称已存在：%s（已原子取消批量创建）", name)
		}
		existingNames[name] = struct{}{}
		candidateNames[i] = name
	}

	var idleProxies []BrowserProxy
	if strategy == "idle_1to1" {
		idleProxies = collectIdlePoolProxies(proxies, a.browserMgr.Profiles, input.ProxyGroupName, true)
		if len(idleProxies) < input.Count {
			return nil, fmt.Errorf("空闲代理节点不足：需要 %d 个，当前仅剩 %d 个空闲节点（已原子拒绝整批创建，不会降级为直连）", input.Count, len(idleProxies))
		}
	}

	baseFPArgs := browser.SanitizeManagedLaunchArgs(input.BaseFingerprintArgs)
	if len(baseFPArgs) == 0 {
		baseFPArgs = browser.SanitizeManagedLaunchArgs(defaultFingerprintArgs)
	}
	launchArgs := browser.SanitizeManagedLaunchArgs(input.LaunchArgs)
	groupID := strings.TrimSpace(input.GroupId)
	proxyGroupName := browser.NormalizeProxyGroupName(input.ProxyGroupName)
	tags := make([]string, 0, len(input.Tags))
	for _, rawTag := range input.Tags {
		if t := strings.TrimSpace(rawTag); t != "" {
			tags = append(tags, t)
		}
	}

	now := time.Now().Format(time.RFC3339)
	createdPtrs := make([]*BrowserProfile, 0, input.Count)
	for i := 0; i < input.Count; i++ {
		profileID := uuid.NewString()
		fpArgs := append([]string{}, baseFPArgs...)
		if input.RandomizeFingerprint {
			fpArgs = stripFingerprintSeedArgs(fpArgs)
		}
		fpArgs = browser.EnsureExplicitFingerprintSeed(fpArgs, profileID)

		p := &BrowserProfile{
			ProfileId:       profileID,
			ProfileName:     candidateNames[i],
			UserDataDir:     profileID,
			CoreId:          resolvedCoreID,
			FingerprintArgs: fpArgs,
			LaunchArgs:      append([]string{}, launchArgs...),
			Tags:            append([]string{}, tags...),
			Keywords:        []string{},
			GroupId:         groupID,
			CreatedAt:       now,
			UpdatedAt:       now,
		}
		switch strategy {
		case "direct":
			p.ProxyMode = browser.ProxyModeFixed
			p.ProxyId = "__direct__"
			p.ProxyConfig = "direct://"
			p.ProxyBindName = "直连（不走代理）"
		case "dynamic":
			p.ProxyMode = browser.ProxyModeDynamic
			p.ProxyGroupName = proxyGroupName
		case "idle_1to1":
			p.ProxyMode = browser.ProxyModeFixed
			_ = browser.BindProfileToProxy(p, idleProxies[i], true)
		}
		createdPtrs = append(createdPtrs, p)
	}

	if a.browserMgr.ProfileDAO != nil {
		if err := a.browserMgr.ProfileDAO.UpsertMany(createdPtrs); err != nil {
			return nil, err
		}
		for _, p := range createdPtrs {
			a.browserMgr.Profiles[p.ProfileId] = p
		}
	} else {
		for _, p := range createdPtrs {
			a.browserMgr.Profiles[p.ProfileId] = p
		}
		if err := a.browserMgr.SaveProfiles(); err != nil {
			for _, p := range createdPtrs {
				delete(a.browserMgr.Profiles, p.ProfileId)
			}
			return nil, err
		}
	}

	created := make([]BrowserProfile, len(createdPtrs))
	for i, p := range createdPtrs {
		created[i] = *p
	}
	return created, nil
}

func dedupeProfileBatchIDs(profileIds []string) []string {
	if len(profileIds) == 0 {
		return nil
	}
	out := make([]string, 0, len(profileIds))
	seen := make(map[string]struct{}, len(profileIds))
	for _, raw := range profileIds {
		id := strings.TrimSpace(raw)
		if id == "" {
			continue
		}
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out
}

func collectIdlePoolProxies(
	proxies []BrowserProxy,
	profiles map[string]*BrowserProfile,
	groupName string,
	preferLowLatency bool,
) []BrowserProxy {
	occupiedIDs := make(map[string]struct{})
	occupiedCfgs := make(map[string]struct{})
	for _, profile := range profiles {
		if profile == nil || browser.NormalizeProxyMode(profile.ProxyMode) == browser.ProxyModeDynamic {
			continue
		}
		if id := strings.ToLower(strings.TrimSpace(profile.ProxyId)); id != "" && id != "__direct__" {
			occupiedIDs[id] = struct{}{}
		}
		if cfg := strings.ToLower(strings.TrimSpace(profile.ProxyConfig)); cfg != "" && cfg != "direct://" {
			occupiedCfgs[cfg] = struct{}{}
		}
	}

	targetGroup := strings.TrimSpace(groupName)
	idle := make([]BrowserProxy, 0, len(proxies))
	for _, item := range proxies {
		idKey := strings.ToLower(strings.TrimSpace(item.ProxyId))
		cfgKey := strings.ToLower(strings.TrimSpace(item.ProxyConfig))
		if idKey == "" || idKey == "__direct__" || cfgKey == "direct://" {
			continue
		}
		if targetGroup != "" && !strings.EqualFold(strings.TrimSpace(item.GroupName), targetGroup) {
			continue
		}
		if _, used := occupiedIDs[idKey]; used {
			continue
		}
		if cfgKey != "" {
			if _, used := occupiedCfgs[cfgKey]; used {
				continue
			}
		}
		idle = append(idle, item)
	}

	if preferLowLatency {
		sort.SliceStable(idle, func(i, j int) bool {
			rank := func(p BrowserProxy) (int, int64) {
				if p.LastTestOk && p.LastLatencyMs >= 0 {
					return 0, p.LastLatencyMs
				}
				if strings.TrimSpace(p.LastTestedAt) == "" {
					return 1, 0
				}
				return 2, 0
			}
			ri, li := rank(idle[i])
			rj, lj := rank(idle[j])
			if ri != rj {
				return ri < rj
			}
			if li != lj {
				return li < lj
			}
			if idle[i].SortOrder != idle[j].SortOrder {
				return idle[i].SortOrder < idle[j].SortOrder
			}
			return strings.ToLower(idle[i].ProxyName) < strings.ToLower(idle[j].ProxyName)
		})
	}
	return idle
}

func stripFingerprintSeedArgs(args []string) []string {
	out := make([]string, 0, len(args))
	for _, arg := range args {
		trimmed := strings.TrimSpace(arg)
		if trimmed == "" {
			continue
		}
		if strings.HasPrefix(strings.ToLower(trimmed), "--fingerprint=") {
			continue
		}
		out = append(out, trimmed)
	}
	return out
}

// BrowserProfileCopy 复制实例配置（除指纹参数外全部复制）
func (a *App) BrowserProfileCopy(profileId string, newName string) (*BrowserProfile, error) {
	return a.browserMgr.Copy(profileId, newName)
}

// BrowserProfileCopyWithMode 按模式复制实例配置。
func (a *App) BrowserProfileCopyWithMode(profileId string, newName string, mode string) (*BrowserProfile, error) {
	return a.browserMgr.CopyWithMode(profileId, newName, mode)
}

// BrowserProfileCopyWithOptions 按结构化选项复制实例配置。
func (a *App) BrowserProfileCopyWithOptions(profileId string, newName string, options BrowserProfileCopyOptions) (*BrowserProfile, error) {
	return a.browserMgr.CopyWithOptions(profileId, newName, options)
}

// migrateToSQLite 一次性迁移：若 SQLite 表为空则从旧文件导入数据，或初始化默认数据
// 迁移顺序：cores → proxies → profiles → bookmarks
func (a *App) migrateToSQLite() error {
	if a == nil || a.config == nil || a.browserMgr == nil {
		return fmt.Errorf(`SQLite 数据迁移上下文不可用`)
	}
	log := logger.New("Migration")

	cores, err := a.browserMgr.CoreDAO.List()
	if err != nil {
		return fmt.Errorf(`读取内核数据失败: %w`, err)
	}
	if len(cores) == 0 {
		if len(a.config.Browser.Cores) > 0 {
			for _, c := range a.config.Browser.Cores {
				if err := a.browserMgr.CoreDAO.Upsert(c); err != nil {
					return fmt.Errorf(`迁移内核 %q 失败: %w`, c.CoreId, err)
				}
			}
			log.Info("内核数据已迁移", logger.F("count", len(a.config.Browser.Cores)))
		} else {
			log.Info("内核表为空，将通过自动检测初始化")
		}
	}

	proxies, err := a.browserMgr.ProxyDAO.List()
	if err != nil {
		return fmt.Errorf(`读取代理数据失败: %w`, err)
	}
	if len(proxies) == 0 {
		var srcProxies []browser.Proxy
		if loaded, err := config.LoadProxies(a.resolveAppPath("proxies.yaml")); err == nil && len(loaded) > 0 {
			srcProxies = loaded
		} else if len(a.config.Browser.Proxies) > 0 {
			srcProxies = a.config.Browser.Proxies
		} else {
			srcProxies = []browser.Proxy{
				{ProxyId: "__direct__", ProxyName: "直连（不走代理）", ProxyConfig: "direct://"},
			}
			log.Info("代理表为空，初始化默认代理")
		}
		if err := a.browserMgr.ProxyDAO.ReplaceAll(srcProxies); err != nil {
			return fmt.Errorf(`初始化代理数据失败: %w`, err)
		}
		if len(srcProxies) > 0 {
			log.Info("代理数据已初始化", logger.F("count", len(srcProxies)))
		}
	}

	profiles, err := a.browserMgr.ProfileDAO.List()
	if err != nil {
		return fmt.Errorf(`读取实例数据失败: %w`, err)
	}
	if len(profiles) == 0 {
		if len(a.config.Browser.Profiles) > 0 {
			for _, pc := range a.config.Browser.Profiles {
				coreId := strings.TrimSpace(pc.CoreId)
				if strings.EqualFold(coreId, "default") {
					coreId = ""
				}
				p := &browser.Profile{
					ProfileId:          pc.ProfileId,
					ProfileName:        pc.ProfileName,
					UserDataDir:        pc.UserDataDir,
					CoreId:             coreId,
					FingerprintArgs:    pc.FingerprintArgs,
					ProxyMode:          pc.ProxyMode,
					ProxyId:            pc.ProxyId,
					ProxyConfig:        pc.ProxyConfig,
					ProxyGroupName:     pc.ProxyGroupName,
					ProxyBindSourceID:  pc.ProxyBindSourceID,
					ProxyBindSourceURL: pc.ProxyBindSourceURL,
					ProxyBindName:      pc.ProxyBindName,
					ProxyBindUpdatedAt: pc.ProxyBindUpdatedAt,
					LaunchArgs:         pc.LaunchArgs,
					Tags:               pc.Tags,
					Keywords:           pc.Keywords,
					CreatedAt:          pc.CreatedAt,
					UpdatedAt:          pc.UpdatedAt,
				}
				if err := a.browserMgr.ProfileDAO.Upsert(p); err != nil {
					return fmt.Errorf(`迁移实例 %q 失败: %w`, pc.ProfileId, err)
				}
			}
			log.Info("实例数据已迁移", logger.F("count", len(a.config.Browser.Profiles)))
		} else {
			log.Info("实例表为空，自动创建默认实例")
			defaultProfile := &browser.Profile{
				ProfileId:       generateUUID(),
				ProfileName:     "默认实例",
				UserDataDir:     "default",
				CoreId:          "",
				FingerprintArgs: a.config.Browser.DefaultFingerprintArgs,
				LaunchArgs:      a.config.Browser.DefaultLaunchArgs,
				Tags:            []string{"默认"},
				ProxyId:         "__direct__",
				ProxyConfig:     "direct://",
				CreatedAt:       time.Now().Format(time.RFC3339),
				UpdatedAt:       time.Now().Format(time.RFC3339),
			}
			if err := a.browserMgr.ProfileDAO.Upsert(defaultProfile); err != nil {
				return fmt.Errorf(`创建默认实例失败: %w`, err)
			}
		}
	}

	bookmarks, err := a.browserMgr.BookmarkDAO.List()
	if err != nil {
		return fmt.Errorf(`读取书签数据失败: %w`, err)
	}
	if len(bookmarks) == 0 {
		src := a.config.Browser.DefaultBookmarks
		if len(src) == 0 {
			src = append([]config.BrowserBookmark{}, defaultBookmarkList...)
		}
		src = normalizeBookmarkList(src)
		deletedURLs := mergeBookmarkDeletionURLs(a.config.Browser.DeletedBookmarkURLs)
		if deletionDAO, ok := a.browserMgr.BookmarkDAO.(browser.BookmarkDeletionDAO); ok {
			databaseDeletedURLs, err := deletionDAO.DeletedURLs()
			if err != nil {
				return fmt.Errorf(`读取书签删除标记失败: %w`, err)
			}
			deletedURLs = mergeBookmarkDeletionURLs(deletedURLs, databaseDeletedURLs)
		}
		src = filterBookmarksByDeletedURLs(src, deletedURLs)
		if len(deletedURLs) > 0 {
			deletionWriter, ok := a.browserMgr.BookmarkDAO.(browser.BookmarkDeletionWriter)
			if !ok {
				return fmt.Errorf(`书签数据库不支持写入删除标记`)
			}
			if err := deletionWriter.SyncDeletedURLs(deletedURLs); err != nil {
				return fmt.Errorf(`写入书签删除标记失败: %w`, err)
			}
		}
		src = normalizeBookmarkList(src)
		if err := a.browserMgr.BookmarkDAO.ReplaceAll(src); err != nil {
			return fmt.Errorf(`迁移书签失败: %w`, err)
		}
		log.Info("书签数据已迁移", logger.F("count", len(src)))
	}
	return nil
}
