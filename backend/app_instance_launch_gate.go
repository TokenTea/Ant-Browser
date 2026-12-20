package backend

import (
	"ant-chrome/backend/internal/config"
	"sync"
	"time"
)

// instanceLaunchGate 实例并发启动闸门（安全控制）：
// limit<=0 时不限制；否则超出"同时运行实例数"的启动请求排队等待，
// 直到有实例停止腾出名额后自动放行。等待期间不持有任何其它锁，
// 停止实例不会被排队阻塞，避免"等名额→但名额只能靠停止释放→停止被锁"的死锁。
//
// 占用计数统计"经本闸门获准启动或已恢复的运行实例"；释放统一挂在
// markProfileStoppedLocked（全部停止路径的总汇：手动停止/状态巡检/备份恢复/关机）。
type instanceLaunchGateEvent struct {
	Name string
	Data map[string]interface{}
}

var launchGateEmitEvent = func(a *App, eventName string, payload map[string]interface{}) {
	a.emitRuntimeEvent(eventName, payload)
}

type instanceLaunchGate struct {
	mu        sync.Mutex
	admitted  map[string]int  // profileId -> 获准占用槽位（恒为 1）
	inFlight  map[string]int  // profileId -> 未完成启动提交/释放的并发尝试数
	running   map[string]bool // profileId -> 是否存在已提交或已保留的运行中实例
	releaseCh chan struct{}   // 关闭以唤醒排队中的启动请求
	waiting   int             // 当前排队中的启动请求数
}

func newLaunchGate() *instanceLaunchGate {
	return &instanceLaunchGate{
		admitted:  map[string]int{},
		inFlight:  map[string]int{},
		running:   map[string]bool{},
		releaseCh: make(chan struct{}),
	}
}

func (g *instanceLaunchGate) occupied() int {
	total := 0
	for _, n := range g.admitted {
		if n > 0 {
			total += n
		}
	}
	return total
}

func (g *instanceLaunchGate) broadcast() {
	close(g.releaseCh)
	g.releaseCh = make(chan struct{})
}

func (g *instanceLaunchGate) release(profileId string) {
	g.mu.Lock()
	delete(g.running, profileId)
	if g.inFlight[profileId] <= 0 {
		delete(g.admitted, profileId)
		g.broadcast()
	}
	g.mu.Unlock()
}

func (g *instanceLaunchGate) releaseInFlight(profileId string) {
	g.mu.Lock()
	if n := g.inFlight[profileId]; n > 1 {
		g.inFlight[profileId] = n - 1
	} else {
		delete(g.inFlight, profileId)
	}
	if g.inFlight[profileId] <= 0 && !g.running[profileId] {
		delete(g.admitted, profileId)
		g.broadcast()
	}
	g.mu.Unlock()
}

func (g *instanceLaunchGate) commitInFlight(profileId string) {
	g.mu.Lock()
	if n := g.inFlight[profileId]; n > 1 {
		g.inFlight[profileId] = n - 1
	} else {
		delete(g.inFlight, profileId)
	}
	g.admitted[profileId] = 1
	g.running[profileId] = true
	g.mu.Unlock()
}

func (g *instanceLaunchGate) retain(profileId string) {
	g.mu.Lock()
	g.admitted[profileId] = 1
	g.running[profileId] = true
	g.mu.Unlock()
}

func (a *App) instanceLaunchLimit() int {
	if a == nil || a.config == nil {
		return 0
	}
	unlock := config.LockConfigWrite()
	limit := a.config.Browser.MaxConcurrentInstances
	unlock()
	if limit <= 0 {
		return 0 // 0/负数 = 不限制
	}
	return limit
}

func (a *App) setInstanceLaunchLimit(limit int) {
	if a == nil || a.config == nil {
		return
	}
	if limit < 0 {
		limit = 0
	}
	unlock := config.LockConfigWrite()
	a.config.Browser.MaxConcurrentInstances = limit
	unlock()
}

func (a *App) launchGate() *instanceLaunchGate {
	a.instanceGateOnce.Do(func() {
		a.instanceGate = newLaunchGate()
	})
	return a.instanceGate
}

// releaseInstanceLaunchSlot 供停止路径调用：实例停止即归还名额并唤醒排队请求。
func (a *App) releaseInstanceLaunchSlot(profileId string) {
	if a == nil || a.instanceGate == nil {
		return
	}
	a.instanceGate.release(profileId)
}

// retainInstanceLaunchSlot 将已在运行的恢复实例计入并发上限。
func (a *App) retainInstanceLaunchSlot(profileId string) {
	if a == nil || profileId == "" || a.instanceLaunchLimit() <= 0 {
		return
	}
	a.launchGate().retain(profileId)
}

func (a *App) reconcileInstanceLaunchSlots() {
	if a == nil || a.browserMgr == nil || a.instanceLaunchLimit() <= 0 {
		return
	}
	a.browserMgr.Mutex.Lock()
	runningIDs := make([]string, 0, len(a.browserMgr.Profiles))
	for profileId, profile := range a.browserMgr.Profiles {
		if profile != nil && profile.Running && profileId != "" {
			runningIDs = append(runningIDs, profileId)
		}
	}
	a.browserMgr.Mutex.Unlock()
	gate := a.launchGate()
	for _, profileId := range runningIDs {
		gate.retain(profileId)
	}
}

// acquireInstanceLaunchSlot 返回名额释放函数。
// queued=true 表示该请求经历 过排队（前端据此提示"已进入启动队列"）。
// 同一实例重复的启动请求不重复占名额（启动逻辑内部会按"已在运行"处理）。
func (a *App) acquireInstanceLaunchSlot(profileId string) (release func(), queued bool) {
	release, _, queued = a.acquireInstanceLaunchSlotWithCommit(profileId)
	return release, queued
}

// acquireInstanceLaunchSlotWithCommit 返回失败回滚释放函数与成功提交函数；
// 同实例并发启动时，两者通过 sync.Once 互斥结算 inFlight 计数，避免先失败方清空仍在启动中的同实例名额。
func (a *App) acquireInstanceLaunchSlotWithCommit(profileId string) (release func(), commit func(), queued bool) {
	gate := a.launchGate()
	noop := func() {}
	queued = false
	newHandle := func() (func(), func()) {
		var once sync.Once
		return func() {
				once.Do(func() {
					gate.releaseInFlight(profileId)
				})
			}, func() {
				once.Do(func() {
					gate.commitInFlight(profileId)
				})
			}
	}
	for {
		limit := a.instanceLaunchLimit()
		if limit <= 0 {
			if queued {
				gate.mu.Lock()
				gate.waiting--
				gate.mu.Unlock()
			}
			return noop, noop, queued
		}
		gate.mu.Lock()
		if gate.admitted[profileId] > 0 {
			gate.inFlight[profileId]++
			if queued {
				gate.waiting--
			}
			gate.mu.Unlock()
			rel, com := newHandle()
			return rel, com, queued
		}
		if gate.occupied() < limit {
			gate.admitted[profileId] = 1
			gate.inFlight[profileId]++
			if queued {
				gate.waiting--
			}
			gate.mu.Unlock()
			if queued {
				launchGateEmitEvent(a, "instance:launch:admitted", map[string]interface{}{
					"profileId": profileId,
					"queued":    true,
				})
			}
			rel, com := newHandle()
			return rel, com, queued
		}
		releaseCh := gate.releaseCh
		if !queued {
			queued = true
			gate.waiting++
			position := gate.waiting
			gate.mu.Unlock()
			launchGateEmitEvent(a, "instance:launch:queued", map[string]interface{}{
				"profileId": profileId,
				"position":  position,
				"limit":     limit,
			})
		} else {
			gate.mu.Unlock()
		}
		select {
		case <-releaseCh:
		case <-time.After(300 * time.Millisecond):
			// 轮询兜底：limit 被调大等外部变化也能及时放行。
		}
	}
}

// finalizeBrowserStartSlot 在 browserMgr.Mutex 下原子确认实例仍处于 Running 并提交闸门名额；
// 若在启动返回后的极短窗口内实例已被停止，则回滚本次 inFlight 占位，避免永久泄漏。
func (a *App) finalizeBrowserStartSlot(profileId string, commit func(), release func()) bool {
	if a == nil || a.browserMgr == nil {
		commit()
		return true
	}
	a.browserMgr.Mutex.Lock()
	profile, ok := a.browserMgr.Profiles[profileId]
	isRunning := ok && profile != nil && profile.Running
	if isRunning {
		commit()
	} else {
		release()
	}
	a.browserMgr.Mutex.Unlock()
	return isRunning
}
