package backend

import (
	"slices"
	"testing"

	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
)

func TestResolveConfiguredStartTargetsUsesDefaultsWhenNotSkipped(t *testing.T) {
	targets := resolveConfiguredStartTargets(nil, []string{"https://example.com"}, false)
	if len(targets) != 1 || targets[0] != "https://example.com" {
		t.Fatalf("targets = %#v, want default startup page", targets)
	}
	if omitted := resolveConfiguredStartTargets(nil, []string{"https://example.com"}, true); len(omitted) != 0 {
		t.Fatalf("omitted targets = %#v, want empty when skipped", omitted)
	}
}

func TestBuildBrowserLaunchArgsAddsRestoreLastSessionWhenEnabled(t *testing.T) {
	args := buildBrowserLaunchArgs("profile-dir", "direct://", nil, nil, nil, nil, nil, true)
	if !slices.Contains(args, "--restore-last-session") {
		t.Fatalf("args = %#v, want --restore-last-session", args)
	}
}

func TestBuildBrowserLaunchArgsOmitsRestoreLastSessionWhenDisabled(t *testing.T) {
	sanitizedProfileArgs, _ := sanitizeManagedLaunchArgs([]string{"--restore-last-session"})
	args := buildBrowserLaunchArgs("profile-dir", "direct://", nil, sanitizedProfileArgs, nil, nil, nil, false)
	if slices.Contains(args, "--restore-last-session") {
		t.Fatalf("args = %#v, want --restore-last-session omitted when disabled", args)
	}
}

func TestProfileRestoreLastSessionOverridesBrowserDefault(t *testing.T) {
	cfg := &config.Config{}
	cfg.Browser.RestoreLastSession = false
	if !profileRestoreLastSession(&browser.Profile{RestoreLastSession: browser.RestoreLastSessionEnabled}, cfg) {
		t.Fatal("enabled profile override should restore session")
	}

	cfg.Browser.RestoreLastSession = true
	if profileRestoreLastSession(&browser.Profile{RestoreLastSession: browser.RestoreLastSessionDisabled}, cfg) {
		t.Fatal("disabled profile override should not restore session")
	}
	if !profileRestoreLastSession(&browser.Profile{RestoreLastSession: browser.RestoreLastSessionFollow}, cfg) {
		t.Fatal("follow profile should use browser default")
	}
}
