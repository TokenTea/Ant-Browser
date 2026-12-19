package browser

import (
	"ant-chrome/backend/internal/config"
	"strings"
	"sync"
	"testing"
)

func TestCreateAppliesDefaultFingerprintArgsWhenInputIsEmpty(t *testing.T) {
	manager := NewManager(&config.Config{}, t.TempDir())
	manager.Config.Browser.DefaultFingerprintArgs = []string{
		"--fingerprint-brand=Chrome",
		"--fingerprint-platform=windows",
		"--disable-non-proxied-udp",
	}

	profile, err := manager.Create(ProfileInput{ProfileName: "test", ProxyConfig: "direct://"})
	if err != nil {
		t.Fatalf("Create returned error: %v", err)
	}

	assertStringSliceContains(t, profile.FingerprintArgs, "--disable-non-proxied-udp")
	assertStringSliceNotContains(t, profile.FingerprintArgs, "--fingerprinting-canvas-image-data-noise")
	assertStringSliceNotContains(t, profile.FingerprintArgs, "--fingerprinting-client-rects-noise")
}

func TestCreateKeepsExplicitFingerprintArgs(t *testing.T) {
	manager := NewManager(&config.Config{}, t.TempDir())
	manager.Config.Browser.DefaultFingerprintArgs = []string{"--fingerprint-brand=Chrome"}

	profile, err := manager.Create(ProfileInput{
		ProfileName:     "test",
		ProxyConfig:     "direct://",
		FingerprintArgs: []string{"--fingerprint=123"},
	})
	if err != nil {
		t.Fatalf("Create returned error: %v", err)
	}

	if got, want := len(profile.FingerprintArgs), 1; got != want {
		t.Fatalf("fingerprint args length = %d, want %d: %#v", got, want, profile.FingerprintArgs)
	}
	assertStringSliceContains(t, profile.FingerprintArgs, "--fingerprint=123")
}

func TestCreateUpgradesLegacyMinimalFingerprintArgs(t *testing.T) {
	manager := NewManager(&config.Config{}, t.TempDir())

	profile, err := manager.Create(ProfileInput{
		ProfileName: `legacy`,
		ProxyConfig: `direct://`,
		FingerprintArgs: []string{
			`--fingerprint-brand=Chrome`,
			`--fingerprint-platform=windows`,
		},
	})
	if err != nil {
		t.Fatalf(`Create returned error: %v`, err)
	}

	assertStringSliceContains(t, profile.FingerprintArgs, `--disable-non-proxied-udp`)
	assertStringSliceNotContains(t, profile.FingerprintArgs, `--fingerprinting-canvas-image-data-noise`)
	assertStringSliceNotContains(t, profile.FingerprintArgs, `--fingerprinting-client-rects-noise`)
}

func TestCreateNormalizesRestoreLastSessionMode(t *testing.T) {
	manager := NewManager(&config.Config{}, t.TempDir())
	profile, err := manager.Create(ProfileInput{ProfileName: "test", ProxyConfig: "direct://", RestoreLastSession: "true"})
	if err != nil {
		t.Fatalf("Create returned error: %v", err)
	}
	if profile.RestoreLastSession != RestoreLastSessionEnabled {
		t.Fatalf("restoreLastSession = %q, want %q", profile.RestoreLastSession, RestoreLastSessionEnabled)
	}
}

func TestUpdateAllowsRunningProfileChanges(t *testing.T) {
	manager := NewManager(&config.Config{}, t.TempDir())
	profile, err := manager.Create(ProfileInput{
		ProfileName: "running",
		UserDataDir: `profiles\running-dir`,
		ProxyConfig: "direct://",
	})
	if err != nil {
		t.Fatalf("Create returned error: %v", err)
	}
	originalDir := profile.UserDataDir
	manager.Profiles[profile.ProfileId].Running = true

	updated, err := manager.Update(profile.ProfileId, ProfileInput{
		ProfileName: "running-renamed",
		UserDataDir: "profiles/running-dir",
		CoreId:      "core-aliasmode-chromium-160",
		ProxyConfig: "socks5://127.0.0.1:10808",
		Tags:        []string{"work"},
		Keywords:    []string{"note-1"},
		LaunchArgs:  []string{"--mute-audio"},
	})
	if err != nil {
		t.Fatalf("Update running profile returned error: %v", err)
	}
	if !updated.Running {
		t.Fatal("Running should remain true after updating running profile")
	}
	if updated.UserDataDir != originalDir {
		t.Fatalf("UserDataDir = %q, want preserved %q", updated.UserDataDir, originalDir)
	}
	if updated.ProfileName != "running-renamed" || updated.CoreId != "core-aliasmode-chromium-160" {
		t.Fatalf("unexpected updated fields: %+v", updated)
	}
	assertStringSliceContains(t, updated.Tags, "work")
	assertStringSliceContains(t, updated.Keywords, "note-1")
	assertStringSliceContains(t, updated.LaunchArgs, "--mute-audio")
}

func TestUpdateRejectsRunningProfileUserDataDirChange(t *testing.T) {
	manager := NewManager(&config.Config{}, t.TempDir())
	profile, err := manager.Create(ProfileInput{
		ProfileName: "running",
		UserDataDir: "running-dir",
		ProxyConfig: "direct://",
	})
	if err != nil {
		t.Fatalf("Create returned error: %v", err)
	}
	manager.Profiles[profile.ProfileId].Running = true

	for _, nextDir := range []string{"other-dir", ""} {
		_, updateErr := manager.Update(profile.ProfileId, ProfileInput{
			ProfileName: "changed",
			UserDataDir: nextDir,
			ProxyConfig: "direct://",
		})
		if updateErr == nil || !strings.Contains(updateErr.Error(), "用户数据目录") {
			t.Fatalf("Update(UserDataDir=%q) error = %v, want error mentioning 用户数据目录", nextDir, updateErr)
		}
	}
	if manager.Profiles[profile.ProfileId].ProfileName != "running" || manager.Profiles[profile.ProfileId].UserDataDir != "running-dir" {
		t.Fatalf("rejected update mutated profile: %+v", manager.Profiles[profile.ProfileId])
	}
}

func assertStringSliceContains(t *testing.T, values []string, expected string) {
	t.Helper()
	for _, value := range values {
		if value == expected {
			return
		}
	}
	t.Fatalf("values %#v missing %q", values, expected)
}

func assertStringSliceNotContains(t *testing.T, values []string, unexpected string) {
	t.Helper()
	for _, value := range values {
		if value == unexpected {
			t.Fatalf("values %#v unexpectedly contains %q", values, unexpected)
		}
	}
}

func TestFingerprintSeedForProfileIDRangeAndDeterminism(t *testing.T) {
	inputs := []string{
		"550e8400-e29b-41d4-a716-446655440000",
		"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
		"profile-1",
		"",
		"z",
	}
	for _, id := range inputs {
		seed1 := FingerprintSeedForProfileID(id)
		seed2 := FingerprintSeedForProfileID(id)
		if seed1 != seed2 {
			t.Fatalf("non-deterministic seed for %q: %d vs %d", id, seed1, seed2)
		}
		if seed1 < 1 || seed1 > 2147483647 {
			t.Fatalf("seed %d for %q out of 32-bit positive range [1, 2147483647]", seed1, id)
		}
	}
}

func TestCreateRejectsEmptyProxyBinding(t *testing.T) {
	manager := NewManager(&config.Config{}, t.TempDir())
	if _, err := manager.Create(ProfileInput{ProfileName: "empty-proxy"}); err == nil {
		t.Fatal("Create should reject empty proxy binding instead of falling back to direct")
	}
	if len(manager.Profiles) != 0 {
		t.Fatalf("profiles in memory = %d, want 0 after rejected Create", len(manager.Profiles))
	}
}

func TestSanitizeManagedLaunchArgsStripsProxyBypassAndCDPFlags(t *testing.T) {
	raw := []string{
		"",
		"  ",
		"--fingerprint=12345",
		"--lang=en-US",
		"--no-proxy-server",
		"--NO-PROXY-SERVER",
		"--proxy-pac-url=http://127.0.0.1:9000/pac",
		"--PROXY-PAC-URL",
		"http://127.0.0.1:9001/pac",
		"--proxy-auto-detect",
		"--proxy-server=http://127.0.0.1:8080",
		"--remote-debugging-port=9222",
		"--remote-debugging-address",
		"0.0.0.0",
		"--remote-debugging-pipe",
		"--remote-allow-origins=*",
		"--user-data-dir=/tmp/hack",
		"--restore-last-session",
		"--disable-sync",
	}

	got := SanitizeManagedLaunchArgs(raw)
	want := []string{"--fingerprint=12345", "--lang=en-US", "--disable-sync"}
	if len(got) != len(want) {
		t.Fatalf("SanitizeManagedLaunchArgs = %#v, want %#v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("SanitizeManagedLaunchArgs[%d] = %q, want %q (full=%#v)", i, got[i], want[i], got)
		}
	}
}

func TestCreateAndUpdateSanitizeFingerprintAndLaunchArgs(t *testing.T) {
	manager := NewManager(&config.Config{}, t.TempDir())
	manager.Config.Browser.DefaultFingerprintArgs = []string{
		"--fingerprint-brand=Chrome",
		"--fingerprint-platform=windows",
		"--no-proxy-server",
		"--remote-debugging-port=9222",
	}

	createdDefault, err := manager.Create(ProfileInput{
		ProfileName: "default-sanitized",
		ProxyConfig: "direct://",
		LaunchArgs: []string{
			"--proxy-pac-url",
			"http://evil.local/proxy.pac",
			"--proxy-auto-detect",
			"--disable-gpu",
		},
	})
	if err != nil {
		t.Fatalf("Create(default) error: %v", err)
	}
	assertStringSliceNotContains(t, createdDefault.FingerprintArgs, "--no-proxy-server")
	assertStringSliceNotContains(t, createdDefault.FingerprintArgs, "--remote-debugging-port=9222")
	assertStringSliceContains(t, createdDefault.FingerprintArgs, "--fingerprint-brand=Chrome")
	assertStringSliceNotContains(t, createdDefault.LaunchArgs, "--proxy-pac-url")
	assertStringSliceNotContains(t, createdDefault.LaunchArgs, "http://evil.local/proxy.pac")
	assertStringSliceNotContains(t, createdDefault.LaunchArgs, "--proxy-auto-detect")
	assertStringSliceContains(t, createdDefault.LaunchArgs, "--disable-gpu")

	createdExplicit, err := manager.Create(ProfileInput{
		ProfileName: "explicit-sanitized",
		ProxyConfig: "direct://",
		FingerprintArgs: []string{
			"--fingerprint=777",
			"--no-proxy-server",
			"--proxy-pac-url",
			"http://evil.local/a.pac",
			"--proxy-auto-detect",
			"--remote-allow-origins=*",
		},
		LaunchArgs: []string{
			"--remote-debugging-port=9222",
			"--window-size=1280,720",
		},
	})
	if err != nil {
		t.Fatalf("Create(explicit) error: %v", err)
	}
	for _, forbidden := range []string{"--no-proxy-server", "--proxy-pac-url", "http://evil.local/a.pac", "--proxy-auto-detect", "--remote-allow-origins=*"} {
		assertStringSliceNotContains(t, createdExplicit.FingerprintArgs, forbidden)
	}
	assertStringSliceContains(t, createdExplicit.FingerprintArgs, "--fingerprint=777")
	assertStringSliceNotContains(t, createdExplicit.LaunchArgs, "--remote-debugging-port=9222")
	assertStringSliceContains(t, createdExplicit.LaunchArgs, "--window-size=1280,720")

	updated, err := manager.Update(createdExplicit.ProfileId, ProfileInput{
		ProfileName: "updated-sanitized",
		UserDataDir: createdExplicit.UserDataDir,
		ProxyConfig: "direct://",
		FingerprintArgs: []string{
			"--fingerprint=888",
			"--proxy-pac-url=http://evil.local/b.pac",
			"--no-proxy-server",
		},
		LaunchArgs: []string{
			"--proxy-auto-detect",
			"--remote-debugging-pipe",
			"--mute-audio",
		},
	})
	if err != nil {
		t.Fatalf("Update error: %v", err)
	}
	assertStringSliceNotContains(t, updated.FingerprintArgs, "--proxy-pac-url=http://evil.local/b.pac")
	assertStringSliceNotContains(t, updated.FingerprintArgs, "--no-proxy-server")
	assertStringSliceContains(t, updated.FingerprintArgs, "--fingerprint=888")
	assertStringSliceNotContains(t, updated.LaunchArgs, "--proxy-auto-detect")
	assertStringSliceNotContains(t, updated.LaunchArgs, "--remote-debugging-pipe")
	assertStringSliceContains(t, updated.LaunchArgs, "--mute-audio")
}

func TestCreateReadsDefaultFingerprintArgsUnderConfigLockWithoutRace(t *testing.T) {
	manager := NewManager(&config.Config{}, t.TempDir())
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		for i := 0; i < 30; i++ {
			unlock := config.LockConfigWrite()
			manager.Config.Browser.DefaultFingerprintArgs = []string{"--fingerprint-brand=Chrome", "--fingerprint-platform=windows"}
			unlock()
		}
	}()
	go func() {
		defer wg.Done()
		for i := 0; i < 30; i++ {
			if _, err := manager.Create(ProfileInput{ProfileName: "concurrent", ProxyConfig: "direct://"}); err != nil {
				t.Errorf("Create error: %v", err)
				return
			}
		}
	}()
	wg.Wait()
}
