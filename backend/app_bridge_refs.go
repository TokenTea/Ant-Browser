package backend

import (
	"sort"
	"strings"
	"time"

	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/logger"
	"ant-chrome/backend/internal/proxy"
)

const profileProxyBridgeEngineMihomo = "mihomo"

type profileProxyBridgeRef struct {
	Engine  string
	Key     string
	ProxyID string
}

func (ref profileProxyBridgeRef) valid() bool {
	return strings.TrimSpace(ref.Engine) != "" && strings.TrimSpace(ref.Key) != ""
}

func newProfileProxyBridgeRef(engine string, key string, proxyID string) profileProxyBridgeRef {
	return profileProxyBridgeRef{
		Engine:  strings.TrimSpace(engine),
		Key:     strings.TrimSpace(key),
		ProxyID: strings.TrimSpace(proxyID),
	}
}

func (a *App) bindProfileProxyBridge(profileId string, ref profileProxyBridgeRef) {
	profileId = strings.TrimSpace(profileId)
	if profileId == "" || !ref.valid() {
		return
	}

	a.bridgeMu.Lock()
	if a.profileBridgeRefs == nil {
		a.profileBridgeRefs = make(map[string]profileProxyBridgeRef)
	}
	a.profileBridgeRefs[profileId] = ref
	a.bridgeMu.Unlock()
}

func (a *App) bridgeProxyIDForProfile(profileId string) string {
	profileId = strings.TrimSpace(profileId)
	if profileId == "" {
		return ""
	}
	a.bridgeMu.Lock()
	defer a.bridgeMu.Unlock()
	return strings.TrimSpace(a.profileBridgeRefs[profileId].ProxyID)
}

func (a *App) releaseProfileProxyBridge(profileId string) {
	profileId = strings.TrimSpace(profileId)
	if profileId == "" {
		return
	}

	a.bridgeMu.Lock()
	ref := a.profileBridgeRefs[profileId]
	delete(a.profileBridgeRefs, profileId)
	a.bridgeMu.Unlock()

	a.releaseProxyBridgeRef(ref)
}

func (a *App) releaseProxyBridgeRef(ref profileProxyBridgeRef) {
	if !ref.valid() || a.mihomoMgr == nil {
		return
	}
	a.mihomoMgr.ReleaseBridge(ref.Key)
}

func (a *App) clearProfileProxyBridges() {
	a.bridgeMu.Lock()
	refs := make([]profileProxyBridgeRef, 0, len(a.profileBridgeRefs))
	for _, ref := range a.profileBridgeRefs {
		refs = append(refs, ref)
	}
	a.profileBridgeRefs = make(map[string]profileProxyBridgeRef)
	a.bridgeMu.Unlock()

	for _, ref := range refs {
		a.releaseProxyBridgeRef(ref)
	}
}

func (a *App) handleProxyBridgeDied(engine string, key string, err error) {
	engine = strings.TrimSpace(engine)
	key = strings.TrimSpace(key)
	if a == nil || engine == "" || key == "" {
		return
	}
	profileIDs := make([]string, 0)
	proxyIDs := make(map[string]string)
	a.bridgeMu.Lock()
	for profileID, ref := range a.profileBridgeRefs {
		if strings.TrimSpace(ref.Key) != key {
			continue
		}
		profileIDs = append(profileIDs, profileID)
		if proxyID := strings.TrimSpace(ref.ProxyID); proxyID != "" {
			proxyIDs[strings.ToLower(proxyID)] = proxyID
		}
	}
	a.bridgeMu.Unlock()
	proxyNameByID := make(map[string]string)
	profileNameByID := make(map[string]string)
	if a.browserMgr != nil && a.config != nil {
		customDNS := config.BridgeCustomDNSValue(a.config)
		proxies := a.getLatestProxies()
		for _, item := range proxies {
			idKey := strings.ToLower(strings.TrimSpace(item.ProxyId))
			if idKey != "" && strings.TrimSpace(item.ProxyName) != "" {
				proxyNameByID[idKey] = strings.TrimSpace(item.ProxyName)
			}
			dnsServers := customDNS
			if dnsServers == "" {
				dnsServers = strings.TrimSpace(item.DnsServers)
			}
			if proxy.ComputeTargetBridgeKey(item.ProxyConfig, proxies, dnsServers) != key {
				continue
			}
			proxyID := strings.TrimSpace(item.ProxyId)
			if proxyID != "" {
				proxyIDs[strings.ToLower(proxyID)] = proxyID
			}
		}
		for _, prof := range a.browserMgr.List() {
			if id := strings.TrimSpace(prof.ProfileId); id != "" && strings.TrimSpace(prof.ProfileName) != "" {
				profileNameByID[id] = strings.TrimSpace(prof.ProfileName)
			}
		}
	}
	proxyIDList := make([]string, 0, len(proxyIDs))
	for _, proxyID := range proxyIDs {
		proxyIDList = append(proxyIDList, proxyID)
		a.recordProxyBridgeFailure(proxyID)
	}
	sort.Strings(profileIDs)
	sort.Strings(proxyIDList)
	proxyNames := make([]string, 0, len(proxyIDList))
	for _, id := range proxyIDList {
		if name := proxyNameByID[strings.ToLower(id)]; name != "" {
			proxyNames = append(proxyNames, name)
		} else {
			proxyNames = append(proxyNames, id)
		}
	}
	profileNames := make([]string, 0, len(profileIDs))
	for _, id := range profileIDs {
		if name := profileNameByID[id]; name != "" {
			profileNames = append(profileNames, name)
		} else {
			profileNames = append(profileNames, id)
		}
	}
	a.emitRuntimeEvent("proxy:bridge:died", map[string]interface{}{
		"engine":       engine,
		"key":          bridgeEventKey(key),
		"error":        proxy.FormatProxyError(errorMessage(err)),
		"profileIds":   profileIDs,
		"profileNames": profileNames,
		"proxyIds":     proxyIDList,
		"proxyNames":   proxyNames,
	})
}

func (a *App) recordProxyBridgeFailure(proxyID string) {
	proxyID = strings.TrimSpace(proxyID)
	if a == nil || proxyID == "" {
		return
	}
	if a.browserMgr == nil || a.browserMgr.ProxyDAO == nil {
		return
	}
	if err := a.browserMgr.ProxyDAO.UpdateSpeedResult(proxyID, false, -1, time.Now().Format(time.RFC3339)); err != nil {
		logger.New("ProxyBridge").Warn("桥接故障后标记测速失败时出错", logger.F("proxy_id", proxyID), logger.F("error", err))
	}
}

func (a *App) reportProxyBridgeFailure(profileID string, profileName string, proxyID string, engine string, cause error) {
	a.recordProxyBridgeFailure(proxyID)
	a.emitRuntimeEvent("proxy:bridge:failed", map[string]interface{}{
		"profileId":   profileID,
		"profileName": profileName,
		"proxyId":     proxyID,
		"engine":      engine,
		"error":       errorMessage(cause),
	})
}
