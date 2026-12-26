# LESSONS — 经验库

> 读者是「下一个接手的 Agent」。这里不是错误日志或流水账，只收**踩坑代价高、不读代码看不出来、可跨任务复用**的经验。文档越短，越会被读到。

## 收录门槛与不要写

- **收录（满足任一条才写）**：① 不知道会浪费很久，或导致数据/隔离/进程状态损坏；② 跨进程、跨语言或平台 API 的隐含约束，或“故意如此”的红线设计；③ 可迁移到其他模块的通用方法。
- **不要写**：普通语法/类型/编译错误、代码注释里直接看得到的逻辑、一次性已消除的临时现象。
- **维护**：先查索引，同类合并；条目标注 `原因`、`证据`、`Seen`、`状态`；同一教训在 `docs.policy.toml` 规定的多个不同日期反复出现后，晋升为 `AGENTS.md` 规则或自动检查脚本并标 `状态：promoted`。

## 索引

| # | 主题 | 一句话 |
|---|---|---|
| 1 | Windows 单实例锁偏移 | 写锁文件后读取 IPC 端口必须从实际数据偏移开始，否则次进程唤醒失败 |
| 2 | 插件按启动参数加载 | 禁止向 Chrome `Secure Preferences` 写扩展配置，须经 `--load-extension` 加载并保持数据目录隔离 |
| 3 | Win32 扫描与单 STA COM | 禁止高频拉起 PowerShell/WMI 扫进程；窗口角标与 TaskbarList3 COM 操作须收敛到常驻单 STA Worker |
| 4 | 拆分实例启停全局锁 | 代理桥接、目录准备与关闭等待等慢路径不得长期持有全局 `browserMgr.Mutex` |
| 5 | 指纹内核能力边界 | `fingerprint-chromium` 大版本存在空开关与高版本噪声回归，新增或升级参数前先查能力表 |
| 6 | 备份凭据与发布隔离 | OpenList Token 与 S3 凭据只进用户目录 `backup.local.yaml`，发布 staging 须显式排除 |
| 7 | 148 内核实测雷区与交接防裸连 | 勿默认注入 `--fingerprinting-client-rects-noise`，WebRTC 须走 `--force-webrtc-ip-handling-policy`，运行中交接须带保护参数并复验存活 |
| 8 | 直连运行态与异步自愈边界 | `buildBrowserLaunchArgs` 直连产出 `--no-proxy-server`，异步自愈提前退出须复位 `recovering`，写 JSON 偏好防 `null` 并在清理后原子落盘 |
| 9 | 多锁层级序与内部无锁拆分 | `browser.Manager` 须遵守 `m.Mutex -> coreMu -> configWriteMu` 锁序，不可反向取锁；同模块组合调用须拆分 `*Locked` 内部方法防自死锁 |
| 10 | Wails 事件非空上下文守卫 | 禁止向 `runtime.EventsEmit` 传入 `context.Background()`，须经 `emitRuntimeEvent` 在无 Wails 上下文时安全空返回 |
| 11 | 备份快照与目录去重 | 默认 `data/app.db` 路径下须显式补回 `VACUUM INTO` 快照条目并跳过活库文件 |
| 12 | Wails WebView2 外链路由 | 禁止 `window.open` 与 `target="_blank"`，外链须统一经 `openExternalURL` 打开 |
| 13 | Chromium 加密书签覆盖明文修改 | Chromium 159+ 启动优先解密 `Default\EncryptedBookmarks2`，写入明文 `Bookmarks` 后须同步清理本地旧加密缓存 |
| 14 | Windows 端口排除段、Mihomo 冷启动与 Go 1.26 SendFile 竞态 | 端口分配须避开独立 TCP/UDP 排除段；Mihomo 冷启动 `/version` 先于 `/proxies` 就绪须轮询；向 `net/http` 传 `*os.File` 须用 `PlainReader` 规避 Go 1.26 Windows `poll.SendFile` 竞态 |

---

### 1. Windows 单实例锁读取 IPC 端口不能忽略文件锁偏移

- 原因：Windows 单实例文件锁头部区域存在锁定偏移，次进程若从文件起始位置直接读取激活 IPC 端口会导致唤醒主进程与外部链接路由失效。
- 证据：`internal/singleinstance/single_instance_test.go`。
- Seen：2026-12-10
- 状态：active

### 2. 浏览器扩展禁止写入 `Secure Preferences`

- 原因：直接修改 Chrome `Secure Preferences` 会被浏览器启动校验判定篡改，导致扩展目录被连带删除（表现为装了但看不到）；同时不得附加 `--disable-extensions-except` 误禁用实例原有扩展。
- 证据：`backend/browser_extension_launch_args_test.go`。
- Seen：2026-10-29
- 状态：active

### 3. 进程扫描与窗口角标禁止轮询拉起外部进程

- 原因：频繁拉起 PowerShell/WMI 会造成明显 CPU 与句柄开销；Windows 进程发现须走原生 Win32 快照与 `NtQueryInformationProcess`，`ITaskbarList3` 等 COM 图标操作必须在常驻单 STA 线程中串行执行。
- 证据：`backend/win32_process_windows_test.go`、`backend/instance_window_marker_windows_test.go`。
- Seen：2026-12-12
- 状态：active

### 4. 实例启停慢路径禁止长时间持有全局 `browserMgr.Mutex`

- 原因：将 Mihomo 桥接准备、目录复制、进程关闭等待等耗时 I/O 放进全局互斥锁会导致多实例并发启停与界面状态查询互相阻塞，应拆分临界区并使用按实例串行锁及启动并发闸门。
- 证据：`backend/app_instance_launch_gate_test.go`。
- Seen：2026-12-12
- 状态：active

### 5. 指纹内核参数与版本升级须先核对能力表

- 原因：`fingerprint-chromium` 存在跨版本参数破坏性变更（如 144 移除独立 GPU 参数、148 含未实现空开关、150 出现 Canvas 噪声越界崩溃反馈），依赖空开关会导致宿主隔离产生“假安全”。
- 证据：`backend/fingerprint_capabilities.json`、`docs/product-vision-and-fingerprint-strategy.md`。
- Seen：2026-12-10
- 状态：active

### 6. 备份敏感凭据必须与普通配置和发布产物彻底隔离

- 原因：OpenList Token 与 S3 访问凭据写入普通 `config.yaml` 会随配置导出或误提交泄露，卸载重装时也易丢失；必须统一写入用户配置目录的 `backup.local.yaml`，并在 NSIS 升级迁移与发布 staging 中做专项处理。
- 证据：`backend/app_backup_local_config_test.go`。
- Seen：2026-09-14
- 状态：active

### 7. 148 内核实测雷区与运行中交接防裸连

- 原因：真机实测表明 `--fingerprinting-client-rects-noise` 在 148 内核上与 `--fingerprint` 叠加会将 `getClientRects()` 畸变至 `<0.1px`；Chromium 只识别 `--force-webrtc-ip-handling-policy`（传入 `--webrtc-ip-handling-policy` 会被忽略并经 STUN 泄露真实公网 IP）；运行中实例走 `ProcessSingleton` 交接若不复验存活且不带代理/指纹参数，一旦原进程退出会退化为裸连冷启动。
- 证据：`backend/internal/config/config_defaults.go`、`backend/app_browser_fingerprint_matrix.go`、`backend/app_instance_launch_args.go`、`backend/app_instance_handoff_test.go`。
- Seen：2026-12-13
- 状态：active

### 8. 直连运行态口径、异步自愈复位与 JSON 偏好原子写入

- 原因：① `buildBrowserLaunchArgs` 在直连模式下生成 `--no-proxy-server` 而非 `--proxy-server=direct://`，防关联/状态判定与单测须按真实运行参数核验；② `MihomoManager` 等异步自愈协程所有提前返回路径（含无活跃槽位）必须在锁内复位 `recovering`，且成功回调前的状态确认需避免二次崩溃窗口期误清标记；③ 读取 Chrome `Preferences` / `Local State` 必须防御合法 JSON `null` 引起的 nil map panic，并在清理孤儿进程后原子临时文件重命名落盘。
- 证据：`backend/app_instance_consistency.go`、`backend/internal/proxy/mihomo_manager.go`、`backend/app_browser_language.go`。
- Seen：2026-12-13
- 状态：active

### 9. 多锁层级序约定与 `*Locked` 内部拆分

- 原因：`browser.Manager` 的并发路径存在 `m.Mutex`（外层）-> `coreMu`（内层）-> `configWriteMu`（最内层）层级依赖，若在持有 `coreMu` 时反向获取 `m.Mutex` 会与 `Manager.Create` 等路径死锁；同理 `proxySourceRefreshMu` 等调度锁内部组合调用写方法时必须拆分为 `*Locked` 私有路径，避免同协程重入自死锁。
- 证据：`backend/internal/browser/core_store.go`、`backend/app_proxy_query.go`、`backend/app_proxy_source_refresh.go`。
- Seen：2026-12-14
- 状态：active

### 10. Wails `runtime.EventsEmit` 禁止传入非 Wails 上下文

- 原因：Wails v2 `runtime.EventsEmit` 在接收非 Wails 运行时初始化的上下文（例如测试或早退分支中的 `context.Background()`）时会直接触发 `os.Exit(1)` 致命退出，导致 `go test` 静默中断；所有事件发送必须统一经由 `emitRuntimeEvent`，在 `a.ctx == nil` 或运行时已停止时安全空返回。
- 证据：`backend/app_runtime_events.go`、`backend/app_startup.go`。
- Seen：2026-12-14
- 状态：active

### 11. 备份 `VACUUM INTO` 快照与 `data/` 根路径去重陷阱

- 原因：默认 `data/app.db` 位于 `data/` 下，`backup.BuildScope` 会因 `app_data_root` 覆盖而去重 `database_sqlite_main`；若 `backupPrepareExportSnapshot` 仅替换已有条目而不补回快照条目，并在归档时跳过活库 `app.db` / `-wal` / `-shm`，最终 ZIP 会误打包活库而非一致性快照。
- 证据：`backend/app_backup_runtime.go`、`backend/app_backup_archive.go`、`backend/app_backup_path.go`。
- Seen：2026-12-18
- 状态：active

### 12. Wails WebView2 外链须统一经 `openExternalURL`

- 原因：在 Wails WebView2 中直接调用 `window.open()` 或使用 `<a target="_blank">` 会拉起嵌入式 WebView 子窗口而非系统默认浏览器；除 `main.tsx` 垫片外，所有外链必须统一经 `openExternalURL`（封装 `BrowserOpenURL`）打开，并由前端 `R5` AST 回归测试持续拦截。
- 证据：`frontend/src/shared/utils/externalUrl.ts`、`frontend/src/modules/browser/utils/uiContractRegression.test.ts`。
- Seen：2026-12-18
- 状态：active

### 13. Chromium 159+ 本地加密书签会覆盖外部明文 `Bookmarks` 修改

- 原因：Chromium 159/160 启用 `os_crypt` 加密书签（`Default\EncryptedBookmarks` / `EncryptedBookmarks2` 及 `.bak`）。只要旧加密缓存仍存在，启动时会直接解密旧副本并覆盖刚写入的明文 `Default\Bookmarks`（导致默认书签去重与旧体检书签迁移静默回滚）。写入明文 `Bookmarks` 后必须清理上述本地加密缓存文件，但严禁删除 `AccountBookmarks` 与 `EncryptedAccountBookmarks2`。
- 证据：`backend/internal/browser/bookmarks.go`、`backend/internal/browser/bookmarks_test.go`。
- Seen：2026-12-26
- 状态：active

### 14. Windows 独立 TCP/UDP 排除端口段、Mihomo 冷启动时序与 Go 1.26 `SendFile` 竞态

- 原因：① Windows（Hyper-V/WSL2/WinNAT）的 TCP 与 UDP 排除端口段彼此独立且常连续达数百个端口，仅靠顺序 `tcp :0` 再校验同端口 UDP 会在跨进 UDP 排除段时连续失败，须结合 UDP 优先分配与非顺序随机端口回退；② Mihomo `hub.ApplyConfig` 先启动 `external-controller`（`/version` 立即可达）再执行 `executor.ApplyConfig` 注册 `proxies`，冷启动校验目标节点必须带短时轮询与进程早退感知；③ Go 1.26 Windows 标准库 `internal/poll.SendFile` 与 `net/http` 并发 `FD.Read` 在明文 TCP 上对 `FD.offset` 存在数据竞态，文件上传请求体须经 `channels.PlainReader` 屏蔽 `*os.File` 类型断言。
- 证据：`backend/internal/proxy/runtime_bridge_helpers.go`、`backend/internal/proxy/mihomo_manager.go`、`backend/internal/backup/channels/progress.go`。
- Seen：2026-12-26
- 状态：active
