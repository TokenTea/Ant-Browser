package browser

import (
	"bytes"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

var utf8BOM = []byte{0xEF, 0xBB, 0xBF}

func stripUTF8BOM(data []byte) []byte {
	return bytes.TrimPrefix(data, utf8BOM)
}

func extractManifestKey(manifestData []byte) string {
	var raw struct {
		Key string `json:"key"`
	}
	if err := json.Unmarshal(stripUTF8BOM(manifestData), &raw); err != nil {
		return ""
	}
	return strings.TrimSpace(raw.Key)
}

func readExtensionManifestKeyFromDir(installDir string) string {
	if strings.TrimSpace(installDir) == "" {
		return ""
	}
	data, err := os.ReadFile(filepath.Join(installDir, "manifest.json"))
	if err != nil {
		return ""
	}
	return extractManifestKey(data)
}

func extensionIDFromBase64Key(encodedKey string) string {
	cleaned := strings.TrimSpace(encodedKey)
	if cleaned == "" {
		return ""
	}
	der, err := base64.StdEncoding.DecodeString(cleaned)
	if err != nil {
		stripped := strings.NewReplacer("\r", "", "\n", "", " ", "", "\t", "").Replace(cleaned)
		der, err = base64.RawStdEncoding.DecodeString(strings.TrimRight(stripped, "="))
		if err != nil {
			return ""
		}
	}
	if len(der) == 0 {
		return ""
	}
	return extensionIDFromPublicKey(der)
}

func generateExtensionKeyAndID() (string, string, error) {
	privateKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return "", "", fmt.Errorf("生成插件 RSA 密钥失败: %w", err)
	}
	der, err := x509.MarshalPKIXPublicKey(&privateKey.PublicKey)
	if err != nil {
		return "", "", fmt.Errorf("序列化插件公钥失败: %w", err)
	}
	id := extensionIDFromPublicKey(der)
	if id == "" {
		return "", "", fmt.Errorf("推导插件 ID 失败")
	}
	return id, base64.StdEncoding.EncodeToString(der), nil
}

func injectManifestKeyBytes(manifestData []byte, manifestKey string) []byte {
	trimmedKey := strings.TrimSpace(manifestKey)
	if trimmedKey == "" {
		return manifestData
	}
	cleanData := stripUTF8BOM(manifestData)
	var doc map[string]json.RawMessage
	if err := json.Unmarshal(cleanData, &doc); err != nil || doc == nil {
		return manifestData
	}
	if extractManifestKey(cleanData) != "" {
		return manifestData
	}
	keyJSON, err := json.Marshal(trimmedKey)
	if err != nil {
		return manifestData
	}
	doc["key"] = keyJSON
	updated, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return manifestData
	}
	return append(updated, '\n')
}

func ensureExtensionManifestKeyInDir(installDir string, manifestKey string) error {
	trimmedKey := strings.TrimSpace(manifestKey)
	if trimmedKey == "" {
		return nil
	}
	manifestPath := filepath.Join(installDir, "manifest.json")
	rawData, err := os.ReadFile(manifestPath)
	if err != nil {
		return fmt.Errorf("读取解包后的 manifest.json 失败: %w", err)
	}
	cleanData := stripUTF8BOM(rawData)
	if extractManifestKey(cleanData) != "" {
		return nil
	}
	var doc map[string]json.RawMessage
	if err := json.Unmarshal(cleanData, &doc); err != nil || doc == nil {
		return fmt.Errorf("解析解包后的 manifest.json 失败: %w", err)
	}
	keyJSON, err := json.Marshal(trimmedKey)
	if err != nil {
		return fmt.Errorf("编码插件 key 失败: %w", err)
	}
	doc["key"] = keyJSON
	updated, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return fmt.Errorf("序列化带 key 的 manifest.json 失败: %w", err)
	}
	updated = append(updated, '\n')

	tmpPath := manifestPath + ".tmp"
	if err := os.WriteFile(tmpPath, updated, 0o644); err != nil {
		return fmt.Errorf("写入临时 manifest.json 失败: %w", err)
	}
	if err := os.Rename(tmpPath, manifestPath); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("替换 manifest.json 失败: %w", err)
	}
	return nil
}

func replaceExtensionDirFromZipWithKey(zipData []byte, installDir string, manifestKey string) error {
	if strings.TrimSpace(manifestKey) == "" {
		return replaceExtensionDirFromZip(zipData, installDir)
	}
	if err := os.MkdirAll(filepath.Dir(installDir), 0o755); err != nil {
		return fmt.Errorf("创建插件父目录失败: %w", err)
	}
	stagingDir, err := os.MkdirTemp(filepath.Dir(installDir), ".ext-key-stage-*")
	if err != nil {
		return fmt.Errorf("创建插件暂存目录失败: %w", err)
	}
	defer func() {
		_ = os.RemoveAll(stagingDir)
	}()
	if err := replaceExtensionDirFromZip(zipData, stagingDir); err != nil {
		return err
	}
	if err := ensureExtensionManifestKeyInDir(stagingDir, manifestKey); err != nil {
		return err
	}
	if err := os.RemoveAll(installDir); err != nil {
		return fmt.Errorf("清理旧插件目录失败: %w", err)
	}
	if err := os.Rename(stagingDir, installDir); err != nil {
		return fmt.Errorf("写入带 key 的插件目录失败: %w", err)
	}
	return nil
}

func copyExtensionDirectoryWithKey(srcDir string, installDir string, manifestKey string) error {
	if strings.TrimSpace(manifestKey) == "" {
		return copyExtensionDirectory(srcDir, installDir)
	}
	if err := os.MkdirAll(filepath.Dir(installDir), 0o755); err != nil {
		return fmt.Errorf("创建插件父目录失败: %w", err)
	}
	stagingDir, err := os.MkdirTemp(filepath.Dir(installDir), ".ext-key-stage-*")
	if err != nil {
		return fmt.Errorf("创建插件暂存目录失败: %w", err)
	}
	defer func() {
		_ = os.RemoveAll(stagingDir)
	}()
	if err := copyExtensionDirectory(srcDir, stagingDir); err != nil {
		return err
	}
	if err := ensureExtensionManifestKeyInDir(stagingDir, manifestKey); err != nil {
		return err
	}
	if err := os.RemoveAll(installDir); err != nil {
		return fmt.Errorf("清理旧插件目录失败: %w", err)
	}
	if err := os.Rename(stagingDir, installDir); err != nil {
		return fmt.Errorf("写入带 key 的插件目录失败: %w", err)
	}
	return nil
}

func (m *Manager) existingExtensionManifestKey(extensionID string) string {
	if m == nil {
		return ""
	}
	candidateDirs := make([]string, 0, 2)
	var dbManifestJSON string
	if m.ExtensionDAO != nil {
		if ext, err := m.ExtensionDAO.Get(extensionID); err == nil {
			dbManifestJSON = ext.ManifestJSON
			installDir := strings.TrimSpace(ext.InstallDir)
			if installDir != "" {
				if !filepath.IsAbs(installDir) {
					installDir = m.ResolveRelativePath(installDir)
				}
				candidateDirs = append(candidateDirs, filepath.Clean(installDir))
			}
		}
	}
	defaultDir := filepath.Clean(m.ResolveRelativePath(filepath.Join("data", extensionsRootDir, extensionID)))
	if len(candidateDirs) == 0 || !strings.EqualFold(candidateDirs[0], defaultDir) {
		candidateDirs = append(candidateDirs, defaultDir)
	}
	for _, dir := range candidateDirs {
		if key := readExtensionManifestKeyFromDir(dir); key != "" {
			return key
		}
		if _, err := os.Stat(filepath.Join(dir, "manifest.json")); err == nil {
			return ""
		}
	}
	return extractManifestKey([]byte(dbManifestJSON))
}

func (m *Manager) resolveInstallIDAndManifestKey(explicitID string, crxData []byte, manifestData []byte) (string, string, error) {
	explicit := NormalizeExtensionID(explicitID)
	embeddedKey := extractManifestKey(manifestData)
	embeddedID := extensionIDFromBase64Key(embeddedKey)

	identityID := ""
	if m != nil {
		identityID = m.findExtensionIDByIdentity(manifestData)
	}
	targetExistingID := ""
	if identityID != "" && (explicit == "" || m == nil || !m.extensionExists(explicit)) {
		targetExistingID = identityID
	} else if explicit != "" && m != nil && m.extensionExists(explicit) {
		targetExistingID = explicit
	} else if explicit == "" && embeddedID != "" && m != nil && m.extensionExists(embeddedID) {
		targetExistingID = embeddedID
	}

	if targetExistingID != "" {
		// 仅保留已有 key；历史无 key 扩展绝不新注入 key，防止 Chromium 运行期 ID 突变丢失扩展数据。
		if embeddedKey == "" && m != nil {
			if existingKey := m.existingExtensionManifestKey(targetExistingID); existingKey != "" {
				return targetExistingID, existingKey, nil
			}
		}
		return targetExistingID, "", nil
	}

	if explicit != "" {
		if embeddedKey == "" && len(crxData) > 0 && isCRXExtensionPackage(crxData) {
			if pubDER := crxRSAPublicKeyForID(crxData, explicit); len(pubDER) > 0 {
				return explicit, base64.StdEncoding.EncodeToString(pubDER), nil
			}
		}
		return explicit, "", nil
	}

	if embeddedKey != "" && embeddedID != "" {
		return embeddedID, "", nil
	}
	if embeddedKey != "" {
		return extensionIDFromIdentityManifest(manifestData), "", nil
	}

	generatedID, generatedKey, err := generateExtensionKeyAndID()
	if err != nil {
		return "", "", err
	}
	return generatedID, generatedKey, nil
}
