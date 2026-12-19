package browser

import (
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/database"
	"fmt"
	"path/filepath"
	"sync"
	"testing"
)

func TestCoreStoreConcurrentRaceFreeFileMode(t *testing.T) {
	cfg := config.DefaultConfig()
	cfg.Browser.Cores = []config.BrowserCore{
		{CoreId: "core-0", CoreName: "Core 0", CorePath: "chrome/core-0", IsDefault: true},
	}
	mgr := NewManager(cfg, t.TempDir())

	var wg sync.WaitGroup
	for g := 0; g < 6; g++ {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			for i := 0; i < 15; i++ {
				id := fmt.Sprintf("core-%d-%d", worker, i%3)
				_ = mgr.SaveCore(CoreInput{
					CoreId:    id,
					CoreName:  "Worker Core",
					CorePath:  "chrome/" + id,
					IsDefault: i%5 == 0,
				})
				cores := mgr.ListCores()
				for _, c := range cores {
					_ = c.CoreName
				}
				_, _ = mgr.GetCore(id)
				_, _ = mgr.GetDefaultCore()
				_ = mgr.SetDefaultCore("core-0")
				_ = mgr.ResolveUserDataDir(&Profile{ProfileId: "p-dir", UserDataDir: "p-dir"})
				if i%5 == 0 {
					_ = cfg.Save(filepath.Join(mgr.AppRoot, "config.yaml"))
				}
				if i%4 == 0 {
					_ = mgr.DeleteCore(id)
				}
				if i%6 == 0 {
					_, _ = mgr.Create(ProfileInput{
						ProfileName: fmt.Sprintf("p-%d-%d", worker, i),
						CoreId:      "core-0",
					})
				}
			}
		}(g)
	}
	wg.Wait()
}

func TestCoreStoreConcurrentRaceFreeSQLiteMode(t *testing.T) {
	db, err := database.NewDB(filepath.Join(t.TempDir(), "core-store-race.db"))
	if err != nil {
		t.Fatalf("NewDB failed: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(); err != nil {
		t.Fatalf("Migrate failed: %v", err)
	}

	cfg := config.DefaultConfig()
	mgr := NewManager(cfg, t.TempDir())
	mgr.CoreDAO = NewSQLiteCoreDAO(db.GetConn())
	mgr.ProfileDAO = NewSQLiteProfileDAO(db.GetConn())
	if err := mgr.SaveCore(CoreInput{
		CoreId:    "core-seed",
		CoreName:  "Seed Core",
		CorePath:  "chrome/seed",
		IsDefault: true,
	}); err != nil {
		t.Fatalf("seed SaveCore failed: %v", err)
	}

	var wg sync.WaitGroup
	for g := 0; g < 6; g++ {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			for i := 0; i < 15; i++ {
				id := fmt.Sprintf("sql-core-%d-%d", worker, i%3)
				_ = mgr.SaveCore(CoreInput{
					CoreId:    id,
					CoreName:  "SQLite Core",
					CorePath:  "chrome/" + id,
					IsDefault: i%5 == 0,
				})
				_ = mgr.ListCores()
				_ = mgr.GetCoresExtendedInfo()
				_ = mgr.SetDefaultCore("core-seed")
				_ = mgr.ResolveUserDataDir(&Profile{ProfileId: "p-dir", UserDataDir: "p-dir"})
				mgr.syncCoresFromDAO()
				if i%5 == 0 {
					_ = cfg.Save(filepath.Join(mgr.AppRoot, "config.yaml"))
				}
				if i%4 == 0 {
					_ = mgr.DeleteCore(id)
				}
				if i%6 == 0 {
					_, _ = mgr.Create(ProfileInput{
						ProfileName: fmt.Sprintf("p-%d-%d", worker, i),
						CoreId:      "core-seed",
					})
				}
			}
		}(g)
	}
	wg.Wait()
}
