//go:build !windows

package backend

import "fmt"

func platformGetDefaultBrowserStatus() DefaultBrowserStatus {
	exePath, _ := currentExecutablePath()
	return DefaultBrowserStatus{
		Supported:      false,
		ExecutablePath: exePath,
		Reason:         "当前系统暂不支持应用内注册默认浏览器",
	}
}

func platformRegisterDefaultBrowser() (DefaultBrowserStatus, error) {
	return platformGetDefaultBrowserStatus(), fmt.Errorf("当前系统暂不支持应用内注册默认浏览器")
}

func platformUnregisterDefaultBrowser() (DefaultBrowserStatus, error) {
	return platformGetDefaultBrowserStatus(), fmt.Errorf("当前系统暂不支持应用内取消注册默认浏览器")
}

func platformEnableDefaultBrowser() (DefaultBrowserStatus, error) {
	return platformGetDefaultBrowserStatus(), fmt.Errorf("当前系统暂不支持一键设为默认浏览器")
}

func platformRestoreDefaultBrowser() (DefaultBrowserStatus, error) {
	return platformGetDefaultBrowserStatus(), fmt.Errorf("当前系统暂不支持一键还原默认浏览器")
}

func platformOpenSystemDefaultBrowserSettings() error {
	return fmt.Errorf("当前系统暂不支持打开系统默认浏览器设置")
}

func platformListSystemBrowsers() []SystemBrowserOption {
	return []SystemBrowserOption{}
}

func platformLaunchSystemBrowser(_ string, _ string) error {
	return fmt.Errorf("当前系统暂不支持拉起外部系统浏览器")
}
