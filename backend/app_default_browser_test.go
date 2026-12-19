package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestNormalizeExternalHTTPURL(t *testing.T) {
	valid, err := normalizeExternalHTTPURL("  HTTPS://github.com/login/device?code=123 ")
	if err != nil {
		t.Fatalf("normalizeExternalHTTPURL() error = %v", err)
	}
	if valid != "https://github.com/login/device?code=123" {
		t.Fatalf("got %q", valid)
	}

	invalidCases := []string{
		"",
		"   ",
		"javascript:alert(1)",
		"file:///C:/Windows/win.ini",
		"https:///missing-host",
		"https://example.com/\nfoo",
		"https://example.com/\tfoo",
		"https://example.com/\x00foo",
		"--remote-debugging-port=9222",
	}
	for _, raw := range invalidCases {
		if got, err := normalizeExternalHTTPURL(raw); err == nil {
			t.Fatalf("expected error for %q, got %q", raw, got)
		}
	}
}

func TestExtractExecutableFromShellCommand(t *testing.T) {
	tests := []struct {
		name string
		cmd  string
		want string
	}{
		{
			name: "quoted path with args",
			cmd:  `"C:\Program Files\Microsoft\Edge\Application\msedge.exe" --single-argument %1`,
			want: filepath.Clean(`C:\Program Files\Microsoft\Edge\Application\msedge.exe`),
		},
		{
			name: "unquoted path with spaces",
			cmd:  `C:\Program Files\Test Browser\app.exe %1`,
			want: filepath.Clean(`C:\Program Files\Test Browser\app.exe`),
		},
		{
			name: "quoted path only",
			cmd:  `"D:\Tools\Ant Browser\ant-chrome.exe"`,
			want: filepath.Clean(`D:\Tools\Ant Browser\ant-chrome.exe`),
		},
		{
			name: "empty",
			cmd:  "   ",
			want: "",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := extractExecutableFromShellCommand(tc.cmd)
			if got != tc.want {
				t.Fatalf("extractExecutableFromShellCommand(%q) = %q, want %q", tc.cmd, got, tc.want)
			}
		})
	}
}

func TestExternalURLQueueFIFOAndCap(t *testing.T) {
	app := NewApp(t.TempDir())
	if app.EnqueueExternalURL("file:///etc/passwd") {
		t.Fatal("expected non-http url to be rejected")
	}

	total := maxPendingExternalURLs + 3
	for i := 0; i < total; i++ {
		if !app.EnqueueExternalURL(fmt.Sprintf("https://example.com/%d", i)) {
			t.Fatalf("EnqueueExternalURL(%d) returned false", i)
		}
	}

	got := app.ConsumePendingExternalURLs()
	if len(got) != maxPendingExternalURLs {
		t.Fatalf("len(ConsumePendingExternalURLs) = %d, want %d", len(got), maxPendingExternalURLs)
	}
	if got[0] != "https://example.com/3" {
		t.Fatalf("first queued URL = %q, want https://example.com/3", got[0])
	}
	if got[len(got)-1] != fmt.Sprintf("https://example.com/%d", total-1) {
		t.Fatalf("last queued URL = %q", got[len(got)-1])
	}

	if second := app.ConsumePendingExternalURLs(); len(second) != 0 {
		t.Fatalf("expected empty queue after consume, got %v", second)
	}
}

func TestOpenExternalURLInProfileUsesNativeProcess(t *testing.T) {
	rootDir := t.TempDir()
	chromeDir := filepath.Join(rootDir, "chrome")
	if err := os.MkdirAll(chromeDir, 0o755); err != nil {
		t.Fatalf("mkdir chrome dir: %v", err)
	}
	fakeChrome := filepath.Join(chromeDir, "chrome.exe")
	if err := os.WriteFile(fakeChrome, []byte("stub"), 0o755); err != nil {
		t.Fatalf("write fake chrome: %v", err)
	}

	app := NewApp(rootDir)
	app.config = &config.Config{}
	app.config.Browser.UserDataRoot = "data"
	app.config.Browser.Cores = []config.BrowserCore{
		{CoreId: "core-1", CoreName: "Test", CorePath: "chrome", IsDefault: true},
	}
	app.browserMgr = browser.NewManager(app.config, rootDir)

	profile := &browser.Profile{
		ProfileId:   "p-running",
		ProfileName: "Running Profile",
		UserDataDir: "p-running",
		CoreId:      "core-1",
		Running:     true,
		Pid:         os.Getpid(),
	}
	app.browserMgr.Profiles[profile.ProfileId] = profile

	origStart := startBrowserWindowProcess
	defer func() {
		startBrowserWindowProcess = origStart
	}()

	var launchedBinary string
	var launchedArgs []string
	startBrowserWindowProcess = func(chromeBinaryPath string, args []string) (*exec.Cmd, error) {
		launchedBinary = chromeBinaryPath
		launchedArgs = append([]string{}, args...)
		return nil, nil
	}

	targetURL := "https://github.com/login/device"
	if err := app.OpenExternalURLInProfile(profile.ProfileId, targetURL); err != nil {
		t.Fatalf("OpenExternalURLInProfile() error = %v", err)
	}

	if launchedBinary == "" {
		t.Fatal("expected native browser process launcher to be called")
	}
	expectedUserDataFlag := "--user-data-dir=" + app.browserMgr.ResolveUserDataDir(profile)
	if !containsArg(launchedArgs, expectedUserDataFlag) {
		t.Fatalf("launched args %v missing %q", launchedArgs, expectedUserDataFlag)
	}
	if !containsArg(launchedArgs, targetURL) {
		t.Fatalf("launched args %v missing target URL %q", launchedArgs, targetURL)
	}
	for _, arg := range launchedArgs {
		lowerArg := strings.ToLower(arg)
		if strings.HasPrefix(lowerArg, "--remote-debugging") || strings.HasPrefix(lowerArg, "--remote-allow-origins") {
			t.Fatalf("launched args unexpectedly included remote debugging flag: %v", launchedArgs)
		}
	}
}

func TestOpenExternalURLInProfileStripsLegacyCDPArgsZeroCDPCompliance(t *testing.T) {
	rootDir := t.TempDir()
	chromeDir := filepath.Join(rootDir, "chrome")
	if err := os.MkdirAll(chromeDir, 0o755); err != nil {
		t.Fatalf("mkdir chrome dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(chromeDir, "chrome.exe"), []byte("stub"), 0o755); err != nil {
		t.Fatalf("write fake chrome: %v", err)
	}

	app := NewApp(rootDir)
	app.config = &config.Config{}
	app.config.Browser.UserDataRoot = "data"
	app.config.Browser.Cores = []config.BrowserCore{
		{CoreId: "core-1", CoreName: "Test", CorePath: "chrome", IsDefault: true},
	}
	app.browserMgr = browser.NewManager(app.config, rootDir)

	profile := &browser.Profile{
		ProfileId:       "p-cdp-strip",
		ProfileName:     "CDP Strip Profile",
		UserDataDir:     "p-cdp-strip",
		CoreId:          "core-1",
		Running:         true,
		Pid:             os.Getpid(),
		FingerprintArgs: []string{"--remote-debugging-port=9222", "--fingerprint=123"},
		LastLaunchArgs:  []string{"--user-data-dir=old", "--remote-debugging-port=9222", "--remote-debugging-pipe", "--fingerprint=123"},
	}
	app.browserMgr.Profiles[profile.ProfileId] = profile

	origStart := startBrowserWindowProcess
	defer func() {
		startBrowserWindowProcess = origStart
	}()

	var launchedArgs []string
	startBrowserWindowProcess = func(_ string, args []string) (*exec.Cmd, error) {
		launchedArgs = append([]string{}, args...)
		return nil, nil
	}

	if err := app.OpenExternalURLInProfile(profile.ProfileId, "https://example.com/auth"); err != nil {
		t.Fatalf("OpenExternalURLInProfile() error = %v", err)
	}
	for _, arg := range launchedArgs {
		lowerArg := strings.ToLower(arg)
		if strings.HasPrefix(lowerArg, "--remote-debugging") || strings.HasPrefix(lowerArg, "--remote-allow-origins") {
			t.Fatalf("launched args violated zero-CDP invariant: %v", launchedArgs)
		}
	}
	if !containsArg(launchedArgs, "https://example.com/auth") {
		t.Fatalf("launched args %v missing target URL", launchedArgs)
	}
}

func TestBuildBrowserLaunchArgsAddsLoopbackProxyBypass(t *testing.T) {
	args := buildBrowserLaunchArgs(
		"profile-dir",
		"http://127.0.0.1:18080",
		nil,
		nil,
		nil,
		nil,
		[]string{"https://github.com/login/device"},
		false,
	)
	if !containsArg(args, "--proxy-bypass-list=localhost;127.0.0.1;[::1]") {
		t.Fatalf("expected default loopback proxy bypass arg, got %v", args)
	}
	if containsArg(args, "--proxy-bypass-list=localhost;127.0.0.1;[::1];<local>") {
		t.Fatalf("default proxy bypass must not include <local>, got %v", args)
	}

	customArgs := buildBrowserLaunchArgs(
		"profile-dir",
		"http://127.0.0.1:18080",
		nil,
		[]string{"--proxy-bypass-list=*.internal.local"},
		nil,
		nil,
		nil,
		false,
	)
	bypassCount := 0
	for _, arg := range customArgs {
		if strings.HasPrefix(strings.ToLower(arg), "--proxy-bypass-list") {
			bypassCount++
		}
	}
	if bypassCount != 1 || !containsArg(customArgs, "--proxy-bypass-list=*.internal.local") {
		t.Fatalf("expected custom proxy-bypass-list to be preserved without duplication, got %v", customArgs)
	}

	directArgs := buildBrowserLaunchArgs("profile-dir", "direct://", nil, nil, nil, nil, nil, false)
	for _, arg := range directArgs {
		if strings.HasPrefix(strings.ToLower(arg), "--proxy-bypass-list") {
			t.Fatalf("did not expect proxy-bypass-list on direct proxy, got %v", directArgs)
		}
	}
}

func containsArg(args []string, want string) bool {
	for _, item := range args {
		if item == want {
			return true
		}
	}
	return false
}
