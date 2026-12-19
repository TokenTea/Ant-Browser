//go:build windows

package backend

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/sys/windows/registry"
)

func TestWindowsDefaultBrowserRegistryLifecycle(t *testing.T) {
	testPrefix := filepath.Join("Software", fmt.Sprintf("AntBrowserTest_%d", time.Now().UnixNano()))
	reg := windowsDefaultBrowserRegistry{softwarePrefix: testPrefix}
	t.Cleanup(func() {
		_ = deleteRegistryTreeIfExists(registry.CURRENT_USER, testPrefix)
	})

	appDir := filepath.Join(t.TempDir(), "app")
	// t.TempDir() 位于 os.TempDir() 下，专门模拟固定目录安装位置需要非 temp 路径或验证 temp 拦截。
	// 这里分别测试：1) temp 目录被安全拦截；2) 模拟非 temp 路径写入注册表并完成查/删闭环。
	tempExe := filepath.Join(appDir, "ant-chrome.exe")
	if err := os.MkdirAll(appDir, 0o755); err != nil {
		t.Fatalf("mkdir appDir: %v", err)
	}
	if err := os.WriteFile(tempExe, []byte("exe"), 0o755); err != nil {
		t.Fatalf("write tempExe: %v", err)
	}
	if _, err := reg.register(tempExe); err == nil {
		t.Fatal("expected temporary executable path to be rejected by register()")
	}

	// 直接调用核心写入与状态/清理逻辑验证隔离的 HKCU 子键读写闭环（不触碰真实 Software\RegisteredApplications）
	fakeExe := `C:\AntBrowserTest\ant-chrome.exe`
	fakeOtherExe := `C:\AntBrowserTestOther\ant-chrome.exe`

	// 1) 仅写入部分键（缺少 StartMenuInternet\AntBrowser\shell\open\command 与 URLAssociations）时，status.Registered 必须为 false
	if err := writeRegistryDefaultAndString(filepath.Join(reg.classesKeyPath(), "shell", "open", "command"), fmt.Sprintf("\"%s\" --open-url \"%%1\"", fakeExe), nil); err != nil {
		t.Fatalf("write command key: %v", err)
	}
	if err := writeRegistryDefaultAndString(reg.capabilitiesKeyPath(), "", map[string]string{
		"ApplicationName": "Ant Browser",
	}); err != nil {
		t.Fatalf("write capabilities key: %v", err)
	}
	if err := writeRegistryDefaultAndString(reg.registeredAppsKeyPath(), "", map[string]string{
		defaultBrowserAppKey: reg.capabilitiesKeyPath(),
	}); err != nil {
		t.Fatalf("write registered apps key: %v", err)
	}

	partial := reg.status(fakeExe)
	if partial.Registered {
		t.Fatalf("expected partial registration to report Registered=false, got %+v", partial)
	}

	// 2) 补全 StartMenuInternet\AntBrowser\shell\open\command 与 URLAssociations（http/https）后，status.Registered 为 true
	if err := writeRegistryDefaultAndString(filepath.Join(reg.startMenuClientKeyPath(), "shell", "open", "command"), fmt.Sprintf("\"%s\"", fakeExe), nil); err != nil {
		t.Fatalf("write startMenu command key: %v", err)
	}
	if err := writeRegistryDefaultAndString(filepath.Join(reg.capabilitiesKeyPath(), "URLAssociations"), "", map[string]string{
		"http":  defaultBrowserProgID,
		"https": defaultBrowserProgID,
	}); err != nil {
		t.Fatalf("write URLAssociations key: %v", err)
	}

	st := reg.status(fakeExe)
	if !st.Registered {
		t.Fatalf("status.Registered = false, want true (status=%+v)", st)
	}
	if st.NeedsRefresh {
		t.Fatalf("status.NeedsRefresh = true for matching exe path")
	}

	emptyExeStatus := reg.status("")
	if emptyExeStatus.ExecutablePath != "" || emptyExeStatus.NeedsRefresh {
		t.Fatalf("expected empty ExecutablePath and NeedsRefresh=false for empty exePath, got %+v", emptyExeStatus)
	}

	// 3) StartMenuInternet 启动命令路径漂移时应触发 NeedsRefresh
	if err := writeRegistryDefaultAndString(filepath.Join(reg.startMenuClientKeyPath(), "shell", "open", "command"), fmt.Sprintf("\"%s\"", fakeOtherExe), nil); err != nil {
		t.Fatalf("write drifted startMenu command key: %v", err)
	}
	startMenuMismatch := reg.status(fakeExe)
	if !startMenuMismatch.Registered || !startMenuMismatch.NeedsRefresh {
		t.Fatalf("expected Registered=true and NeedsRefresh=true when StartMenuInternet command drifts, got %+v", startMenuMismatch)
	}
	if err := writeRegistryDefaultAndString(filepath.Join(reg.startMenuClientKeyPath(), "shell", "open", "command"), fmt.Sprintf("\"%s\"", fakeExe), nil); err != nil {
		t.Fatalf("restore startMenu command key: %v", err)
	}

	mismatch := reg.status(fakeOtherExe)
	if !mismatch.Registered || !mismatch.NeedsRefresh {
		t.Fatalf("expected Registered=true and NeedsRefresh=true for changed exe path, got %+v", mismatch)
	}

	// 4) URLAssociations 损坏时应报告未完整注册
	if err := writeRegistryDefaultAndString(filepath.Join(reg.capabilitiesKeyPath(), "URLAssociations"), "", map[string]string{
		"http":  defaultBrowserProgID,
		"https": "OtherProgID",
	}); err != nil {
		t.Fatalf("write corrupted URLAssociations key: %v", err)
	}
	brokenAssoc := reg.status(fakeExe)
	if brokenAssoc.Registered {
		t.Fatalf("expected Registered=false when https URLAssociation mismatches, got %+v", brokenAssoc)
	}

	afterUnregister, err := reg.unregister(fakeExe)
	if err != nil {
		t.Fatalf("unregister() error = %v", err)
	}
	if afterUnregister.Registered {
		t.Fatalf("expected Registered=false after unregister, got %+v", afterUnregister)
	}
}

func TestBuildDefaultAppsSettingsURI(t *testing.T) {
	tests := []struct {
		name          string
		build         int
		scope         string
		registeredApp string
		want          string
	}{
		{
			name:          "win11 user app",
			build:         22621,
			scope:         "user",
			registeredApp: "AntBrowser",
			want:          "ms-settings:defaultapps?registeredAppUser=AntBrowser",
		},
		{
			name:          "win11 machine app with spaces",
			build:         26100,
			scope:         "machine",
			registeredApp: "Microsoft Edge",
			want:          "ms-settings:defaultapps?registeredAppMachine=Microsoft%20Edge",
		},
		{
			name:          "win10 fallback",
			build:         19045,
			scope:         "user",
			registeredApp: "AntBrowser",
			want:          "ms-settings:defaultapps",
		},
		{
			name:          "empty registered app fallback",
			build:         22621,
			scope:         "machine",
			registeredApp: "",
			want:          "ms-settings:defaultapps",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := buildDefaultAppsSettingsURI(tc.build, tc.scope, tc.registeredApp)
			if got != tc.want {
				t.Fatalf("buildDefaultAppsSettingsURI(%d, %q, %q) = %q, want %q", tc.build, tc.scope, tc.registeredApp, got, tc.want)
			}
		})
	}
}

func TestRememberedDefaultBrowserStateRoundTrip(t *testing.T) {
	testPrefix := filepath.Join("Software", fmt.Sprintf("AntBrowserRememberTest_%d", time.Now().UnixNano()))
	reg := windowsDefaultBrowserRegistry{softwarePrefix: testPrefix}
	t.Cleanup(func() {
		_ = deleteRegistryTreeIfExists(registry.CURRENT_USER, testPrefix)
	})

	want := rememberedDefaultBrowser{
		ProgID:          "MSEdgeHTM",
		AppName:         "Microsoft Edge",
		RegisteredApp:   "Microsoft Edge",
		RegisteredScope: "machine",
	}
	if err := reg.saveRememberedDefaultBrowser(want); err != nil {
		t.Fatalf("saveRememberedDefaultBrowser() error = %v", err)
	}

	got := reg.loadRememberedDefaultBrowser()
	if got != want {
		t.Fatalf("loadRememberedDefaultBrowser() = %+v, want %+v", got, want)
	}

	if st := reg.status(`C:\AntBrowserTest\ant-chrome.exe`); st.PreviousBrowserName != "Microsoft Edge" {
		t.Fatalf("status.PreviousBrowserName = %q, want Microsoft Edge", st.PreviousBrowserName)
	}

	// unregister 必须清理 Software\AntBrowser\DefaultBrowser 与空 Software\AntBrowser，避免残留孤儿注册表键
	if _, err := reg.unregister(`C:\AntBrowserTest\ant-chrome.exe`); err != nil {
		t.Fatalf("unregister() error = %v", err)
	}
	if cleared := reg.loadRememberedDefaultBrowser(); cleared != (rememberedDefaultBrowser{}) {
		t.Fatalf("expected remembered browser state to be cleared after unregister, got %+v", cleared)
	}
	if k, err := registry.OpenKey(registry.CURRENT_USER, reg.stateKeyPath(), registry.QUERY_VALUE); err == nil {
		_ = k.Close()
		t.Fatalf("expected state key %q to be deleted on unregister", reg.stateKeyPath())
	}
	if k, err := registry.OpenKey(registry.CURRENT_USER, reg.appKeyPath(), registry.QUERY_VALUE); err == nil {
		_ = k.Close()
		t.Fatalf("expected empty app key %q to be deleted on unregister", reg.appKeyPath())
	}
}

func TestWindowsDefaultBrowserRegistryLifecycleRestoreWithActiveUserChoice(t *testing.T) {
	testPrefix := filepath.Join("Software", fmt.Sprintf("AntBrowserRestoreTest_%d", time.Now().UnixNano()))
	reg := windowsDefaultBrowserRegistry{
		softwarePrefix:        testPrefix,
		urlAssociationsPrefix: filepath.Join(testPrefix, "UrlAssociations"),
	}
	t.Cleanup(func() {
		_ = deleteRegistryTreeIfExists(registry.CURRENT_USER, testPrefix)
	})

	fakeExe := `C:\AntBrowserTest\ant-chrome.exe`
	writeFullRegistration := func() {
		t.Helper()
		if err := writeRegistryDefaultAndString(filepath.Join(reg.classesKeyPath(), "shell", "open", "command"), fmt.Sprintf("\"%s\" --open-url \"%%1\"", fakeExe), nil); err != nil {
			t.Fatalf("write command key: %v", err)
		}
		if err := writeRegistryDefaultAndString(filepath.Join(reg.startMenuClientKeyPath(), "shell", "open", "command"), fmt.Sprintf("\"%s\"", fakeExe), nil); err != nil {
			t.Fatalf("write startMenu command key: %v", err)
		}
		if err := writeRegistryDefaultAndString(filepath.Join(reg.capabilitiesKeyPath(), "URLAssociations"), "", map[string]string{
			"http":  defaultBrowserProgID,
			"https": defaultBrowserProgID,
		}); err != nil {
			t.Fatalf("write URLAssociations key: %v", err)
		}
		if err := writeRegistryDefaultAndString(reg.registeredAppsKeyPath(), "", map[string]string{
			defaultBrowserAppKey: reg.capabilitiesKeyPath(),
		}); err != nil {
			t.Fatalf("write registered apps key: %v", err)
		}
	}

	// 场景 A：UserChoice 仍指向 AntBrowserURL 时还原，应清理注册项与记忆键、保留返回状态中的 PreviousBrowserName，并打开原浏览器设置页
	writeFullRegistration()
	if err := reg.saveRememberedDefaultBrowser(rememberedDefaultBrowser{
		ProgID:          "MSEdgeHTM",
		AppName:         "Microsoft Edge",
		RegisteredApp:   "Microsoft Edge",
		RegisteredScope: "machine",
	}); err != nil {
		t.Fatalf("saveRememberedDefaultBrowser: %v", err)
	}
	if err := writeRegistryDefaultAndString(filepath.Join(reg.urlAssociationsPrefix, "http", "UserChoice"), "", map[string]string{
		"ProgId": defaultBrowserProgID,
	}); err != nil {
		t.Fatalf("write http UserChoice: %v", err)
	}
	if err := writeRegistryDefaultAndString(filepath.Join(reg.urlAssociationsPrefix, "https", "UserChoice"), "", map[string]string{
		"ProgId": defaultBrowserProgID,
	}); err != nil {
		t.Fatalf("write https UserChoice: %v", err)
	}

	var openedURIs []string
	status, err := restoreDefaultBrowserWithRegistry(reg, fakeExe, 22621, func(uri string) error {
		openedURIs = append(openedURIs, uri)
		return nil
	})
	if err != nil {
		t.Fatalf("restoreDefaultBrowserWithRegistry() error = %v", err)
	}
	if status.Registered {
		t.Fatalf("expected Registered=false after restore, got %+v", status)
	}
	if !status.IsDefaultHTTP || !status.IsDefaultHTTPS {
		t.Fatalf("expected IsDefaultHTTP/HTTPS=true while UserChoice still points to AntBrowserURL, got %+v", status)
	}
	if status.PreviousBrowserName != "Microsoft Edge" {
		t.Fatalf("PreviousBrowserName = %q, want Microsoft Edge", status.PreviousBrowserName)
	}
	if status.Reason == "" {
		t.Fatalf("expected non-empty Reason guiding user to finish switching in Settings")
	}
	wantURI := "ms-settings:defaultapps?registeredAppMachine=Microsoft%20Edge"
	if len(openedURIs) != 1 || openedURIs[0] != wantURI {
		t.Fatalf("openedURIs = %v, want [%s]", openedURIs, wantURI)
	}
	if k, openErr := registry.OpenKey(registry.CURRENT_USER, reg.stateKeyPath(), registry.QUERY_VALUE); openErr == nil {
		_ = k.Close()
		t.Fatalf("expected state key %q to be deleted during restore", reg.stateKeyPath())
	}

	// 场景 B：UserChoice 已切走时还原，不应打开系统设置页且无残留键
	writeFullRegistration()
	if err := writeRegistryDefaultAndString(filepath.Join(reg.urlAssociationsPrefix, "http", "UserChoice"), "", map[string]string{
		"ProgId": "MSEdgeHTM",
	}); err != nil {
		t.Fatalf("write non-ant http UserChoice: %v", err)
	}
	if err := writeRegistryDefaultAndString(filepath.Join(reg.urlAssociationsPrefix, "https", "UserChoice"), "", map[string]string{
		"ProgId": "MSEdgeHTM",
	}); err != nil {
		t.Fatalf("write non-ant https UserChoice: %v", err)
	}
	openedURIs = nil
	statusAfterSwitch, err := restoreDefaultBrowserWithRegistry(reg, fakeExe, 22621, func(uri string) error {
		openedURIs = append(openedURIs, uri)
		return nil
	})
	if err != nil {
		t.Fatalf("restoreDefaultBrowserWithRegistry() after switch error = %v", err)
	}
	if len(openedURIs) != 0 {
		t.Fatalf("did not expect Settings URI to open after UserChoice already switched away, got %v", openedURIs)
	}
	if statusAfterSwitch.Registered || statusAfterSwitch.IsDefaultHTTP || statusAfterSwitch.IsDefaultHTTPS {
		t.Fatalf("unexpected active default/registered status after switch: %+v", statusAfterSwitch)
	}
}
