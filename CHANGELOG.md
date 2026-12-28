<!-- auto-generated: scripts/ops/check-docs.py --sync-changelog -->
<!-- 请勿直接编辑本文件；新增版本请新建 docs/changelogs/<版本号>.md 并运行同步命令 -->

# Changelog

> 新版本更新日志请新增到 `docs/changelogs/<版本号>.md`（文件名即版本号，如 `2.0.1.md`），发布工作流会直接读取该文件；本文件由脚本聚合生成。

## 2.2.3 - 2026-12-28
<!-- release-title: v2.2.3 — 代理选择器重构、全站桌面交互精修与防闪烁升级 -->

`Ant Browser v2.2.3` 围绕专业桌面工作台体验完成全站 29 项去 AI Slop 交互精修，重构代理选择器与两步导入弹窗并完成双视角对抗验收，恢复备份渠道卡片悬停反馈、消除切换回本地备份时的瞬态闪烁，并同步升级 `TokenT Fingerprint`（在线版与内置离线包）渐进回填体验。

### ✨ 桌面交互与视觉体验升级

- **代理选择器与两步导入弹窗重构**：搜索、`仅看未占用`、`导入代理` 与 `全部测速` 固定至弹窗 `subheader`；左侧 `#F6F7F9` 分组栏采用 `1px` 分隔内置视图与用户分组；节点行精简为两行高信噪比布局、全周细蓝选中框、固定宽延迟列与详情悬浮提示，测速图标隔离点击冒泡防止误选关窗；移除行内编辑/删除改由左下角「管理代理池 →」安全跳转（先关闭弹窗再触发未保存离开守卫），并将代理导入与解析预览收敛为单弹窗两步切换（同步复用于代理池页并消除 `lg` 弹窗横向滚动）。
- **核心原语防跳动与不坍缩**：`Button` 支持 `icon` 槽位与 `opacity-0` + `aria-busy` 加载态，消灭双图标与横向跳宽且保持无障碍可读；`Table` 始终保留表头 `<thead>`，首次空数据加载渲染列对齐轻骨架行，已有数据刷新维持表体可见不坍缩；系统设置与实例详情改为单一常驻 `<PageHeader>` 外壳并补齐错误重试；移除标签管理保存全屏遮罩改由触发按钮承担 `loading`。
- **去叠窗、草稿保活与快捷键守卫**：全局浏览器设置移除内嵌残缺内核表改跳转内核管理页；实例回收站保留弹窗上下文并将 3 处危险确认改为弹窗内切换视图与固定副头；分组管理与更新检查改为行内/内联确认；定时备份本地目录直调原生目录选择器，配置 OpenList 时先关定时弹窗并由父级保活未保存草稿后自动还原；`Ctrl+K` 与快捷启动事件补齐 `[role="dialog"]` 守卫防止穿透当前弹窗。
- **全站视觉降噪、页面瘦身、文案清晰化与无障碍**：运行日志 `INFO` / `DEBUG` 去除蓝色徽章墙仅突出 `WARN` / `ERROR`；备份阻断警告框内运行中实例去绿标；内核管理与代理池精简静态彩标并跨页统一「待合并」为 `info`；「关于」页收敛为单一品牌/版本主卡与 3 个去重入口卡并修复版本号首屏闪现「未知」；扩展页移除重复代理入口并区分导入图标；全站确认文案统一为「动词 + 明确宾语」（含软删除明确改为「移入回收站」）并收紧 `ConfirmModal` 的 `title` / `confirmText` 为必填；备份渠道卡片恢复克制 `150ms` 边框与底色 hover 反馈，消除 `<Link><Button>` 双焦点嵌套，原生 `<label>` 覆盖整行勾选/单选与键盘可达性，同步更新 `DESIGN.md` 与 `baseline.lock`。
- **`TokenT Fingerprint`（`check-app`）渐进回填与重测反馈优化**：在线模式点击重新检测时即时置 `probingNetwork = true` 并重绘以恢复旋转与防双击；首屏骨架补齐顶栏占位；Phase 2 异步回填改为局部 DOM 补丁更新，避免全量 `replaceChildren()` 打断文本选中与滚动位置。线上 `https://fingerprint.horizon2nd.com/` 与内置 `backend/internal/fingerprintcheck/dist/offline.html` 均已同步更新。

### 🐛 问题修复

- **修复备份历史切回「本地」时的闪烁与竞态**：从 OpenList / S3 切回本地标签时，透传 `configuredLocalDirectory` / `localSettingsLoading` 并引入就绪/错误状态与并发计数锁，读取期间稳定呈现骨架占位，仅确认无错且未配置时展示「请先配置本地备份目录」，彻底消除瞬态误判闪烁与 `busy='list'` 卡死竞态。
- **修复表单回弹与过时说明文案**：全局浏览器设置并发上限支持清空编辑不再回弹 `0`，移除开关旁写死的「默认开启」与重复后缀；系统设置通知说明修正为「右下角即时提示」。
- **修复阻断防误点与首屏空态假闪**：批量切换内核存在运行中实例时禁用确认按钮；快照管理、扩展列表与运行日志补齐加载态与错误处理避免首屏误闪空态；代理链弹窗补齐 `closable={!saving}` 防止保存期间误关。

> **提示**：如在使用中遇到问题或有功能建议，欢迎前往 [Issues](https://github.com/TokenTea/Ant-Browser/issues) 反馈。

### ✅ 兼容性与验证

- **运行环境**：Windows 10 / 11（64 位）；发行包默认不内置 Chromium 浏览器内核。
- **验证覆盖**：
  - `frontend`：`npm.cmd test`（65/65）、`tsc --noEmit` 与 `vite build` 全部通过（含新增的代理选择器结构/防冒泡/列宽、备份切回防闪烁、渠道卡片 hover、防穿透与零嵌套确认契约回归测试）；独立设计师视角与用户视角对抗验收零阻断项。
  - `check-app` 与离线包：`npm.cmd test`（32/32）、`tsc --noEmit`、`vite build` 与 `go test -count=1 ./internal/fingerprintcheck/...` 全部通过；线上 `https://fingerprint.horizon2nd.com/` 实测静态资源哈希与本地一致。
  - 后端静态检查与文档：`go vet ./backend/... ./internal/... .` 与 `python scripts/ops/check-docs.py`（`BLOCK 0 / WARN 0`）全部通过。

### 🚀 下载与安装

- **标准安装版（推荐）**：`AntBrowser-Setup-2.2.3.exe`（默认安装至当前用户目录，免管理员权限）。
- **便携免安装版**：`AntBrowser-2.2.3-windows-amd64-portable.zip`（解压后直接运行 `ant-chrome.exe`）。
- **校验清单**：同页附带 `update-manifest.json`，包含发行包 SHA-256 摘要用于完整性核验。

## 2.2.2 - 2026-12-26
<!-- release-title: v2.2.2 — 修复 Chromium 159+ 加密书签回滚、Mihomo 冷启动与端口分配稳健性及备份上传竞态 -->

`Ant Browser v2.2.2` 替代未完成发布的 `v2.2.1` 标签，汇总书签同步、Mihomo 代理启动稳健性与远程备份上传可靠性的完整修复，彻底解决 Chromium 159+ 加密书签覆盖明文修改、默认书签重复追加、Windows 独立 TCP/UDP 排除端口段分配耗尽、Mihomo 冷启动节点就绪竞态以及 Go 1.26 Windows 明文 HTTP 文件上传数据竞态。

### 🐛 问题修复

- **同步清理 Chromium 159+ 本地加密书签缓存、统一检测书签名称并修复同步并发竞态**：写入明文 `Default\Bookmarks` 后同步移除本地 `EncryptedBookmarks` / `EncryptedBookmarks2`（及 `.bak`）缓存，避免 Chromium 159/160 启动时用旧加密副本静默覆盖修改（严禁触碰 `AccountBookmarks` / `EncryptedAccountBookmarks2`）；旧版与内置环境体检书签统一迁移为 `TokenT Fingerprint`（指向 `https://fingerprint.horizon2nd.com/`）且保留用户自定义书签名称；`BookmarkSyncToProfiles` 在 `browserMgr.Mutex` 锁内快照实例元数据，消除并发更新实例时的潜在数据竞态。
- **延续并巩固根路径 `/` 规范化判重、去重与 `toChromiumTime` 溢出修复**：对 `http` / `https` 空路径统一补齐根路径 `/`，清理历史重复项并保证整树 `guid` 唯一与清空失效 `checksum`，消除 290 年 `time.Duration` 溢出。
- **修复 Windows 独立 TCP/UDP 排除端口段分配耗尽与端口碰撞**：新增 `nextAvailablePortExcluding` / `nextAvailablePortWithRetryExcluding`，结合 TCP 优先、UDP 优先与 `[20000, 60000]` 随机端口回退策略，并经 `reservedPortsLocked` 显式排除 `ctrlAddr` 与待绑定/已分配槽位端口，避开 Hyper-V / WSL2 / WinNAT 连续仅 UDP 排除端口段导致的重试耗尽与同批次端口冲突。
- **修复 Mihomo 冷启动 `/version` 与 `/proxies` 就绪竞态、中止清理与回滚稳健性**：`waitExpectedProxiesLoaded` 改为带超时边界、`ctx.Err()` 与进程早退感知的轮询校验；新增 `ready` 就绪门闩防止冷启动早退误触发后台自愈；`startProcessLocked` 在重启前先清理并等待旧进程退出再重建日志与启动；热重载遇调用方取消或停机不再误杀健康主进程；回滚与批次失败重载仅在主进程运行时执行，避免冷启动中止后拉起空进程。
- **修复 Go 1.26 Windows 明文 HTTP 上传 `poll.SendFile` 数据竞态并隔离测试桩**：新增 `channels.PlainReader` 并在 OpenList 与 S3（单分片及多分片）上传路径屏蔽 `*os.File` / `syscall.Conn` 触发 Windows `TransmitFile` / `FD.Read` 竞态；将 OpenList 测试桩 `test_server.go` 重命名为 `test_server_test.go`，避免生产构建链接 `testing` / `net/http/httptest`；同步清理未使用的 `nextAvailablePort` 与 `methodMOVE` / `move` / `resourceURL`。

> **提示**：如在使用中遇到问题或有功能建议，欢迎前往 [Issues](https://github.com/TokenTea/Ant-Browser/issues) 反馈。

### ✅ 兼容性与验证

- **运行环境**：Windows 10 / 11（64 位）；发行包默认不内置 Chromium 浏览器内核。
- **验证覆盖**：
  - `backend`：在 Go `1.26.0`（精确匹配 CI 工具链）与 Go `1.27.4` 双工具链下通过 `go vet ./backend/... ./internal/... .` 与全量 `go test -race -count=1`，并完成 `channels/...` 与 `proxy` 10× `-race` 压力回归及并发/端口 5× 回归验证（含 Windows 排除端口段与保留端口模拟、Mihomo 冷启动延迟/早退/回滚/重载取消、OpenList/S3 `PlainReader` 与 HTTP 413 早返竞态回归、加密书签缓存清理与并发同步无竞态测试）。
  - **真实 Chromium 160 双轮防回滚验证**：完整复制带 `Local State` / `Preferences` / `Secure Preferences` / `EncryptedBookmarks2` / `AccountBookmarks` 的临时档案后，16 条重复书签收敛为 12 条（首条为 `TokenT Fingerprint`），第 1 轮重建 `EncryptedBookmarks2` 后第 2 轮重启仍保持 12 条零回滚且账号书签完整保留。
  - `frontend`、`check-app` 与文档：`frontend` 单测（56/56）与 `tsc --noEmit`、`check-app` 单测（30/30）与 `vite build`、`scripts/ops` 单测（9/9）与 `python scripts/ops/check-docs.py`（`BLOCK 0 / WARN 0`）全部通过。

### 🚀 下载与安装

- **标准安装版（推荐）**：`AntBrowser-Setup-2.2.2.exe`（默认安装至当前用户目录，免管理员权限）。
- **便携免安装版**：`AntBrowser-2.2.2-windows-amd64-portable.zip`（解压后直接运行 `ant-chrome.exe`）。
- **校验清单**：同页附带 `update-manifest.json`，包含发行包 SHA-256 摘要用于完整性核验。

## 2.2.1 - 2026-12-26
<!-- release-title: v2.2.1 — 修复默认书签重复追加、旧体检书签迁移回滚与时间戳溢出 -->

`Ant Browser v2.2.1` 是针对书签同步与旧指纹检测书签迁移的补丁版本，彻底修复根域名重复追加 `Google`、多条旧体检书签迁移后因 `guid` 冲突触发 Chromium 回滚以及 `FILETIME` 时间戳溢出的问题。

### 🐛 问题修复

- **统一根路径 `/` 规范化判重**：`NormalizeBookmarkURL` 对 `http` / `https` 空路径统一补齐根路径 `/`，与 Chromium 规范化行为对齐（如 `https://www.google.com` 与 `https://www.google.com/` 视为同一书签；非根路径尾部斜杠与非 HTTP scheme 保持区分）。
- **修复旧体检书签迁移与去重回滚**：`ReplaceBookmarkURLMatching` 按确定顺序扫描整棵书签树——若目标 URL 已存在则直接移除全部旧体检书签；否则仅原位更新第一条（保留原节点 `guid`）并删除其余重复项，写回时清空失效旧 `checksum` 并通过 `ensureUniqueBookmarkGUIDs` 保证整树 `guid` 唯一，避免 Chromium 判定损坏后从 `Bookmarks.bak` 回滚。
- **清理默认书签历史重复项与改用随机 UUID**：`EnsureDefaultBookmarks` 在写入前按规范化 URL 清理书签栏中默认书签命中的历史重复条目（不影响用户自定义收藏），新增书签改用随机 UUID v4。
- **修复 `toChromiumTime` 整数溢出**：改用 Unix epoch 至 Chrome FILETIME epoch 的微秒偏移常量 `11644473600000000`，消除 Go `time.Duration` 290 年上限导致的 `9223372036854775` 溢出值。

> **提示**：如在使用中遇到问题或有功能建议，欢迎前往 [Issues](https://github.com/TokenTea/Ant-Browser/issues) 反馈。

### ✅ 兼容性与验证

- **运行环境**：Windows 10 / 11（64 位）；发行包默认不内置 Chromium 浏览器内核。
- **验证覆盖**：
  - `backend`：`go vet ./...` 与 `go test -race -count=1 -p 1 ./backend/...` 全包通过（新增根路径规范化、默认书签去重与幂等性、多条旧体检书签合并、目标已存在删除旧项及 `toChromiumTime` 精度单测）。
  - **真实 Chromium 160 防回滚实跑**：在临时目录复制真实多重复书签档案（3 条旧 `/fingerprint-check/` + 3 条 `Google`），迁移后收敛为 1 条 `https://fingerprint.horizon2nd.com/` + 1 条 `Google`、`unique_guids=True`、真实时间戳，经 Aliasmode Chromium 160 加载运行后确认零回滚。
  - `frontend` 与文档：`npm.cmd test`、`npm.cmd run build`、`wails build -s -platform windows/amd64` 编译与 `python scripts/ops/check-docs.py`（`BLOCK 0 / WARN 0`）通过。

### 🚀 下载与安装

- **标准安装版（推荐）**：`AntBrowser-Setup-2.2.1.exe`（默认安装至当前用户目录，免管理员权限）。
- **便携免安装版**：`AntBrowser-2.2.1-windows-amd64-portable.zip`（解压后直接运行 `ant-chrome.exe`）。
- **校验清单**：同页附带 `update-manifest.json`，包含发行包 SHA-256 摘要用于完整性核验。

## 2.2.0 - 2026-12-26
<!-- release-title: v2.2.0 — TokenT Fingerprint 双模环境体检、Aliasmode WebRTC 治理、Mihomo 兼容版与 Wails v2.17.4 升级 -->

`Ant Browser v2.2.0` 落地零端口双模环境体检系统 `TokenT Fingerprint`（在线回显 + 离线隐私单文件），完成 Aliasmode WebRTC 治理与多内核切换参数修复，并将内置 Mihomo 切换为兼容版、升级 `wails/v2` 至 `v2.17.4` 以兼容 Go `1.27` 开发与打包。

### ✨ 核心更新

#### TokenT Fingerprint 零端口双模环境体检

- **在线与离线双模体检页（100% 零 CDP / 零本地端口）**：新增 `check-app` 在线体检页（`https://fingerprint.horizon2nd.com/`，经 Cloudflare Edge `/api/echo` 同源回显请求头与出口信息，配合 URL fragment `#ctx=` 脱敏比对实例配置）以及内嵌零外联离线隐私单文件包 `backend/internal/fingerprintcheck/dist/offline.html`。
- **纯 100 分直扣评分与 7 层规格审计**：覆盖出口网络、HTTP 请求头、WebRTC、宿主隔离、渲染硬件、多上下文 Worker 与存储基线 7 层核验；修复 `yellow` 档位下 P0 自动化注入结论判定，采用 `1240px` 分段独立布局、极简几何 Logo、打印友好样式与中英文偏好持久化（`localStorage` / `sessionStorage` / 离线 `window.name` 回退）。
- **桌面端集成与书签迁移**：实例编辑页、详情页与列表快捷操作接入在线/离线环境体检一键入口，全局浏览器设置支持自定义体检地址，旧 `ant://fingerprint-check` 书签自动迁移；修复「添加体检书签」连点竞态重复插入，保存配置期间禁用体检按钮，并补齐离线模板占位符强校验与 `Proxy.GroupName` 凭据脱敏。

#### Aliasmode WebRTC 治理与多内核切换修复

- **收敛 Aliasmode WebRTC UDP 策略为真实 3 态**：默认省参自动走 Mihomo SOCKS5 UDP（不支持时自动拦截不泄漏），保留禁止非代理 UDP 与 `direct` 模式，清理无效旧参数并对旧值提供非阻断提示。
- **切核参数转换与时区清空优先级对齐**：修复 Aliasmode 与 FP148 内核切换时的参数转换及标志去重；`Local State` 与 `CheckContext.Expected.Timezone` 统一改为 `browserLastArgValue`，与双内核驱动的 `--fingerprint-timezone=` 尾部清空语义保持一致。

#### 代理引擎兼容与稳定性

- **内置 Mihomo 切换兼容版**：Windows 端内置代理内核优先拉取 `mihomo-windows-amd64-compatible`（`GOAMD64=v1`），回退 `mihomo-windows-amd64-v1`，移除仅支持 AVX2 的 `v3` 构建；同步更新 `packaging/runtime-manifest.json`、拉取 / 校验 / 构建与发布脚本及单测。
- **Mihomo 本地混合监听端口 TCP+UDP 双协议探测**：修复 `nextAvailablePort` 仅探测 TCP 可用性的问题，改为同步校验 `127.0.0.1` 的 TCP 与 UDP 端口可用性，避免 UDP 端口冲突触发上游 `mixed` 监听器泄漏孤儿 TCP 端口或导致 SOCKS5 UDP 转发失效。
- **`socks5h` 代理导入全链路兼容**：直连 URL / JSON / 批量文本导入、Clash YAML 解析与展示、代理编辑器、后端 URI 订阅转换与订阅刷新以及 Mihomo 节点映射均支持 `socks5h` 协议输入并统一规范化为 `socks5`（保留远程 DNS 解析语义）。

#### 指纹地区快捷填充与批量创建治理

- **收敛非破坏性 15 国「地区快捷填充」**：移除冗余旧内置「快速预设 / 高级画像」体系与废弃 `fingerprintCapabilities.ts`，在「身份与定位」下提供与后端默认地区列表对齐的 15 国「地区快捷填充」，仅填充语言、`Accept-Language` 与时区，不覆盖指纹种子、窗口大小及 GPU / WebRTC 参数。
- **批量创建弹窗能力感知与种子修复**：接入内核扩展能力识别，Vanilla 原生内核自动隐藏地区模板与指纹随机化选项；新增按屏幕自适应默认 `--window-size`；修复关闭「随机指纹」时批量创建实例共享同一种子的冲突问题。

#### 编辑实例导航守卫与工具链升级

- **编辑实例离开确认跳转修复**：修复编辑实例存在未保存修改时，经由侧栏、左上角返回按钮、`Ctrl+K` 快速启动或右下角 Toast 确认「放弃并离开」后未实际跳转的问题（`ConfirmModal` 启用 `preventAutoClose`，统一经 `useLayoutStore.requestNavigation` 原子守卫）。
- **Vite 独立开发态 Mock 兜底修复**：修复 `frontend/src/modules/browser/api/runtime.ts` 对 `import.meta.env.DEV` 的读取方式，避免独立前端开发模式无法启用 Mock 数据。
- **Wails 工具链升级至 `v2.17.4`**：升级 `github.com/wailsapp/wails/v2` 与 CI 打包 CLI 至 `v2.17.4`（`go 1.26.0` / `golang.org/x/tools v0.49.0`），恢复 Go `1.27.4` 下的绑定生成与原生桌面打包兼容。

> **提示**：如在使用中遇到问题或有功能建议，欢迎前往 [Issues](https://github.com/TokenTea/Ant-Browser/issues) 反馈。

### ✅ 兼容性与验证

- **运行环境**：Windows 10 / 11（64 位）；建议内存 8 GB 及以上、可用磁盘空间 2 GB 及以上。
- **验证覆盖**：
  - `check-app`：`tsc --noEmit`、`npm.cmd test`（30/30 通过）、`npm.cmd run build:all` 与 Cloudflare Worker 线上部署验证（`https://fingerprint.horizon2nd.com/` 首页及 `/api/echo` 返回 `200`、零 CDP 多视口截图及打印展开核验）。
  - `frontend`：类型检查、`npm.cmd test` 单测与契约测试、`npm.cmd run build` 生产构建全部通过。
  - `backend`：`go vet ./...` 与 `go test -race -count=1 -p 1 ./backend/...` 11/11 包全通过（含内嵌离线包校验、双内核参数/时区优先级、Mihomo TCP+UDP 端口探测与代理导入测试）。
  - 桌面打包与文档：`wails generate module`（`frontend/src/wailsjs/` 零差异）、`wails build -s -platform windows/amd64` 编译及临时隔离目录启动抓屏核验通过，`python scripts/ops/check-docs.py` 检查结果为 `BLOCK 0 / WARN 0`。
- **说明**：发行包默认不内置 Chromium 浏览器内核。

### 🚀 下载与安装

- **标准安装版（推荐）**：`AntBrowser-Setup-2.2.0.exe`（默认安装至当前用户目录，免管理员权限）。
- **便携免安装版**：`AntBrowser-2.2.0-windows-amd64-portable.zip`（解压后直接运行 `ant-chrome.exe`）。
- **校验清单**：同页附带 `update-manifest.json`，包含发行包 SHA-256 摘要用于完整性核验。

## 2.1.0 - 2026-12-20
<!-- release-title: v2.1.0 — 批量实例运维、多渠道定时备份与原生桌面体验全面升级 -->

`Ant Browser v2.1.0` 聚焦高频多账号运维效率与真机桌面交互精修，新增批量实例治理、多渠道定时备份清理与配置一致性检查，并完成全站侧栏动画、子页面导航、Toast 提示、表格密度与下拉菜单的原生体验升级。

### ✨ 核心更新

#### 批量实例运维与安全治理

- **批量实例操作**：支持批量新建实例（自动剥离重复指纹种子）、批量切换内核及批量分配空闲代理（支持按分组筛选与低延迟优先）。
- **回收站增强**：回收站支持显示实例磁盘占用大小，支持批量恢复与批量彻底删除。
- **一致性检查与防冲突**：新增实例配置一致性批量检查、静态代理重复占用预警、代理凭据全局脱敏展示（URI / YAML / JSON / 链式代理）以及外部链接按域名路由规则管理（增删改查）。
- **窗口精准置顶**：优化 Windows 运行态实例的窗口定位与「切到前台」激活逻辑。

#### 多渠道定时备份与内核能力完善

- **多渠道定时备份与留存清理**：定时备份支持同时或按需勾选本地、OpenList、S3 多目标渠道，并支持按保留份数自动清理旧备份；本地历史打开操作同时兼容目录与 ZIP 文件。
- **Windows 本机浏览器版本号识别修复**：`GetChromeVersion` 兼容 `.exe` 路径，按数值段解析 Windows `<Application>/<version>/` 子目录与嵌套 `*.manifest`，正确显示本机 Chrome / Edge 真实版本号。
- **Vanilla 模式与导入菜单诚实化**：Vanilla 原生内核编辑页自动隐藏无效的指纹种子、快速生成、品牌/平台/逻辑处理器数与兼容伪装项，代理选择器改为显式「选择代理」按钮；「导入本地」下拉去除误导的「可执行文件」文案，精简为「内核压缩包 / 本地解压目录 / 本地浏览器」三项并配备独立语义图标，相邻「更多」菜单同步补齐图标。

#### 桌面工作台 UI/UX 全面精修

- **零抖动侧栏与统一收起/展开**：折叠与展开按钮原位统一至侧栏底栏并改用 `PanelLeftClose` / `PanelLeftOpen` 图标；全部图标锁定左侧固定轴线，分组标题改用恒定高度细线淡入淡出，消除收起时的回弹与纵跳，在 `1200×720` 下保持零原生滚动条。
- **子页面返回统一左上角**：`PageHeader` 新增统一 `onBack` / `backLabel` 槽位（`←` 图标按钮 + 悬浮提示），实例详情、编辑实例、S3 配置与对齐工作台 4 个子页面统一迁至左上角，右上角仅保留业务操作。
- **右下角原生 Toast 与报错直达**：Toast 移至右下角并去除浅色大方块与彩色边框，改为中性 `1px` 卡片与裸语义图标；去重多余「实例启动失败」前缀（保留原始底层报错），缺失内核时附带「前往内核管理」直达按钮。
- **信息密度减负与全局统一**：备份历史、代理池、代理链、内核管理表格精简列宽并补齐 `<Tooltip>` 渐进披露；运行日志默认最新置顶、默认 2 行筛选栏并支持折叠「高级筛选」；全站下拉菜单禁止折行并改用 `min-w` 自适应宽度；统一测速（`HeartPulse`）、IP 健康（`Radar`）、导入（`ArrowDownToLine`）、导出（`ArrowUpFromLine`）图标与延迟阈值色阶（`<200 / 200-499 / >=500ms`），补齐 `stopped` 语义状态色。

> **提示**：如在使用中遇到问题或有功能建议，欢迎前往 [Issues](https://github.com/TokenTea/Ant-Browser/issues) 反馈。

### ✅ 兼容性与验证

- **运行环境**：Windows 10 / 11（64 位）；建议内存 8 GB 及以上、可用磁盘空间 2 GB 及以上。
- **验证覆盖**：已通过前端回归与契约测试（49/49）、TypeScript 类型检查与 Vite 生产构建、Go `vet` 与后端测试、文档治理检查（`BLOCK 0 / WARN 0`），并在隔离 Windows 真机包中验证冷启动、零 CDP Chrome 启停、本机 Chrome/Edge 版本号识别、Vanilla 表单精简、右下角 Toast 跳转、侧栏 `dx=0/dy=0` 零偏移折叠、左上角子页面返回与下拉菜单单行渲染。
- **验证边界**：发行包默认不内置 Chromium 浏览器内核；不同站点风控策略与本机代理节点质量仍会影响实际访问表现。

### 🚀 下载与安装

- **标准安装版（推荐）**：下载 `AntBrowser-Setup-2.1.0.exe`，默认安装至当前用户目录，免管理员权限。
- **便携免安装版**：下载 `AntBrowser-2.1.0-windows-amd64-portable.zip`，解压后直接运行 `ant-chrome.exe`。
- **校验清单**：同页附带 `update-manifest.json`，包含发行包 SHA-256 摘要用于完整性核验。

## 2.0.0 - 2026-12-19
<!-- release-title: v2.0.0 — 多内核宿主隔离、零 CDP 架构与原生桌面工作台 -->

`Ant Browser v2.0.0` 是面向 Windows 的桌面指纹浏览器工作台，围绕「宿主环境深度隔离、100% 零 CDP 纯净运行、单进程 Mihomo 代理引擎与精调原生桌面体验」构建，将多账号环境管理、代理出口调度与本地数据备份收敛于轻量的一体化客户端中。

### ✨ 核心特性

#### 多内核驱动与宿主环境隔离

- **多驱动内核体系**：默认推荐 `aliasmode-chromium`（160+），同时兼容 `fingerprint-chromium` 与一键发现导入的本机 Chrome / Edge（`vanilla-chromium`），按内核能力表差异化下发启动参数。
- **双保险隔离与高分屏适配**：启动前同步固化地区语言、时区与 WebRTC 策略至启动参数和浏览器偏好设置，避免宿主特征泄露；默认关闭易产生异常特征的噪声开关并支持高分屏缩放自适应。

#### 100% 零 CDP 与系统默认浏览器路由

- **纯净人工运行模式**：全程不启用 `--remote-debugging-port`、CDP 调试协议或自动化注入链路，保持与普通人工浏览一致的运行特征。
- **外部链接安全路由**：支持注册与还原 Windows 系统默认浏览器，拦截外部链接与 CLI 回调时弹窗选择目标实例打开，并隔离代理实例的本地回环请求。

#### 单进程 Mihomo 代理与链式出口

- **统一代理引擎**：由单一 `mihomo` 进程统一承载主流代理协议、`chain://` 多跳链式出口（`dialer-proxy`）、节点测速、出口 IP 健康检测与代理下载。
- **构建期校验拉取**：构建与发布流程自动从官方 `MetaCubeX/mihomo` 最新 Release 拉取 `windows-amd64` 核心，强制校验官方 SHA-256 摘要、PE 文件头与版本输出后随发行包内建提供。

#### Win11 原生 Mica 桌面工作台

- **单一精调浅色视觉**：采用克制的分层色板、Win11 原生 Mica 外壳、纯圆品牌图标与统一版心布局，支持 `Ctrl + K` 快速启动、运行中编辑实例配置、悬浮滚动条与竖排三按钮关闭确认弹窗。
- **清晰的交互与错误反馈**：提供可读的脱敏错误提示、精简一致的弹窗布局与克制的悬浮提示。

#### 扩展持久化、快照与多渠道备份

- **可靠本地存储**：基于 SQLite WAL 模式与有序 schema 迁移，支持按实例隔离持久化加载扩展插件、实例快照与 ZIP 导入导出，以及本地、OpenList 与 S3 多渠道备份与合并恢复（定时备份自动跳过运行中实例）。
- **敏感凭据隔离**：OpenList Token 与 S3 密钥仅存储于本地敏感配置文件，不写入主配置或发布产物。

> **提示**：如在使用中遇到问题或有功能建议，欢迎前往 [Issues](https://github.com/TokenTea/Ant-Browser/issues) 反馈。

### ✅ 兼容性与验证

- **运行环境**：Windows 10 / 11（64 位）；建议内存 8 GB 及以上、可用磁盘空间 2 GB 及以上。
- **验证覆盖**：已通过 Go `vet` 与 `-race` 并发测试（含对最新官方 Mihomo 代理引擎的端到端链式代理与测速验证）、TypeScript 类型检查、前端回归测试与构建、PowerShell 打包脚本语法检查及文档治理自检。
- **验证边界**：发行包默认不内置 Chromium 浏览器内核；不同站点风控策略与本机代理节点质量仍会影响实际访问表现。

### 🚀 下载与安装

- **标准安装版（推荐）**：下载 `AntBrowser-Setup-2.0.0.exe`，默认安装至当前用户目录，免管理员权限。
- **便携免安装版**：下载 `AntBrowser-2.0.0-windows-amd64-portable.zip`，解压后直接运行 `ant-chrome.exe`。
- **校验清单**：同页附带 `update-manifest.json`，包含发行包 SHA-256 摘要用于完整性核验。
- **首次启动提示**：发行版已内置最新校验的 Mihomo 代理核心；进入应用后请在 **内核管理** 中下载推荐内核或一键导入本机 Chrome / Edge，即可创建并启动首个隔离实例。
