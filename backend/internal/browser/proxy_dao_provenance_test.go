package browser

import (
	"path/filepath"
	"testing"

	"ant-chrome/backend/internal/database"
)

func TestProxySpeedResultProvenancePersists(t *testing.T) {
	db, err := database.NewDB(filepath.Join(t.TempDir(), "proxy.db"))
	if err != nil {
		t.Fatalf("NewDB returned error: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(); err != nil {
		t.Fatalf("Migrate returned error: %v", err)
	}

	dao := NewSQLiteProxyDAO(db.GetConn())
	if err := dao.Upsert(Proxy{ProxyId: "proxy-1", ProxyName: "proxy", ProxyConfig: "http://127.0.0.1:8080"}); err != nil {
		t.Fatalf("Upsert returned error: %v", err)
	}
	if err := dao.UpdateSpeedResultWithProvenance("proxy-1", true, 35, "2026-10-17T12:00:00Z", "native", "xray", "fingerprint"); err != nil {
		t.Fatalf("UpdateSpeedResultWithProvenance returned error: %v", err)
	}

	proxies, err := dao.List()
	if err != nil {
		t.Fatalf("List returned error: %v", err)
	}
	if len(proxies) != 1 || proxies[0].LastTestFingerprint != "fingerprint" || proxies[0].LastTestEngine != "native" {
		t.Fatalf("persisted speed provenance = %#v", proxies)
	}
}

func TestSQLiteProxyDAOReplaceAllReplacesTheWholeList(t *testing.T) {
	db, err := database.NewDB(filepath.Join(t.TempDir(), "replace-all.db"))
	if err != nil {
		t.Fatalf("NewDB returned error: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(); err != nil {
		t.Fatalf("Migrate returned error: %v", err)
	}

	dao := NewSQLiteProxyDAO(db.GetConn())
	if err := dao.Upsert(Proxy{ProxyId: "old", ProxyName: "Old", ProxyConfig: "http://old:8080"}); err != nil {
		t.Fatalf("Upsert returned error: %v", err)
	}
	if err := dao.ReplaceAll([]Proxy{{ProxyId: "new", ProxyName: "New", ProxyConfig: "http://new:8080"}}); err != nil {
		t.Fatalf("ReplaceAll returned error: %v", err)
	}
	proxies, err := dao.List()
	if err != nil {
		t.Fatalf("List returned error: %v", err)
	}
	if len(proxies) != 1 || proxies[0].ProxyId != "new" {
		t.Fatalf("proxies after ReplaceAll = %#v, want new only", proxies)
	}
}

func TestSQLiteProxyDAOReplaceAllKeepsSpeedResults(t *testing.T) {
	db, err := database.NewDB(filepath.Join(t.TempDir(), "replace-all-speed.db"))
	if err != nil {
		t.Fatalf("NewDB returned error: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(); err != nil {
		t.Fatalf("Migrate returned error: %v", err)
	}

	dao := NewSQLiteProxyDAO(db.GetConn())
	if err := dao.Upsert(Proxy{ProxyId: "keep", ProxyName: "Keep", ProxyConfig: "http://keep:8080"}); err != nil {
		t.Fatalf("Upsert returned error: %v", err)
	}
	if err := dao.UpdateSpeedResultWithProvenance("keep", true, 88, "2026-10-24T10:00:00Z", "xray", "", ""); err != nil {
		t.Fatalf("UpdateSpeedResultWithProvenance returned error: %v", err)
	}
	if err := dao.UpdateIPHealthResult("keep", `{"ok":true}`); err != nil {
		t.Fatalf("UpdateIPHealthResult returned error: %v", err)
	}

	if err := dao.ReplaceAll([]Proxy{
		{ProxyId: "keep", ProxyName: "Keep Edited", ProxyConfig: "http://keep:8080"},
		{ProxyId: "fresh", ProxyName: "Fresh", ProxyConfig: "http://fresh:8080"},
	}); err != nil {
		t.Fatalf("ReplaceAll returned error: %v", err)
	}
	proxies, err := dao.List()
	if err != nil {
		t.Fatalf("List returned error: %v", err)
	}
	if len(proxies) != 2 {
		t.Fatalf("proxies after ReplaceAll = %#v, want 2 rows", proxies)
	}
	for _, item := range proxies {
		if item.ProxyId != "keep" {
			continue
		}
		if !item.LastTestOk || item.LastLatencyMs != 88 || item.LastTestedAt != "2026-10-24T10:00:00Z" || item.LastTestEngine != "xray" {
			t.Fatalf("speed result was lost across ReplaceAll when proxy_config unchanged: %#v", item)
		}
		if item.LastIPHealthJSON != `{"ok":true}` {
			t.Fatalf("ip health result was lost across ReplaceAll when proxy_config unchanged: %#v", item)
		}
	}
}

func TestSQLiteProxyDAOReplaceAllResetsHealthWhenConfigChanges(t *testing.T) {
	db, err := database.NewDB(filepath.Join(t.TempDir(), "replace-all-reset.db"))
	if err != nil {
		t.Fatalf("NewDB returned error: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(); err != nil {
		t.Fatalf("Migrate returned error: %v", err)
	}

	dao := NewSQLiteProxyDAO(db.GetConn())
	if err := dao.Upsert(Proxy{ProxyId: "node-1", ProxyName: "Node 1", ProxyConfig: "http://keep:8080"}); err != nil {
		t.Fatalf("Upsert returned error: %v", err)
	}
	if err := dao.UpdateSpeedResultWithProvenance("node-1", true, 88, "2026-10-24T10:00:00Z", "mihomo", "direct", "fp-1"); err != nil {
		t.Fatalf("UpdateSpeedResultWithProvenance returned error: %v", err)
	}
	if err := dao.UpdateIPHealthResult("node-1", `{"ok":true}`); err != nil {
		t.Fatalf("UpdateIPHealthResult returned error: %v", err)
	}

	if err := dao.ReplaceAll([]Proxy{
		{ProxyId: "node-1", ProxyName: "Node 1", ProxyConfig: "http://keep:8081"},
	}); err != nil {
		t.Fatalf("ReplaceAll returned error: %v", err)
	}
	proxies, err := dao.List()
	if err != nil {
		t.Fatalf("List returned error: %v", err)
	}
	if len(proxies) != 1 {
		t.Fatalf("proxies len = %d, want 1", len(proxies))
	}
	got := proxies[0]
	if got.LastLatencyMs != -1 || got.LastTestOk || got.LastTestedAt != "" || got.LastTestEngine != "" || got.LastTestFingerprint != "" || got.LastIPHealthJSON != "" {
		t.Fatalf("expected cached speed and IP health to reset when proxy_config changed, got %#v", got)
	}
}
