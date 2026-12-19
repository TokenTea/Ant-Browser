package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"reflect"
	"testing"
)

func TestBrowserProfileBatchSetAndRemoveTagsDoesNotAliasSlices(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.browserMgr = browser.NewManager(app.config, app.appRoot)
	app.browserMgr.Profiles["p1"] = &browser.Profile{ProfileId: "p1", ProfileName: "P1"}
	app.browserMgr.Profiles["p2"] = &browser.Profile{ProfileId: "p2", ProfileName: "P2"}

	if err := app.BrowserProfileBatchSetTags([]string{"p1", "p2"}, []string{"alpha", "beta"}, true); err != nil {
		t.Fatalf("BrowserProfileBatchSetTags failed: %v", err)
	}
	if err := app.BrowserProfileBatchRemoveTags([]string{"p1"}, []string{"alpha"}); err != nil {
		t.Fatalf("BrowserProfileBatchRemoveTags failed: %v", err)
	}

	got1 := app.browserMgr.Profiles["p1"].Tags
	got2 := app.browserMgr.Profiles["p2"].Tags
	if !reflect.DeepEqual(got1, []string{"beta"}) {
		t.Fatalf("p1 tags = %v, want [beta]", got1)
	}
	if !reflect.DeepEqual(got2, []string{"alpha", "beta"}) {
		t.Fatalf("p2 tags mutated by alias: %v, want [alpha beta]", got2)
	}
}
