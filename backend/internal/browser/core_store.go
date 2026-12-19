package browser

import (
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/logger"
	"fmt"
	"strings"
	"sync"

	"github.com/google/uuid"
)

// coreMutexMap 按 *Manager 实例隔离内核列表读写锁。
// 锁序约定：m.Mutex（外层） -> coreMu（内层） -> configWriteMu（最内层）；
// 严禁在持有 coreMu 时反向获取 m.Mutex，避免与 Manager.Create（持 m.Mutex 调 GetDefaultCore/ListCores）死锁。
var coreMutexMap sync.Map

func (m *Manager) coreMu() *sync.Mutex {
	if v, ok := coreMutexMap.Load(m); ok {
		return v.(*sync.Mutex)
	}
	mu := &sync.Mutex{}
	actual, _ := coreMutexMap.LoadOrStore(m, mu)
	return actual.(*sync.Mutex)
}

func cloneCores(cores []Core) []Core {
	if cores == nil {
		return nil
	}
	cloned := make([]Core, len(cores))
	copy(cloned, cores)
	return cloned
}

// ListCores 获取所有内核配置
func (m *Manager) ListCores() []Core {
	if m == nil {
		return nil
	}
	mu := m.coreMu()
	mu.Lock()
	defer mu.Unlock()
	return m.listCoresLocked()
}

func (m *Manager) listCoresLocked() []Core {
	if m == nil || m.Config == nil {
		return nil
	}
	if m.CoreDAO != nil {
		cores, err := m.CoreDAO.List()
		if err == nil {
			// 同步到内存 config，供其他逻辑使用
			unlock := config.LockConfigWrite()
			m.Config.Browser.Cores = cloneCores(cores)
			unlock()
			return cloneCores(cores)
		}
	}
	unlock := config.LockConfigWrite()
	cloned := cloneCores(m.Config.Browser.Cores)
	unlock()
	return cloned
}

func (m *Manager) getCoreLocked(coreId string) (Core, bool) {
	coreId = normalizeProfileCoreID(coreId)
	if coreId == "" {
		return Core{}, false
	}
	for _, core := range m.listCoresLocked() {
		if strings.EqualFold(core.CoreId, coreId) {
			return core, true
		}
	}
	return Core{}, false
}

func (m *Manager) getDefaultCoreLocked() (Core, bool) {
	cores := m.listCoresLocked()
	for _, core := range cores {
		if core.IsDefault {
			return core, true
		}
	}
	if len(cores) > 0 {
		return cores[0], true
	}
	return Core{}, false
}

// SaveCore 保存内核配置（新增或更新）
func (m *Manager) SaveCore(input CoreInput) error {
	if m == nil || m.Config == nil {
		return fmt.Errorf("浏览器管理器未初始化")
	}
	log := logger.New("Browser")
	coreId := strings.TrimSpace(input.CoreId)
	coreName := strings.TrimSpace(input.CoreName)
	corePath := strings.TrimSpace(input.CorePath)
	engineType := NormalizeCoreEngineType(input.EngineType)

	if coreName == "" {
		return fmt.Errorf("内核名称不能为空")
	}
	if corePath == "" {
		return fmt.Errorf("内核路径不能为空")
	}

	mu := m.coreMu()
	mu.Lock()
	defer mu.Unlock()

	if m.CoreDAO != nil {
		if coreId == "" {
			coreId = uuid.NewString()
		}
		if input.IsDefault {
			if err := m.CoreDAO.SetDefault(""); err != nil {
				// SetDefault 空串只清除，忽略错误
				_ = err
			}
		}
		core := Core{CoreId: coreId, CoreName: coreName, CorePath: corePath, EngineType: engineType, IsDefault: input.IsDefault}
		if err := m.CoreDAO.Upsert(core); err != nil {
			return err
		}
		// 同步内存
		m.syncCoresFromDAOLocked()
		log.Info("内核配置保存", logger.F("core_id", coreId), logger.F("core_name", coreName), logger.F("engine_type", engineType))
		return nil
	}

	// 降级：写 config.yaml（锁序：coreMu -> configWriteMu）
	unlock := config.LockConfigWrite()
	prevCores := cloneCores(m.Config.Browser.Cores)
	existingIndex := -1
	for i, core := range m.Config.Browser.Cores {
		if coreId != "" && strings.EqualFold(core.CoreId, coreId) {
			existingIndex = i
			break
		}
	}
	if existingIndex >= 0 {
		m.Config.Browser.Cores[existingIndex].CoreName = coreName
		m.Config.Browser.Cores[existingIndex].CorePath = corePath
		m.Config.Browser.Cores[existingIndex].EngineType = engineType
		if input.IsDefault {
			m.clearDefaultCoreLocked()
			m.Config.Browser.Cores[existingIndex].IsDefault = true
		}
	} else {
		if coreId == "" {
			coreId = uuid.NewString()
		}
		newCore := Core{
			CoreId:     coreId,
			CoreName:   coreName,
			CorePath:   corePath,
			EngineType: engineType,
			IsDefault:  input.IsDefault || len(m.Config.Browser.Cores) == 0,
		}
		if newCore.IsDefault {
			m.clearDefaultCoreLocked()
		}
		m.Config.Browser.Cores = append(m.Config.Browser.Cores, newCore)
	}
	log.Info("内核配置保存（文件）", logger.F("core_id", coreId))
	err := m.Config.SaveLocked(m.ResolveRelativePath("config.yaml"))
	if err != nil {
		m.Config.Browser.Cores = prevCores
	}
	unlock()
	return err
}

// DeleteCore 删除内核配置
func (m *Manager) DeleteCore(coreId string) error {
	if m == nil || m.Config == nil {
		return fmt.Errorf("浏览器管理器未初始化")
	}
	log := logger.New("Browser")
	coreId = strings.TrimSpace(coreId)
	if coreId == "" {
		return fmt.Errorf("内核ID不能为空")
	}

	// 严格保持锁序：先获取 m.Mutex（供读取 m.Profiles 引用），再获取 coreMu。
	m.Mutex.Lock()
	defer m.Mutex.Unlock()
	mu := m.coreMu()
	mu.Lock()
	defer mu.Unlock()

	if _, found := m.getCoreLocked(coreId); !found {
		return fmt.Errorf("内核不存在: %s", coreId)
	}
	instanceCount, err := m.countPersistedInstanceReferencesLocked(coreId)
	if err != nil {
		return err
	}
	if instanceCount > 0 {
		return fmt.Errorf("内核正在被 %d 个实例使用，不能删除", instanceCount)
	}

	if m.CoreDAO != nil {
		if err := m.CoreDAO.Delete(coreId); err != nil {
			return err
		}
		m.syncCoresFromDAOLocked()
		log.Info("内核配置删除", logger.F("core_id", coreId))
		return nil
	}

	// 降级（锁序：m.Mutex -> coreMu -> configWriteMu）
	unlock := config.LockConfigWrite()
	prevCores := cloneCores(m.Config.Browser.Cores)
	index := -1
	for i, core := range m.Config.Browser.Cores {
		if strings.EqualFold(core.CoreId, coreId) {
			index = i
			break
		}
	}
	if index < 0 {
		unlock()
		return fmt.Errorf("内核不存在: %s", coreId)
	}
	wasDefault := m.Config.Browser.Cores[index].IsDefault
	m.Config.Browser.Cores = append(m.Config.Browser.Cores[:index], m.Config.Browser.Cores[index+1:]...)
	if wasDefault && len(m.Config.Browser.Cores) > 0 {
		m.Config.Browser.Cores[0].IsDefault = true
	}
	log.Info("内核配置删除（文件）", logger.F("core_id", coreId))
	err = m.Config.SaveLocked(m.ResolveRelativePath("config.yaml"))
	if err != nil {
		m.Config.Browser.Cores = prevCores
	}
	unlock()
	return err
}

func (m *Manager) snapshotProfileCoreIDsLocked() []string {
	if len(m.Profiles) > 0 {
		ids := make([]string, 0, len(m.Profiles))
		for _, profile := range m.Profiles {
			if profile == nil {
				continue
			}
			ids = append(ids, normalizeProfileCoreID(profile.CoreId))
		}
		return ids
	}

	if m.Config == nil {
		return nil
	}
	ids := make([]string, 0, len(m.Config.Browser.Profiles))
	for _, profile := range m.Config.Browser.Profiles {
		ids = append(ids, normalizeProfileCoreID(profile.CoreId))
	}
	return ids
}

// countPersistedInstanceReferencesLocked 查询实例数据源，避免内存实例尚未加载时遗漏内核引用（调用方需持有 m.Mutex）。
func (m *Manager) countPersistedInstanceReferencesLocked(coreId string) (int, error) {
	defaultCore, hasDefaultCore := m.getDefaultCoreLocked()
	defaultMatches := hasDefaultCore && strings.EqualFold(defaultCore.CoreId, coreId)

	if m.ProfileDAO == nil {
		count := 0
		for _, profileCoreId := range m.snapshotProfileCoreIDsLocked() {
			if profileCoreId == "" {
				if defaultMatches {
					count++
				}
				continue
			}
			if strings.EqualFold(profileCoreId, coreId) {
				count++
			}
		}
		return count, nil
	}

	profiles, err := m.ProfileDAO.List()
	if err != nil {
		return 0, fmt.Errorf("查询实例内核引用失败，不能删除: %w", err)
	}

	count := 0
	for _, profile := range profiles {
		if profile == nil {
			continue
		}
		profileCoreId := normalizeProfileCoreID(profile.CoreId)
		if profileCoreId == "" {
			if defaultMatches {
				count++
			}
			continue
		}
		if strings.EqualFold(profileCoreId, coreId) {
			count++
		}
	}
	return count, nil
}

// SetDefaultCore 设置默认内核
func (m *Manager) SetDefaultCore(coreId string) error {
	if m == nil || m.Config == nil {
		return fmt.Errorf("浏览器管理器未初始化")
	}
	log := logger.New("Browser")
	coreId = strings.TrimSpace(coreId)
	if coreId == "" {
		return fmt.Errorf("内核ID不能为空")
	}

	mu := m.coreMu()
	mu.Lock()
	defer mu.Unlock()

	if m.CoreDAO != nil {
		if err := m.CoreDAO.SetDefault(coreId); err != nil {
			return err
		}
		m.syncCoresFromDAOLocked()
		log.Info("设置默认内核", logger.F("core_id", coreId))
		return nil
	}

	// 降级（锁序：coreMu -> configWriteMu）
	unlock := config.LockConfigWrite()
	prevCores := cloneCores(m.Config.Browser.Cores)
	found := false
	for i := range m.Config.Browser.Cores {
		if strings.EqualFold(m.Config.Browser.Cores[i].CoreId, coreId) {
			m.Config.Browser.Cores[i].IsDefault = true
			found = true
		} else {
			m.Config.Browser.Cores[i].IsDefault = false
		}
	}
	if !found {
		unlock()
		return fmt.Errorf("内核不存在: %s", coreId)
	}
	log.Info("设置默认内核（文件）", logger.F("core_id", coreId))
	err := m.Config.SaveLocked(m.ResolveRelativePath("config.yaml"))
	if err != nil {
		m.Config.Browser.Cores = prevCores
	}
	unlock()
	return err
}

// syncCoresFromDAO 从 DAO 同步内核列表到内存 config
func (m *Manager) syncCoresFromDAO() {
	if m == nil {
		return
	}
	mu := m.coreMu()
	mu.Lock()
	defer mu.Unlock()
	m.syncCoresFromDAOLocked()
}

func (m *Manager) syncCoresFromDAOLocked() {
	if m == nil || m.Config == nil || m.CoreDAO == nil {
		return
	}
	if cores, err := m.CoreDAO.List(); err == nil {
		unlock := config.LockConfigWrite()
		m.Config.Browser.Cores = cloneCores(cores)
		unlock()
	}
}

// clearDefaultCore 清除所有默认标记
func (m *Manager) clearDefaultCore() {
	if m == nil {
		return
	}
	mu := m.coreMu()
	mu.Lock()
	defer mu.Unlock()
	unlock := config.LockConfigWrite()
	defer unlock()
	m.clearDefaultCoreLocked()
}

func (m *Manager) clearDefaultCoreLocked() {
	if m == nil || m.Config == nil {
		return
	}
	for i := range m.Config.Browser.Cores {
		m.Config.Browser.Cores[i].IsDefault = false
	}
}
