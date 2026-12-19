package browser

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"

	"ant-chrome/backend/internal/logger"
)

var retiredBuiltinExtensionIDs = []string{
	"ababababcdcdcdefefefefghghghgh",
}

// isBuiltinExtensionSource 判断插件记录是否来自内置登记。
func isBuiltinExtensionSource(sourceURL string) bool {
	return strings.HasPrefix(strings.TrimSpace(sourceURL), "builtin://")
}

// IsRetiredBuiltinExtensionID 判断插件 ID 是否属于已下线的历史内嵌扩展。
func IsRetiredBuiltinExtensionID(id string) bool {
	normalized := strings.ToLower(strings.TrimSpace(id))
	if normalized == "" {
		return false
	}
	for _, idItem := range retiredBuiltinExtensionIDs {
		if strings.EqualFold(idItem, normalized) {
			return true
		}
	}
	return false
}

// SyncBuiltinExtensions 清理已下线的历史内置插件（iso-pro）；不再内嵌或自动登记内置扩展。
func (m *Manager) SyncBuiltinExtensions() error {
	if m == nil || m.ExtensionDAO == nil {
		return nil
	}
	log := logger.New("Extension")

	for _, id := range retiredBuiltinExtensionIDs {
		existing, err := m.ExtensionDAO.Get(id)
		if err == sql.ErrNoRows {
			_ = m.ExtensionDAO.ClearBuiltinSuperseded(id)
			continue
		}
		if err != nil {
			log.Warn("读取已下线内置插件记录失败", logger.F("extension_id", id), logger.F("error", err))
			continue
		}
		if !isBuiltinExtensionSource(existing.SourceURL) {
			continue
		}
		if busyErr := m.EnsureExtensionUnusedByRunningProfiles(id); busyErr != nil {
			log.Warn("运行中的实例仍在使用已下线内置插件，跳过本次清理",
				logger.F("extension_id", id),
				logger.F("error", busyErr.Error()))
			continue
		}
		if delErr := m.ExtensionDAO.Delete(id); delErr != nil {
			log.Warn("清理已下线内置插件记录失败", logger.F("extension_id", id), logger.F("error", delErr))
			continue
		}
		_ = m.ExtensionDAO.ClearBuiltinSuperseded(id)
		targetDir := filepath.Clean(m.ResolveRelativePath(ManagedExtensionRelativeInstallDir(id)))
		if rmErr := os.RemoveAll(targetDir); rmErr != nil {
			log.Warn("清理已下线内置插件目录失败", logger.F("extension_id", id), logger.F("dir", targetDir), logger.F("error", rmErr))
		}
		log.Info("已清理下线的内置插件", logger.F("extension_id", id))
	}
	return nil
}
