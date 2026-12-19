package backend

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestNormalizeBrowserLanguageArgsCompletesAcceptLanguage(t *testing.T) {
	args := normalizeBrowserLanguageArgs([]string{"--fingerprint-brand=Chrome", "--lang=ja-JP"})
	if got := browserArgValue(args, browserAcceptLangArg); got != "ja-JP,ja" {
		t.Fatalf("accept language = %q, want %q", got, "ja-JP,ja")
	}
	if got := browserArgValue(args, browserLangArg); got != "ja-JP" {
		t.Fatalf("lang = %q, want %q", got, "ja-JP")
	}
}

func TestNormalizeBrowserLanguageArgsInfersLang(t *testing.T) {
	args := normalizeBrowserLanguageArgs([]string{"--accept-lang=en-US,en"})
	if got := browserArgValue(args, browserLangArg); got != "en-US" {
		t.Fatalf("lang = %q, want %q", got, "en-US")
	}
}

func TestWriteBrowserLanguagePreferences(t *testing.T) {
	root := t.TempDir()
	prefsDir := filepath.Join(root, "Default")
	if err := os.MkdirAll(prefsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	localStateNull := filepath.Join(root, "Local State")
	if err := os.WriteFile(localStateNull, []byte("null"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(prefsDir, "Preferences"), []byte("null"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := writeBrowserLanguagePreferences(root, []string{"--lang=en-US", "--timezone=America/New_York"}); err != nil {
		t.Fatalf("writeBrowserLanguagePreferences should tolerate JSON null without panic: %v", err)
	}
	if err := os.WriteFile(filepath.Join(prefsDir, "Preferences"), []byte(`{"profile":{"name":"Default"}}`), 0o644); err != nil {
		t.Fatal(err)
	}

	err := writeBrowserLanguagePreferences(root, []string{"--lang=zh-CN", "--timezone=Asia/Shanghai"})
	if err != nil {
		t.Fatal(err)
	}

	data, err := os.ReadFile(filepath.Join(prefsDir, "Preferences"))
	if err != nil {
		t.Fatal(err)
	}
	var prefs map[string]interface{}
	if err := json.Unmarshal(data, &prefs); err != nil {
		t.Fatal(err)
	}
	intl, ok := prefs["intl"].(map[string]interface{})
	if !ok {
		t.Fatalf("intl missing: %#v", prefs)
	}
	want := map[string]interface{}{
		"accept_languages":   "zh-CN,zh",
		"selected_languages": "zh-CN,zh",
	}
	for key, value := range want {
		if !reflect.DeepEqual(intl[key], value) {
			t.Fatalf("intl[%s] = %#v, want %#v", key, intl[key], value)
		}
	}
	spellcheck, ok := prefs["spellcheck"].(map[string]interface{})
	if !ok {
		t.Fatalf("spellcheck missing: %#v", prefs)
	}
	if !reflect.DeepEqual(spellcheck["dictionaries"], []interface{}{"zh-CN"}) {
		t.Fatalf("spellcheck.dictionaries = %#v, want [zh-CN]", spellcheck["dictionaries"])
	}
	webkit, ok := prefs["webkit"].(map[string]interface{})
	if !ok {
		t.Fatalf("webkit missing: %#v", prefs)
	}
	webprefs, ok := webkit["webprefs"].(map[string]interface{})
	if !ok {
		t.Fatalf("webkit.webprefs missing: %#v", webkit)
	}
	if got := webprefs["default_encoding"]; got != browserDefaultEncoding {
		t.Fatalf("default_encoding = %#v, want %#v", got, browserDefaultEncoding)
	}
	if _, ok := prefs["profile"].(map[string]interface{}); !ok {
		t.Fatalf("existing preferences were not preserved: %#v", prefs)
	}

	localStateData, err := os.ReadFile(filepath.Join(root, "Local State"))
	if err != nil {
		t.Fatalf("read Local State: %v", err)
	}
	var localState map[string]interface{}
	if err := json.Unmarshal(localStateData, &localState); err != nil {
		t.Fatalf("unmarshal Local State: %v", err)
	}
	localIntl, ok := localState["intl"].(map[string]interface{})
	if !ok || localIntl["app_locale"] != "zh-CN" {
		t.Fatalf("Local State intl.app_locale = %#v, want zh-CN", localState["intl"])
	}
	if localState["variations_country"] != "cn" {
		t.Fatalf("Local State variations_country = %#v, want cn", localState["variations_country"])
	}
}

func TestWriteBrowserLanguagePreferencesTimezoneFallbackCountry(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "Local State"), []byte(`{"browser":{"enabled_labs_experiments":[]}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := writeBrowserLanguagePreferences(root, []string{"--timezone=America/Los_Angeles"}); err != nil {
		t.Fatal(err)
	}
	localStateData, err := os.ReadFile(filepath.Join(root, "Local State"))
	if err != nil {
		t.Fatal(err)
	}
	var localState map[string]interface{}
	if err := json.Unmarshal(localStateData, &localState); err != nil {
		t.Fatal(err)
	}
	if localState["variations_country"] != "us" {
		t.Fatalf("variations_country = %#v, want us", localState["variations_country"])
	}
	if _, ok := localState["browser"].(map[string]interface{}); !ok {
		t.Fatalf("existing Local State keys were not preserved: %#v", localState)
	}
}

func TestWriteBrowserLanguagePreferencesWebRTCPolicy(t *testing.T) {
	t.Run("disable-non-proxied-udp writes webrtc policy and preserves existing keys", func(t *testing.T) {
		root := t.TempDir()
		prefsDir := filepath.Join(root, "Default")
		if err := os.MkdirAll(prefsDir, 0o755); err != nil {
			t.Fatal(err)
		}
		initial := `{"profile":{"name":"US"},"webrtc":{"multiple_routes_enabled":false}}`
		if err := os.WriteFile(filepath.Join(prefsDir, "Preferences"), []byte(initial), 0o644); err != nil {
			t.Fatal(err)
		}

		if err := writeBrowserLanguagePreferences(root, []string{"--disable-non-proxied-udp"}); err != nil {
			t.Fatalf("writeBrowserLanguagePreferences failed: %v", err)
		}

		prefs := readTestPreferencesMap(t, filepath.Join(prefsDir, "Preferences"))
		if _, ok := prefs["profile"].(map[string]interface{}); !ok {
			t.Fatalf("profile key lost: %#v", prefs)
		}
		if _, ok := prefs["intl"]; ok {
			t.Fatalf("intl should not be written without language args: %#v", prefs["intl"])
		}
		webrtc, ok := prefs["webrtc"].(map[string]interface{})
		if !ok {
			t.Fatalf("webrtc missing: %#v", prefs)
		}
		if webrtc["ip_handling_policy"] != "disable_non_proxied_udp" {
			t.Fatalf("ip_handling_policy = %#v, want disable_non_proxied_udp", webrtc["ip_handling_policy"])
		}
		if webrtc["multiple_routes_enabled"] != false {
			t.Fatalf("sibling webrtc key lost: %#v", webrtc)
		}
	})

	t.Run("only disable-non-proxied-udp without lang creates Preferences", func(t *testing.T) {
		root := t.TempDir()
		if err := writeBrowserLanguagePreferences(root, []string{"--disable-non-proxied-udp"}); err != nil {
			t.Fatalf("writeBrowserLanguagePreferences failed: %v", err)
		}
		prefs := readTestPreferencesMap(t, filepath.Join(root, "Default", "Preferences"))
		webrtc := prefs["webrtc"].(map[string]interface{})
		if webrtc["ip_handling_policy"] != "disable_non_proxied_udp" {
			t.Fatalf("ip_handling_policy = %#v, want disable_non_proxied_udp", webrtc["ip_handling_policy"])
		}
	})

	t.Run("last wins across force and legacy webrtc policy flags", func(t *testing.T) {
		root := t.TempDir()
		err := writeBrowserLanguagePreferences(root, []string{
			"--disable-non-proxied-udp",
			"--webrtc-ip-handling-policy=default_public_and_private_interfaces",
			"--force-webrtc-ip-handling-policy=default_public_interface_only",
		})
		if err != nil {
			t.Fatalf("writeBrowserLanguagePreferences failed: %v", err)
		}
		prefs := readTestPreferencesMap(t, filepath.Join(root, "Default", "Preferences"))
		webrtc := prefs["webrtc"].(map[string]interface{})
		if webrtc["ip_handling_policy"] != "default_public_interface_only" {
			t.Fatalf("ip_handling_policy = %#v, want default_public_interface_only", webrtc["ip_handling_policy"])
		}

		root2 := t.TempDir()
		err = writeBrowserLanguagePreferences(root2, []string{
			"--disable-non-proxied-udp",
			"--webrtc-ip-handling-policy=default_public_interface_only",
		})
		if err != nil {
			t.Fatalf("writeBrowserLanguagePreferences failed: %v", err)
		}
		prefs2 := readTestPreferencesMap(t, filepath.Join(root2, "Default", "Preferences"))
		webrtc2 := prefs2["webrtc"].(map[string]interface{})
		if webrtc2["ip_handling_policy"] != "default_public_interface_only" {
			t.Fatalf("ip_handling_policy = %#v, want default_public_interface_only", webrtc2["ip_handling_policy"])
		}
	})

	t.Run("aliasmode fingerprint-webrtc-udp block and proxy", func(t *testing.T) {
		root := t.TempDir()
		if err := writeBrowserLanguagePreferences(root, []string{"--fingerprint-webrtc-udp=block"}); err != nil {
			t.Fatalf("writeBrowserLanguagePreferences failed: %v", err)
		}
		prefs := readTestPreferencesMap(t, filepath.Join(root, "Default", "Preferences"))
		webrtc := prefs["webrtc"].(map[string]interface{})
		if webrtc["ip_handling_policy"] != "disable_non_proxied_udp" {
			t.Fatalf("ip_handling_policy = %#v, want disable_non_proxied_udp", webrtc["ip_handling_policy"])
		}

		rootProxy := t.TempDir()
		if err := writeBrowserLanguagePreferences(rootProxy, []string{
			"--disable-non-proxied-udp",
			"--fingerprint-webrtc-udp=proxy",
		}); err != nil {
			t.Fatalf("writeBrowserLanguagePreferences failed: %v", err)
		}
		prefsProxy := readTestPreferencesMap(t, filepath.Join(rootProxy, "Default", "Preferences"))
		webrtcProxy := prefsProxy["webrtc"].(map[string]interface{})
		if webrtcProxy["ip_handling_policy"] != "disable_non_proxied_udp" {
			t.Fatalf("ip_handling_policy = %#v, want disable_non_proxied_udp kept on proxy", webrtcProxy["ip_handling_policy"])
		}
	})

	t.Run("empty args or empty fingerprint-locale do not create missing Preferences", func(t *testing.T) {
		for _, args := range [][]string{nil, {}, {"--fingerprint-locale="}} {
			root := t.TempDir()
			if err := writeBrowserLanguagePreferences(root, args); err != nil {
				t.Fatalf("writeBrowserLanguagePreferences(%v) failed: %v", args, err)
			}
			if _, err := os.Stat(filepath.Join(root, "Default", "Preferences")); !os.IsNotExist(err) {
				t.Fatalf("expected Preferences not to be created for args %v", args)
			}
		}
	})

	t.Run("stale webrtc ip_handling_policy cleanup when cleared", func(t *testing.T) {
		// Case A: cleared without lang, sibling keys in profile & webrtc preserved
		rootA := t.TempDir()
		prefsDirA := filepath.Join(rootA, "Default")
		if err := os.MkdirAll(prefsDirA, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(prefsDirA, "Preferences"), []byte(`{"profile":{"name":"Default"},"webrtc":{"ip_handling_policy":"disable_non_proxied_udp","keep":true}}`), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := writeBrowserLanguagePreferences(rootA, []string{"--disable-non-proxied-udp", "--fingerprint-webrtc-udp=direct"}); err != nil {
			t.Fatalf("writeBrowserLanguagePreferences failed: %v", err)
		}
		prefsA := readTestPreferencesMap(t, filepath.Join(prefsDirA, "Preferences"))
		if _, ok := prefsA["profile"].(map[string]interface{}); !ok {
			t.Fatalf("profile key lost: %#v", prefsA)
		}
		webrtcA, ok := prefsA["webrtc"].(map[string]interface{})
		if !ok {
			t.Fatalf("webrtc sibling key lost: %#v", prefsA)
		}
		if _, hasPolicy := webrtcA["ip_handling_policy"]; hasPolicy {
			t.Fatalf("stale ip_handling_policy was not deleted: %#v", webrtcA)
		}
		if webrtcA["keep"] != true {
			t.Fatalf("webrtc sibling key keep lost: %#v", webrtcA)
		}

		// Case B: cleared without lang and empty webrtc map deleted
		rootB := t.TempDir()
		prefsDirB := filepath.Join(rootB, "Default")
		if err := os.MkdirAll(prefsDirB, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(prefsDirB, "Preferences"), []byte(`{"profile":{"name":"Default"},"webrtc":{"ip_handling_policy":"disable_non_proxied_udp"}}`), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := writeBrowserLanguagePreferences(rootB, nil); err != nil {
			t.Fatalf("writeBrowserLanguagePreferences failed: %v", err)
		}
		prefsB := readTestPreferencesMap(t, filepath.Join(prefsDirB, "Preferences"))
		if _, ok := prefsB["webrtc"]; ok {
			t.Fatalf("empty webrtc key should be deleted: %#v", prefsB)
		}

		// Case C: cleared with --lang present
		rootC := t.TempDir()
		prefsDirC := filepath.Join(rootC, "Default")
		if err := os.MkdirAll(prefsDirC, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(prefsDirC, "Preferences"), []byte(`{"profile":{"name":"Default"},"webrtc":{"ip_handling_policy":"disable_non_proxied_udp"}}`), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := writeBrowserLanguagePreferences(rootC, []string{"--lang=en-US", "--fingerprint-webrtc-udp=allow"}); err != nil {
			t.Fatalf("writeBrowserLanguagePreferences failed: %v", err)
		}
		prefsC := readTestPreferencesMap(t, filepath.Join(prefsDirC, "Preferences"))
		if _, ok := prefsC["webrtc"]; ok {
			t.Fatalf("empty webrtc key should be deleted when cleared with lang: %#v", prefsC)
		}
		intlC := prefsC["intl"].(map[string]interface{})
		if intlC["accept_languages"] != "en-US,en" {
			t.Fatalf("intl.accept_languages = %#v, want en-US,en", intlC["accept_languages"])
		}
	})
}

func readTestPreferencesMap(t *testing.T, path string) map[string]interface{} {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	var out map[string]interface{}
	if err := json.Unmarshal(data, &out); err != nil {
		t.Fatalf("unmarshal %s: %v", path, err)
	}
	return out
}
