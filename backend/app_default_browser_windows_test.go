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

	st := reg.status(fakeExe)
	if !st.Registered {
		t.Fatalf("status.Registered = false, want true (status=%+v)", st)
	}
	if st.NeedsRefresh {
		t.Fatalf("status.NeedsRefresh = true for matching exe path")
	}

	mismatch := reg.status(fakeOtherExe)
	if !mismatch.Registered || !mismatch.NeedsRefresh {
		t.Fatalf("expected Registered=true and NeedsRefresh=true for changed exe path, got %+v", mismatch)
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

	// unregister StartMenuInternet/AntBrowser 不应抹掉记住的原浏览器信息，方便状态展示或重复操作
	if _, err := reg.unregister(`C:\AntBrowserTest\ant-chrome.exe`); err != nil {
		t.Fatalf("unregister() error = %v", err)
	}
	st := reg.status(`C:\AntBrowserTest\ant-chrome.exe`)
	if st.PreviousBrowserName != "Microsoft Edge" {
		t.Fatalf("status.PreviousBrowserName = %q, want Microsoft Edge", st.PreviousBrowserName)
	}
}
