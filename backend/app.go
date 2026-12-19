package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/database"
	"ant-chrome/backend/internal/logger"
	"ant-chrome/backend/internal/proxy"
	"context"
	"strings"
	"sync"
)

type quitMode uint8

const (
	quitModeFull quitMode = iota
	quitModeAppOnly
)

// App 应用结构体
type App struct {
	ctx                         context.Context
	config                      *config.Config
	db                          *database.DB
	interceptor                 *logger.MethodInterceptor
	browserMgr                  *browser.Manager
	mihomoMgr                   *proxy.MihomoManager
	speedScheduler              *browser.ProxySpeedScheduler
	backupScheduler             *backupScheduler
	proxySourceRefreshScheduler *proxySourceRefreshScheduler
	appRoot                     string
	version                     string

	forceQuit              bool
	quitMode               quitMode
	quitMu                 sync.RWMutex
	runtimeMu              sync.RWMutex
	runtimeStopped         bool
	backgroundTaskCtx      context.Context
	backgroundTaskCancel   context.CancelFunc
	backgroundTasks        sync.WaitGroup
	backgroundTasksBlocked bool
	maintenanceMu          sync.Mutex
	bridgeMu               sync.Mutex
	proxySourceIgnoredMu   sync.Mutex
	// proxySourceRefreshMu 串行化订阅刷新的"读池 → 合并 → 全量保存"过程。
	proxySourceRefreshMu sync.Mutex
	profileOpMu          sync.Mutex
	profileOpLocks       map[string]*sync.Mutex
	// instanceGate 实例并发启动闸门（安全控制），见 app_instance_launch_gate.go。
	instanceGate                  *instanceLaunchGate
	instanceGateOnce              sync.Once
	profileBridgeRefs             map[string]profileProxyBridgeRef
	profileWindowMarkersMu        sync.Mutex
	profileWindowMarkers          map[string]*profileWindowMarker
	browserProcessMonitors        map[string]*browserProcessMonitor
	runningBrowserBinaries        map[string]string
	backupLocalConfigPathOverride string
	externalURLMu                 sync.Mutex
	pendingExternalURLs           []string
	stopServicesOnce              sync.Once
	finalizeOnce                  sync.Once
}

// NewApp 创建新的应用实例
func NewApp(appRoot string, appVersion ...string) *App {
	version := ""
	if len(appVersion) > 0 {
		version = strings.TrimSpace(appVersion[0])
	}
	return &App{
		appRoot:                strings.TrimSpace(appRoot),
		version:                version,
		profileBridgeRefs:      make(map[string]profileProxyBridgeRef),
		profileWindowMarkers:   make(map[string]*profileWindowMarker),
		browserProcessMonitors: make(map[string]*browserProcessMonitor),
		runningBrowserBinaries: make(map[string]string),
		profileOpLocks:         make(map[string]*sync.Mutex),
	}
}

// lockProfileOp 按实例 ID 串行化启停等生命周期操作，避免并发启停同一实例，同时允许不同实例并行启动。
func (a *App) lockProfileOp(profileId string) func() {
	if a == nil {
		return func() {}
	}
	a.profileOpMu.Lock()
	if a.profileOpLocks == nil {
		a.profileOpLocks = make(map[string]*sync.Mutex)
	}
	mu, ok := a.profileOpLocks[profileId]
	if !ok {
		mu = &sync.Mutex{}
		a.profileOpLocks[profileId] = mu
	}
	a.profileOpMu.Unlock()

	mu.Lock()
	return mu.Unlock
}

func (a *App) appName() string {
	if a.config != nil {
		if name := strings.TrimSpace(a.config.App.Name); name != "" {
			return name
		}
	}
	return "Ant Browser"
}

func (a *App) appVersion() string {
	version := strings.TrimSpace(a.version)
	if version == "" {
		return "unknown"
	}
	return version
}
