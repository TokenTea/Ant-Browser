package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/logger"
	"ant-chrome/backend/internal/proxy"
	"fmt"
	"strings"
)

const temporaryDirectProxyID = "__direct__"

func (a *App) resolveBrowserStartProxyWithPool(input browserStartInput, profile *BrowserProfile, proxies []BrowserProxy) (string, profileProxyBridgeRef, bool, error) {
	return a.resolveBrowserStartProxyForEngine(input, profile, proxies, a.resolveProfileEngineType(profile))
}

func (a *App) resolveProfileEngineType(profile *BrowserProfile) string {
	if a == nil || a.browserMgr == nil || profile == nil {
		return ""
	}
	if core, found := a.resolveBrowserCoreForFingerprintReport(profile.CoreId); found {
		engineType, _ := browser.DetectCoreEngineType(core)
		return engineType
	}
	return ""
}

func bridgeSchemeForEngine(engineType string) string {
	if browser.NormalizeCoreEngineType(engineType) == browser.CoreEngineAliasmodeChromium {
		return proxy.BridgeSchemeSOCKS5
	}
	return proxy.BridgeSchemeHTTP
}

func (a *App) resolveBrowserStartProxyForEngine(input browserStartInput, profile *BrowserProfile, proxies []BrowserProxy, engineType string) (string, profileProxyBridgeRef, bool, error) {
	if strings.TrimSpace(engineType) == "" {
		engineType = a.resolveProfileEngineType(profile)
	}
	log := logger.New("Browser")
	profileID := input.ProfileID

	if input.ForceDirectProxy {
		log.Warn("按请求直连启动实例",
			logger.F("profile_id", profileID),
			logger.F("proxy_id", profile.ProxyId),
		)
		return "direct://", profileProxyBridgeRef{}, false, nil
	}

	resolvedProxyID := strings.TrimSpace(profile.ProxyId)
	resolvedProxyConfig := strings.TrimSpace(profile.ProxyConfig)
	usingTemporaryProxy := input.hasTemporaryProxy()
	if usingTemporaryProxy {
		var err error
		resolvedProxyID, resolvedProxyConfig, err = resolveTemporaryBrowserStartProxy(input.TemporaryProxyID, input.TemporaryProxyConfig, proxies)
		if err != nil {
			startErr := fmt.Errorf("实例启动失败：%s", err.Error())
			profile.LastError = startErr.Error()
			log.Error("一次性代理配置无效",
				logger.F("profile_id", profileID),
				logger.F("temporary_proxy_id", input.TemporaryProxyID),
				logger.F("error", err.Error()),
				logger.F("reason", startErr.Error()),
			)
			return "", profileProxyBridgeRef{}, false, startErr
		}
	} else if resolvedProxyID != "" {
		for _, item := range proxies {
			if strings.EqualFold(item.ProxyId, resolvedProxyID) {
				resolvedProxyID = strings.TrimSpace(item.ProxyId)
				resolvedProxyConfig = strings.TrimSpace(item.ProxyConfig)
				break
			}
		}
	}
	if !usingTemporaryProxy && browser.IsDynamicProxyMode(profile.ProxyMode) {
		return a.resolveDynamicBrowserStartProxy(profileID, profile, proxies)
	}

	if strings.TrimSpace(resolvedProxyID) == "" && strings.TrimSpace(resolvedProxyConfig) == "" {
		startErr := fmt.Errorf("实例启动失败：实例未配置代理。请编辑实例并显式选择代理（直连也需要显式选择）后再启动")
		profile.LastError = startErr.Error()
		log.Error("实例未配置代理，拒绝启动",
			logger.F("profile_id", profileID),
			logger.F("reason", startErr.Error()),
		)
		return "", profileProxyBridgeRef{}, false, startErr
	}

	log.Info("代理配置检查",
		logger.F("profile_id", profileID),
		logger.F("proxy_id", profile.ProxyId),
		logger.F("resolved_proxy_config", proxy.MaskProxyConfig(resolvedProxyConfig)),
	)
	proxyURL, bridgeRef, releaseBridge, err := a.acquireBrowserProxyBridgeForEngine(profileID, profile.ProfileName, resolvedProxyID, resolvedProxyConfig, proxies, engineType)
	if err != nil {
		profile.LastError = err.Error()
	}
	return proxyURL, bridgeRef, releaseBridge, err
}

// acquireBrowserProxyBridge validates the proxy or chain config and opens a listener on the shared Mihomo process.
func (a *App) acquireBrowserProxyBridge(profileID string, profileName string, proxyID string, proxyConfig string, proxies []BrowserProxy) (string, profileProxyBridgeRef, bool, error) {
	return a.acquireBrowserProxyBridgeForEngine(profileID, profileName, proxyID, proxyConfig, proxies, "")
}

func (a *App) acquireBrowserProxyBridgeForEngine(profileID string, profileName string, proxyID string, proxyConfig string, proxies []BrowserProxy, engineType string) (string, profileProxyBridgeRef, bool, error) {
	log := logger.New("Browser")
	proxyID = strings.TrimSpace(proxyID)
	proxyConfig = strings.TrimSpace(proxyConfig)

	if supported, errorMsg := proxy.ValidateProxyConfig(proxyConfig, proxies, proxyID); !supported {
		startErr := fmt.Errorf("实例启动失败：%s", errorMsg)
		log.Error("代理配置无效",
			logger.F("profile_id", profileID),
			logger.F("proxy_id", proxyID),
			logger.F("error", errorMsg),
			logger.F("reason", startErr.Error()),
		)
		return "", profileProxyBridgeRef{}, false, startErr
	}

	if !proxy.RequiresBridge(proxyConfig, proxies, proxyID) {
		return proxyConfig, profileProxyBridgeRef{}, false, nil
	}

	if a.mihomoMgr == nil {
		return "", profileProxyBridgeRef{}, false, fmt.Errorf("实例启动失败：mihomo 管理器未初始化，无法启动代理。")
	}
	scheme := bridgeSchemeForEngine(engineType)
	proxyURL, bridgeKey, bridgeErr := a.mihomoMgr.AcquireBridgeWithScheme(scheme, proxyConfig, proxies, proxyID)
	if bridgeErr != nil {
		startErr := fmt.Errorf("实例启动失败：mihomo 代理桥接失败：%v", bridgeErr)
		log.Error("代理桥接失败(mihomo)", logger.F("error", bridgeErr.Error()), logger.F("reason", startErr.Error()))
		a.reportProxyBridgeFailure(profileID, profileName, proxyID, profileProxyBridgeEngineMihomo, bridgeErr)
		return "", profileProxyBridgeRef{}, false, startErr
	}
	return proxyURL, newProfileProxyBridgeRef(profileProxyBridgeEngineMihomo, bridgeKey, proxyID), bridgeKey != "", nil
}

func resolveTemporaryBrowserStartProxy(proxyID string, proxyConfig string, proxies []BrowserProxy) (string, string, error) {
	proxyID = strings.TrimSpace(proxyID)
	proxyConfig = strings.TrimSpace(proxyConfig)
	if proxyID == "" {
		return "", proxyConfig, nil
	}

	for _, item := range proxies {
		if strings.EqualFold(item.ProxyId, proxyID) {
			return strings.TrimSpace(item.ProxyId), strings.TrimSpace(item.ProxyConfig), nil
		}
	}
	if strings.EqualFold(proxyID, temporaryDirectProxyID) {
		return temporaryDirectProxyID, "direct://", nil
	}
	return "", "", fmt.Errorf("代理ID不存在（proxy id not found: %s），请重新选择代理后再启动", proxyID)
}
