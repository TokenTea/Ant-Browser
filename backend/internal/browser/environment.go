package browser

import (
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/logger"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// GetProxyConfigById 根据代理 ID 获取代理配置
func (m *Manager) GetProxyConfigById(proxyId string) (string, bool) {
	if proxy, ok := m.GetProxyByID(proxyId); ok {
		return strings.TrimSpace(proxy.ProxyConfig), true
	}
	return "", false
}

// ResolveUserDataDir 解析用户数据目录
func (m *Manager) ResolveUserDataDir(profile *Profile) string {
	userDataDir := strings.TrimSpace(profile.UserDataDir)
	if userDataDir == "" {
		userDataDir = profile.ProfileId
	}
	if filepath.IsAbs(userDataDir) {
		return userDataDir
	}
	root := ""
	if m != nil && m.Config != nil {
		unlock := config.LockConfigWrite()
		root = strings.TrimSpace(m.Config.Browser.UserDataRoot)
		unlock()
	}
	if root == "" {
		root = "data"
	}
	root = m.ResolveRelativePath(root)
	return filepath.Join(root, userDataDir)
}

// MigrateConfig 迁移旧配置到新格式
func (m *Manager) MigrateConfig() bool {
	if m == nil || m.Config == nil {
		return false
	}
	log := logger.New("Browser")

	mu := m.coreMu()
	mu.Lock()
	defer mu.Unlock()
	unlock := config.LockConfigWrite()
	defer unlock()

	// 如果存在 environments 但没有 cores，执行迁移
	if len(m.Config.Browser.Environments) > 0 && len(m.Config.Browser.Cores) == 0 {
		log.Info("检测到旧配置格式，开始迁移")

		for _, env := range m.Config.Browser.Environments {
			m.Config.Browser.Cores = append(m.Config.Browser.Cores, Core{
				CoreId:    env.CoreId,
				CoreName:  env.CoreName,
				CorePath:  env.CorePath,
				IsDefault: env.IsDefault,
			})
		}

		// 清空旧字段
		m.Config.Browser.Environments = nil
		m.Config.Browser.ChromeBinaryPath = ""
		m.Config.Browser.CoreRoot = ""
		m.Config.Browser.DefaultCoreId = ""

		if err := m.Config.SaveLocked(m.ResolveRelativePath("config.yaml")); err != nil {
			log.Error("配置迁移保存失败", logger.F("error", err.Error()))
			return false
		}

		log.Info("配置迁移完成", logger.F("cores_count", len(m.Config.Browser.Cores)))
		return true
	}

	return false
}

// BuildLaunchArgs 将需要打开的起始 URL 追加到浏览器启动参数末尾。
func BuildLaunchArgs(args []string, startURLs []string) []string {
	if len(startURLs) == 0 {
		return args
	}
	return append(args, startURLs...)
}

var sessionRestoreLegacyFiles = []string{
	"Current Session",
	"Current Tabs",
	"Last Session",
	"Last Tabs",
}

// ClearSessionRestoreData 删除 Chromium 用于恢复上次标签页的会话文件，
// 保留 cookies、Local Storage 等其他用户数据不变。
func ClearSessionRestoreData(userDataDir string) error {
	rootDir := strings.TrimSpace(userDataDir)
	if rootDir == "" {
		return fmt.Errorf("user data dir is empty")
	}

	profileDir := filepath.Join(rootDir, "Default")
	if _, err := os.Stat(profileDir); os.IsNotExist(err) {
		return nil
	} else if err != nil {
		return fmt.Errorf("stat profile dir: %w", err)
	}

	sessionsDir := filepath.Join(profileDir, "Sessions")
	var errs []error

	if _, statErr := os.Stat(sessionsDir); statErr == nil {
		if err := os.RemoveAll(sessionsDir); err != nil && !os.IsNotExist(err) {
			errs = append(errs, fmt.Errorf("remove sessions dir: %w", err))
		} else if err == nil {
			if mkErr := os.MkdirAll(sessionsDir, 0o755); mkErr != nil {
				errs = append(errs, fmt.Errorf("recreate sessions dir: %w", mkErr))
			}
		}
	} else if statErr != nil && !os.IsNotExist(statErr) {
		errs = append(errs, fmt.Errorf("stat sessions dir: %w", statErr))
	}

	for _, name := range sessionRestoreLegacyFiles {
		if err := os.Remove(filepath.Join(profileDir, name)); err != nil && !os.IsNotExist(err) {
			errs = append(errs, fmt.Errorf("remove %s: %w", name, err))
		}
	}

	return errors.Join(errs...)
}
