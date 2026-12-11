package backend

import (
	"fmt"
)

// BrowserProfileGetCode 获取实例的 LaunchCode（Wails 绑定）
func (a *App) BrowserProfileGetCode(profileId string) (string, error) {
	if a.launchCodeSvc == nil {
		return "", nil
	}
	code, err := a.launchCodeSvc.EnsureCode(profileId)
	if err == nil {
		a.setManagedProfileLaunchCode(profileId, code)
	}
	return code, err
}

// BrowserProfileRegenerateCode 重新生成实例的 LaunchCode（Wails 绑定）
func (a *App) BrowserProfileRegenerateCode(profileId string) (string, error) {
	if a.launchCodeSvc == nil {
		return "", nil
	}
	code, err := a.launchCodeSvc.RegenerateCode(profileId)
	if err == nil {
		a.setManagedProfileLaunchCode(profileId, code)
	}
	return code, err
}

// BrowserProfileSetCode 自定义设置实例 LaunchCode（Wails 绑定）
func (a *App) BrowserProfileSetCode(profileId string, code string) (string, error) {
	if a.launchCodeSvc == nil {
		return "", nil
	}
	updated, err := a.launchCodeSvc.SetCode(profileId, code)
	if err == nil {
		a.setManagedProfileLaunchCode(profileId, updated)
	}
	return updated, err
}

// BrowserInstanceStartByCode 通过 LaunchCode 启动实例（Wails 绑定）
func (a *App) BrowserInstanceStartByCode(code string) (*BrowserProfile, error) {
	if a.launchCodeSvc == nil {
		return nil, fmt.Errorf("launch code service not initialized")
	}
	profileId, err := a.launchCodeSvc.Resolve(code)
	if err != nil {
		return nil, err
	}
	return a.BrowserInstanceStart(profileId)
}
