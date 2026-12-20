package backend

import (
	"ant-chrome/backend/internal/browser"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"ant-chrome/backend/internal/config"
)

// 安全控制：实例并发启动闸门——超限排队、释放放行、重复请求不占名额、不限制模式。
func TestInstanceLaunchGateLimitsAndQueues(t *testing.T) {
	app := &App{config: &config.Config{}}
	app.config.Browser.MaxConcurrentInstances = 2

	type acquireResult struct {
		release func()
		queued  bool
	}

	release1, queued1 := app.acquireInstanceLaunchSlot("p1")
	if queued1 {
		t.Fatal("名额充足时 p1 不应排队")
	}
	defer release1()
	release2, queued2 := app.acquireInstanceLaunchSlot("p2")
	if queued2 {
		t.Fatal("名额充足时 p2 不应排队")
	}

	granted := make(chan acquireResult, 1)
	go func() {
		release, queued := app.acquireInstanceLaunchSlot("p3")
		granted <- acquireResult{release: release, queued: queued}
	}()
	select {
	case <-granted:
		t.Fatal("超出上限时 p3 不应立即获准")
	case <-time.After(600 * time.Millisecond):
		// 预期：p3 排队等待
	}

	// 同一实例的重复启动请求：不重复占名额、不排队（启动逻辑内部会按"已在运行"处理）
	dupRelease, dupQueued := app.acquireInstanceLaunchSlot("p1")
	if dupQueued {
		t.Fatal("重复请求不应排队")
	}
	dupRelease()

	// 释放一个名额 → 排队中的 p3 自动获准
	release2()
	select {
	case result := <-granted:
		if !result.queued {
			t.Fatal("p3 应经历排队")
		}
		result.release()
	case <-time.After(2 * time.Second):
		t.Fatal("释放名额后 p3 未能获准")
	}

	// 全部释放后可再次获准
	app.releaseInstanceLaunchSlot("p1")
	release4, queued4 := app.acquireInstanceLaunchSlot("p4")
	if queued4 {
		t.Fatal("名额空闲时 p4 不应排队")
	}
	release4()

	// limit<=0 = 不限制
	app.config.Browser.MaxConcurrentInstances = 0
	for i := 0; i < 5; i++ {
		release, queued := app.acquireInstanceLaunchSlot(fmt.Sprintf("x%d", i))
		if queued {
			t.Fatal("不限制模式不应排队")
		}
		defer release()
	}
}

// 负数上限与重复释放的安全兜底。
func TestInstanceLaunchGateGuards(t *testing.T) {
	app := &App{config: &config.Config{}}
	app.config.Browser.MaxConcurrentInstances = -3

	release, queued := app.acquireInstanceLaunchSlot("p1")
	if queued {
		t.Fatal("不限制模式不应排队")
	}
	release()
	release() // 重复释放不应panic/产生负占用

	app.config.Browser.MaxConcurrentInstances = 1
	releaseA, _ := app.acquireInstanceLaunchSlot("pa")
	releaseA()
	releaseA() // 重复释放后应仍可立即获准
	releaseB, queuedB := app.acquireInstanceLaunchSlot("pb")
	if queuedB {
		t.Fatal("重复释放后名额应正常回收")
	}
	releaseB()
}

func TestInstanceLaunchGateAppliesUpdatedLimitToQueuedRequest(t *testing.T) {
	app := &App{config: &config.Config{}}
	app.config.Browser.MaxConcurrentInstances = 1

	releaseFirst, _ := app.acquireInstanceLaunchSlot("first")
	defer releaseFirst()

	type acquireResult struct {
		release func()
		queued  bool
	}
	granted := make(chan acquireResult, 1)
	go func() {
		release, queued := app.acquireInstanceLaunchSlot("second")
		granted <- acquireResult{release: release, queued: queued}
	}()

	select {
	case <-granted:
		t.Fatal("second instance should queue at the original limit")
	case <-time.After(100 * time.Millisecond):
	}

	app.setInstanceLaunchLimit(2)
	select {
	case result := <-granted:
		if !result.queued {
			t.Fatal("second instance should report queued before the limit changed")
		}
		result.release()
	case <-time.After(time.Second):
		t.Fatal("queued instance was not released after raising the limit")
	}
}

func TestInstanceLaunchGateQueuedReadmissionDecrementsWaiting(t *testing.T) {
	app := &App{config: &config.Config{}}
	app.setInstanceLaunchLimit(1)

	releaseFirst, queuedFirst := app.acquireInstanceLaunchSlot("first")
	if queuedFirst {
		t.Fatal("first instance should not queue")
	}
	defer releaseFirst()

	type acquireResult struct {
		release func()
		queued  bool
	}
	granted := make(chan acquireResult, 1)
	go func() {
		release, queued := app.acquireInstanceLaunchSlot("second")
		granted <- acquireResult{release: release, queued: queued}
	}()

	gate := app.launchGate()
	deadline := time.Now().Add(time.Second)
	for {
		gate.mu.Lock()
		waiting := gate.waiting
		gate.mu.Unlock()
		if waiting == 1 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("second instance did not enter waiting queue")
		}
		time.Sleep(10 * time.Millisecond)
	}

	// 模拟排队期间同 profile 被登记为已在运行，随后唤醒排队协程。
	gate.retain("second")
	gate.mu.Lock()
	gate.broadcast()
	gate.mu.Unlock()

	select {
	case result := <-granted:
		if !result.queued {
			t.Fatal("second instance should report queued=true")
		}
		result.release()
	case <-time.After(time.Second):
		t.Fatal("queued re-admission did not wake cleanly")
	}

	gate.mu.Lock()
	waiting := gate.waiting
	gate.mu.Unlock()
	if waiting != 0 {
		t.Fatalf("gate.waiting = %d, want 0 after queued re-admission", waiting)
	}
}

func TestQueuedInstanceStartRejectedAfterRuntimeStops(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.config.Browser.MaxConcurrentInstances = 1
	app.browserMgr = browser.NewManager(app.config, t.TempDir())

	releaseRunning, queued := app.acquireInstanceLaunchSlot("running")
	if queued {
		t.Fatal("首个实例启动不应排队")
	}

	type startResult struct {
		profile *BrowserProfile
		err     error
	}
	started := make(chan startResult, 1)
	go func() {
		profile, err := app.browserInstanceStartInternal("queued", nil, nil, false, false, false, "", "")
		started <- startResult{profile: profile, err: err}
	}()

	gate := app.launchGate()
	deadline := time.Now().Add(time.Second)
	for {
		gate.mu.Lock()
		waiting := gate.waiting
		gate.mu.Unlock()
		if waiting == 1 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("排队启动请求未进入闸门等待")
		}
		time.Sleep(10 * time.Millisecond)
	}

	app.stopRuntimeEvents()
	releaseRunning()

	select {
	case result := <-started:
		if result.profile != nil {
			t.Fatalf("关闭期间排队启动不应返回实例: %#v", result.profile)
		}
		if !errors.Is(result.err, errBrowserStartRuntimeStopped) {
			t.Fatalf("排队启动错误 = %v, want %v", result.err, errBrowserStartRuntimeStopped)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("关闭后排队启动未及时返回")
	}

	gate.mu.Lock()
	occupied := gate.occupied()
	gate.mu.Unlock()
	if occupied != 0 {
		t.Fatalf("关闭后的闸门占用 = %d, want 0", occupied)
	}
}

func TestInstanceLaunchGateConcurrentDuplicateStartSlotIntegrity(t *testing.T) {
	app := NewApp(t.TempDir())
	app.config = config.DefaultConfig()
	app.setInstanceLaunchLimit(1)
	app.browserMgr = browser.NewManager(app.config, t.TempDir())
	p1 := &browser.Profile{ProfileId: "p1", ProfileName: "P1"}
	app.browserMgr.Profiles["p1"] = p1

	// G1 acquires slot for p1; G2 concurrently enters for the same profile p1.
	release1, _, queued1 := app.acquireInstanceLaunchSlotWithCommit("p1")
	if queued1 {
		t.Fatal("G1 should not queue")
	}
	release2, commit2, queued2 := app.acquireInstanceLaunchSlotWithCommit("p1")
	if queued2 {
		t.Fatal("duplicate request G2 for p1 should not queue")
	}

	// G1 fails and releases its in-flight attempt; G2 is still in-flight so p1 must remain occupied.
	release1()
	gate := app.launchGate()
	gate.mu.Lock()
	occupiedAfterG1Fail := gate.occupied()
	gate.mu.Unlock()
	if occupiedAfterG1Fail != 1 {
		t.Fatalf("occupied after G1 failure while G2 in-flight = %d, want 1", occupiedAfterG1Fail)
	}

	// p2 attempts to acquire while MaxConcurrentInstances=1; it MUST queue.
	type acquireResult struct {
		release func()
		queued  bool
	}
	p2Granted := make(chan acquireResult, 1)
	go func() {
		rel, q := app.acquireInstanceLaunchSlot("p2")
		p2Granted <- acquireResult{release: rel, queued: q}
	}()

	select {
	case <-p2Granted:
		t.Fatal("p2 bypassed MaxConcurrentInstances=1 after G1 failed while G2 was starting p1")
	case <-time.After(120 * time.Millisecond):
	}

	// G2 succeeds starting p1 and commits via finalizeBrowserStartSlot.
	app.browserMgr.Mutex.Lock()
	p1.Running = true
	app.browserMgr.Mutex.Unlock()
	if kept := app.finalizeBrowserStartSlot("p1", commit2, release2); !kept {
		t.Fatal("finalizeBrowserStartSlot should keep p1 slot when Running=true")
	}

	select {
	case <-p2Granted:
		t.Fatal("p2 should still queue while p1 is running")
	case <-time.After(120 * time.Millisecond):
	}

	// Already-running reuse (G3 starts p1 again) must keep admitted["p1"]==1.
	release3, commit3, queued3 := app.acquireInstanceLaunchSlotWithCommit("p1")
	if queued3 {
		t.Fatal("already-running reuse G3 for p1 should not queue")
	}
	if kept := app.finalizeBrowserStartSlot("p1", commit3, release3); !kept {
		t.Fatal("finalizeBrowserStartSlot should keep p1 slot on reuse")
	}
	gate.mu.Lock()
	occupiedDuringReuse := gate.occupied()
	gate.mu.Unlock()
	if occupiedDuringReuse != 1 {
		t.Fatalf("occupied during running reuse = %d, want 1", occupiedDuringReuse)
	}

	// Stopping p1 once releases the slot cleanly and wakes queued p2.
	app.browserMgr.Mutex.Lock()
	p1.Running = false
	app.browserMgr.Mutex.Unlock()
	app.releaseInstanceLaunchSlot("p1")

	select {
	case res := <-p2Granted:
		if !res.queued {
			t.Fatal("p2 should report queued=true")
		}
		res.release()
	case <-time.After(2 * time.Second):
		t.Fatal("p2 was not admitted after p1 stopped")
	}

	// Concurrent stress test for -race verification.
	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for iter := 0; iter < 15; iter++ {
				rel, com, _ := app.acquireInstanceLaunchSlotWithCommit("p1")
				if iter%2 == 0 {
					app.browserMgr.Mutex.Lock()
					p1.Running = true
					app.browserMgr.Mutex.Unlock()
					app.finalizeBrowserStartSlot("p1", com, rel)
					app.browserMgr.Mutex.Lock()
					p1.Running = false
					app.browserMgr.Mutex.Unlock()
					app.releaseInstanceLaunchSlot("p1")
				} else {
					rel()
				}
			}
		}()
	}
	wg.Wait()
}

func TestInstanceLaunchGateAdmittedEventOnlyEmittedWhenQueued(t *testing.T) {
	var mu sync.Mutex
	var events []instanceLaunchGateEvent
	prevEmitter := launchGateEmitEvent
	launchGateEmitEvent = func(a *App, eventName string, payload map[string]interface{}) {
		mu.Lock()
		events = append(events, instanceLaunchGateEvent{Name: eventName, Data: payload})
		mu.Unlock()
	}
	t.Cleanup(func() {
		launchGateEmitEvent = prevEmitter
	})

	app := &App{config: &config.Config{}}
	app.config.Browser.MaxConcurrentInstances = 1

	// 直接启动（不排队）不应触发 instance:launch:admitted
	rel1, q1 := app.acquireInstanceLaunchSlot("p1")
	if q1 {
		t.Fatal("p1 should not queue")
	}

	mu.Lock()
	for _, ev := range events {
		if ev.Name == "instance:launch:admitted" {
			mu.Unlock()
			t.Fatalf("unexpected instance:launch:admitted on direct non-queued launch: %+v", ev)
		}
	}
	mu.Unlock()

	done := make(chan bool, 1)
	go func() {
		rel2, q2 := app.acquireInstanceLaunchSlot("p2")
		rel2()
		done <- q2
	}()

	// 等待 p2 进入队列并触发 queued 事件
	deadline := time.Now().Add(2 * time.Second)
	for {
		mu.Lock()
		queuedSeen := false
		for _, ev := range events {
			if ev.Name == "instance:launch:queued" && ev.Data["profileId"] == "p2" {
				queuedSeen = true
				break
			}
		}
		mu.Unlock()
		if queuedSeen {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("p2 did not emit instance:launch:queued")
		}
		time.Sleep(10 * time.Millisecond)
	}

	rel1()
	select {
	case q2 := <-done:
		if !q2 {
			t.Fatal("p2 should report queued=true")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("p2 was not admitted after p1 released")
	}

	mu.Lock()
	defer mu.Unlock()
	admittedCount := 0
	for _, ev := range events {
		if ev.Name == "instance:launch:admitted" {
			admittedCount++
			if ev.Data["profileId"] != "p2" || ev.Data["queued"] != true {
				t.Fatalf("unexpected admitted payload: %+v", ev.Data)
			}
		}
	}
	if admittedCount != 1 {
		t.Fatalf("instance:launch:admitted count = %d, want 1", admittedCount)
	}
}

func TestInstanceLaunchGateConcurrentEventsAndLimitEnforcement(t *testing.T) {
	var mu sync.Mutex
	var events []instanceLaunchGateEvent
	prevEmitter := launchGateEmitEvent
	launchGateEmitEvent = func(a *App, eventName string, payload map[string]interface{}) {
		mu.Lock()
		events = append(events, instanceLaunchGateEvent{Name: eventName, Data: payload})
		mu.Unlock()
	}
	t.Cleanup(func() {
		launchGateEmitEvent = prevEmitter
	})

	app := &App{config: &config.Config{}}
	app.config.Browser.MaxConcurrentInstances = 2
	gate := app.launchGate()

	const total = 10
	var activeMu sync.Mutex
	active := 0
	maxActive := 0
	var wg sync.WaitGroup
	for i := 0; i < total; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			id := fmt.Sprintf("conc-p%d", idx)
			rel, com, _ := app.acquireInstanceLaunchSlotWithCommit(id)
			activeMu.Lock()
			active++
			if active > maxActive {
				maxActive = active
			}
			activeMu.Unlock()

			com()
			time.Sleep(25 * time.Millisecond)

			activeMu.Lock()
			active--
			activeMu.Unlock()
			rel()
			app.releaseInstanceLaunchSlot(id)
		}(i)
	}
	wg.Wait()

	if maxActive > 2 {
		t.Fatalf("max concurrent admitted = %d, want <= 2", maxActive)
	}
	gate.mu.Lock()
	occupied := gate.occupied()
	waiting := gate.waiting
	gate.mu.Unlock()
	if occupied != 0 || waiting != 0 {
		t.Fatalf("gate leaked state after all releases: occupied=%d waiting=%d", occupied, waiting)
	}

	mu.Lock()
	defer mu.Unlock()
	queuedIDs := make(map[string]int)
	admittedIDs := make(map[string]int)
	for _, ev := range events {
		pid, _ := ev.Data["profileId"].(string)
		switch ev.Name {
		case "instance:launch:queued":
			queuedIDs[pid]++
		case "instance:launch:admitted":
			admittedIDs[pid]++
			if ev.Data["queued"] != true {
				t.Fatalf("admitted event missing queued=true: %+v", ev.Data)
			}
		}
	}
	if len(admittedIDs) != len(queuedIDs) {
		t.Fatalf("admitted event count (%d) != queued event count (%d): admitted=%v queued=%v", len(admittedIDs), len(queuedIDs), admittedIDs, queuedIDs)
	}
	for pid := range admittedIDs {
		if queuedIDs[pid] != 1 || admittedIDs[pid] != 1 {
			t.Fatalf("profile %s event counts: queued=%d admitted=%d, want 1/1", pid, queuedIDs[pid], admittedIDs[pid])
		}
	}
	if len(queuedIDs) != total-2 {
		t.Fatalf("expected %d queued profiles, got %d (queued=%v)", total-2, len(queuedIDs), queuedIDs)
	}
}
