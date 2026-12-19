package backend

import (
	"reflect"
	"testing"
)

func TestBuildSanitizedBrowserProcessEnvStripsProxyAndLocaleVars(t *testing.T) {
	base := []string{
		"PATH=C:\\Windows\\System32",
		"SYSTEMROOT=C:\\Windows",
		"TEMP=C:\\Temp",
		"HTTP_PROXY=http://127.0.0.1:7890",
		"http_proxy=http://127.0.0.1:7890",
		"HTTPS_PROXY=http://127.0.0.1:7890",
		"https_proxy=http://127.0.0.1:7890",
		"ALL_PROXY=socks5://127.0.0.1:7891",
		"no_proxy=localhost",
		"FTP_PROXY=http://127.0.0.1:7890",
		"TZ=Asia/Shanghai",
		"LANG=zh_CN.UTF-8",
		"LC_ALL=zh_CN.UTF-8",
		"LC_CTYPE=zh_CN.UTF-8",
		"LC_MESSAGES=zh_CN.UTF-8",
		"LANGUAGE=zh_CN:zh",
		"APPDATA=C:\\Users\\test\\AppData\\Roaming",
	}

	got := buildSanitizedBrowserProcessEnv(base)
	want := []string{
		"PATH=C:\\Windows\\System32",
		"SYSTEMROOT=C:\\Windows",
		"TEMP=C:\\Temp",
		"APPDATA=C:\\Users\\test\\AppData\\Roaming",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("buildSanitizedBrowserProcessEnv = %v, want %v", got, want)
	}
}
