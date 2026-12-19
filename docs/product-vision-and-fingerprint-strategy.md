# 产品定位与指纹内核策略

> 本文档是 `TokenTea/Ant-Browser` 仓库的长期产品基线与技术演进依据，用于对齐功能迭代、上游同步评审及未来浏览器内核自维护决策。

## 一、产品定位与三大铁律

Ant Browser（`TokenTea/Ant-Browser`）的定位是：**面向高价值多账号场景，打造真实、宿主环境彻底隔离、用户画像长期稳定一致、默认零 CDP 的桌面指纹浏览器**。

所有核心设计与功能取舍遵守以下三条铁律：

1. **真实感（参数逻辑自洽）**：浏览器对外呈现是一台符合真实硬件与系统逻辑的设备画像，禁止把互相矛盾的操作系统、GPU、语言、时区与网络特征硬拼在一起。
2. **宿主环境零穿透（彻底隔绝宿主机本地特征）**：以「中文 / 日文 Windows 宿主机稳定模拟纯美国 Windows 用户画像」为最高验收标杆，竭力隔绝宿主系统的语言、时区、字体、语音包、网络接口与本地回调特征对目标地区画像的穿透。
3. **用户画像长期稳定一致（100% 零 CDP 纯净底座）**：
   - 同一个实例在跨重启、跨周乃至升级后，硬件与环境画像必须保持锁定一致，不随每次启动随机抖动；
   - **全面彻底移除远程调试与 CDP 链路**：实例启动、外部链接路由、会话管理与运行时控制均彻底剥离 `--remote-debugging-port`、CDP 协议连接及自动化脚本体系，实现 100% 零 CDP 纯净运行环境。

---

## 二、维护路线声明（完全独立维护）

本项目早期 fork 自 `black-ant/Ant-Browser`，现已确立**完全独立维护路线，不再同步原作者后续代码**：

- **与原项目路线分化**：原项目长期向自动化编排、Launch API 外部调用与 CDP 控制方向发力；而本仓库面向**高价值多账号防关联、宿主彻底隔离与画像稳定**，两者架构目标存在根本差异。
- **独立精简原则**：已清理全部自动化脚本、Launch Server HTTP 服务、OpenClaw 技能与多主题皮肤冗余包袱；所有数据迁移保持对历史本地库（`app.db`）的兼容，后续迭代完全围绕本仓库核心定位自主推进。

---

## 三、宿主环境隔离 7 层矩阵（中/日宿主 → 纯美国画像标杆）

以“中国或日本 Windows 宿主机运行纯美国 Windows 用户画像”为标杆场景，影响隔离效果的 7 个关键层面与当前仓库（以 `aliasmode-chromium` 160+ 为主力内核，兼顾 `fingerprint-chromium` 148 传统兼容、`vanilla-chromium` 原生 Chrome/Edge 与外壳逻辑）能力边界如下（标注「已验证」与「当前边界」）：

| 层级 | 中/日宿主常见穿透风险 | 当前实现与覆盖状况 | 责任归属 |
| --- | --- | --- | --- |
| **1. 网络出口 / DNS / WebRTC** | 出口 IP 在美，但 DNS 解析或 WebRTC ICE 暴露宿主真实网络 / 局域网 IP | **全面覆盖**：统一采用单进程内置 `bin/mihomo.exe` 代理引擎（支持单节点与 `chain://` 多跳 `dialer-proxy`）、桥接 DNS 闭环，默认注入 `--disable-non-proxied-udp`（由 [browser_kernel_driver.go](../backend/browser_kernel_driver.go) 按内核驱动映射为 `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` 与/或 `aliasmode-chromium` 的 `--fingerprint-webrtc-udp=block`），并在启动前自动将最终 WebRTC 策略写入全内核均生效的 `Default/Preferences`（`webrtc.ip_handling_policy`）实现双保险，见 [app_browser_language.go](../backend/app_browser_language.go) 与 [profile_options.go](../backend/internal/browser/profile_options.go)；对本地登录回调仅放行 `localhost`/`127.0.0.1`/`[::1]` bypass；`aliasmode-chromium` 驱动支持经 Mihomo `mixed (udp: true)` 的 `socks5://` 本地桥接激活 QUIC / WebRTC UDP，并自动将 Mihomo 桥接端口与 `chain://` 链式代理的本地回环入口跳点端口合并写入 `--aliasmode-closed-loopback-ports` 实现多端口回环隔离；保存与启动期均执行防裸连与零 CDP 托管参数清洗 | 外壳 + 内核 |
| **2. 语言 / `Accept-Language` / `Intl`** | `navigator.languages` 或 `Intl` 格式化残留 `zh-CN` / `ja-JP` 宿主区域 | **大部分覆盖**：启动前根据地区画像写入 `Preferences` 语言偏好与 `Local State`（见 [app_instance_start_prepare.go](../backend/app_instance_start_prepare.go)）；仍需持续核查 Worker / 子上下文中的 `Intl` 与 HTTP 头完全一致 | 外壳 + 内核 |
| **3. 时区与地理位置** | 代理出口在美西但时区仍为东八区 / 美东；`Geolocation` 接口泄露或异常 | **半覆盖**：`--timezone` / `--fingerprint-timezone` 已在内核生效；但 `fingerprint-chromium` 148 中 `--fingerprint-location` 仅注册了参数名、无对应实现（空开关），且外壳已强化与代理出口城市/州的联动校验与错配预警 | 外壳校验 + 内核 |
| **4. 系统语音包 (`speechSynthesis.getVoices()`)** | **高危暗坑**：中文 Windows 默认返回 `Microsoft Huihui / Yaoyao (zh-CN)`，日文返回 `Haruka (ja-JP)`，美区真机应为英文语音列表 | **主力内核覆盖**：`aliasmode-chromium` 160+ 原生按目标地区与种子隔离系统语音包输出；传统 `fingerprint-chromium` 148 公开补丁无此拦截，网页可直接读出宿主语音包 | **内核必做** |
| **5. 系统字体指纹** | **头号暗坑**：中/日系统预装微软雅黑、宋体、Yu Gothic、Meiryo 等东亚字体，而纯正美区 Windows 通常不含这些语言包字体 | **主力内核覆盖**：`aliasmode-chromium` 160+ 按目标地区提供系统字体隔离；传统 `fingerprint-chromium` 148 仅做字体渲染微扰，未按目标地区做宿主字体白名单/屏蔽隔离 | **内核必做** |
| **6. 硬件 / GPU / Canvas / WebGL / WebGPU / Audio** | 同实例指纹飘移、Canvas/ClientRects 噪声破坏回读一致性或与种子冲突、硬件能力与声称系统矛盾 | **基础覆盖**：`aliasmode-chromium` 160+ 由单 `--fingerprint=<seed>` 派生整机一致画像；全内核移除默认 `--fingerprinting-canvas-image-data-noise` 注入（保留显式手动配置），并在 `144+` 实例启动时自动剥离导致 `getClientRects()` 畸变及与 `--fingerprint=<seed>` 冲突的 `--fingerprinting-client-rects-noise` / `--fingerprint-client-rects-noise`（见 [app_browser_fingerprint_matrix.go](../backend/app_browser_fingerprint_matrix.go) 与 [fingerprint_capabilities.json](../backend/fingerprint_capabilities.json)）；传统 `fingerprint-chromium` 148 存在跨大版本参数破坏性变更及 150 Canvas 噪声崩溃风险 | 外壳 + 内核 |
| **7. 屏幕 / DPI / 键盘布局** | 屏幕参数无效、`navigator.keyboard` 返回宿主键盘布局、高分屏缩放特征异常 | **未完全覆盖**：`fingerprint-chromium` 148 中屏幕宽高与缩放比为空开关，且原生无完整键盘布局隔离 | **内核必做** |

---

## 四、浏览器内核策略与分阶段演进路线

### 现阶段内核选用原则

- **主力推荐内核（`Aliasmode Chromium` 160+）**：正式将 `aliasmode-chromium`（160+）晋升为主力推荐内核（移除实验性降级标识，多核扫描首次初始化优先设为默认内核）。经中文 Windows 宿主机双跳 SOCKS5（本地回环入口跳点 → 美区出口）实测，可直接通过严格 Cloudflare Turnstile 验证；提供单 `--fingerprint=<seed>` 整机一致画像、原生 TTS 语音包与系统字体隔离、`--aliasmode-closed-loopback-ports` 多端口回环阻断以及经 Mihomo `socks5://` 桥接的 QUIC/WebRTC UDP 能力。在用户批准的个人自用打包策略下，便携发行包随包携带 `chrome/aliasmode-chromium-160`。
- **传统兼容与原生备选（`Fingerprint Chromium` 148 / `Vanilla Chromium`）**：`adryfish/fingerprint-chromium` 148 重新定位为传统兼容备选，并在内核管理与实例编辑提示中明确警示「强 CF 站点易触发循环验证，建议切换 Aliasmode 或 Vanilla」；同时提供内核管理页一键发现并幂等注册宿主机已安装的 Chrome / Edge（`engineType: "vanilla-chromium"`），无需手工填写路径即可启用原生浏览器作为对照或高兼容兜底。
- **有效参数与防锁定原则**：只传递经 [fingerprint_capabilities.json](../backend/fingerprint_capabilities.json) 与内核驱动实测有效的参数集，不依赖空开关参数；保持标准 Chromium `--user-data-dir` 目录结构与原生持久化文件兼容，确保在 `aliasmode-chromium`、`fingerprint-chromium` 与 `vanilla-chromium` 间切换时，现有实例的 Cookie、扩展与会话数据平滑承接。
- **零 CDP 底线**：不论底层内核本身是否带反检测补丁，面向高价值账号的默认运行模式始终坚持零 CDP，不依赖“先开调试端口再做隐藏”。

### 内核生态调研结论归档（截至 2026-12-16 已核实事实）

| 内核 / 项目 | 引擎与许可 | 公开源码实查与实测结论 | 评估结论 |
| --- | --- | --- | --- |
| **`aliasmode/aliasmode-chromium`**（接续 `heretic-tech/apostate`） | 标准 Chromium 160+<br>`GPL-3.0`（用户批准自用随包分发） | 全量公开 `patches/`（150+ 个有序 C++ 补丁）、构建脚本与 `MANIFEST.lock`；强调单 seed 整机一致、跨版本保持画像、TTS/字体隔离、QUIC/WebRTC 走 SOCKS5、多端口回环阻断（`--aliasmode-closed-loopback-ports` 支持逗号分隔多端口）与零自动化痕迹；中文 Windows 双跳 SOCKS5 实测直接通过严格 Cloudflare Turnstile | **主力推荐内核**：默认优先推荐并在便携包内随附 `chrome/aliasmode-chromium-160` |
| **`adryfish/fingerprint-chromium`** | Ungoogled Chromium<br>`BSD-3-Clause` | 延迟开源策略：`144`/`148` 分支公开补丁源码，`150` 尚未释放；`148` 分支共 18 个指纹 patch（含 4 个偏自动化补丁与 4 个空开关），`--fingerprinting-canvas-image-data-noise` 与 `--fingerprinting-client-rects-noise` 会与 `--fingerprint=<seed>` 冲突；中文 Windows 双跳实测在严格 CF Turnstile 站点易触发无限循环验证 | **传统兼容备选**：仅保留存量兼容并向用户提示切换 `Aliasmode` 或 `Vanilla` |
| **`vanilla-chromium`（本机 Chrome / Edge）** | 原生 Google Chrome / Microsoft Edge | 通过注册表与系统安装目录一键发现并注册，零指纹参数干扰；实测在双跳 SOCKS5 严格 CF Turnstile 场景下可直接通过，配合 `Default/Preferences` `webrtc.ip_handling_policy` 实现 WebRTC 防泄漏 | **原生高兼容备选**：支持内核管理页一键导入本机 Chrome/Edge |
| **`furyteamtop/fury-antidetect-browser`（`fury-core`）** | 标准 Chromium 158<br>主仓 `AGPL-3.0` / `core/patches/` 为 **`BSD-3-Clause`** | 公开 `core/patches/` 下 50+ 个模块化补丁，覆盖语音包、字体过滤、MediaDevices、Widevine、跨机加密密钥 `os_crypt` 等，但不走普通 `--fingerprint-*` CLI 参数而使用专用句柄协议 | **自研补丁参考源**：`core/patches/` 采用宽松的 `BSD-3-Clause`，适合未来自维护内核补丁裁剪参考 |
| **已排除 / 避雷项** | `CloakBrowser` / `Camoufox` / `ovobrowser` / `voidex` / `Chromaphore` | - `CloakBrowser` 与 `Camoufox`：已本地实测，效果未达预期<br>- `ovobrowser`：仓库仅文档与示例，无公开 C++ 源码或补丁<br>- `voidex`：无源码且已长期停更<br>- `Chromaphore`：大量补丁面向 AI Agent 鼠标与截屏自动化 | **不采用 / 避雷** |

### 分阶段演进路线

1. **阶段一：外壳层稳定性与地区一致性加固（已完成基础奠基并持续加固）**
   - 强化地区画像、代理出口 IP 归属地、时区、语言偏好与 `Default/Preferences` WebRTC 策略（`webrtc.ip_handling_policy`）的自动对齐与错配预警，在内核支持范围内消灭“美区 IP + 东八区 / 中文偏好 / WebRTC 泄漏”等低级穿帮；
   - 完善宿主环境泄露观测与能力边界提示（清晰区分外壳已拦截与待内核补齐的能力项）；
   - 持续打磨默认浏览器外部链接零 CDP 路由、实例生命周期保护与本地备份迁移稳定性。
2. **阶段二：主力内核晋升与多驱动解耦（当前重心）**
   - 落地轻量驱动适配层（[browser_kernel_driver.go](../backend/browser_kernel_driver.go)），晋升 `aliasmode-chromium`（160+）为主力推荐内核（支持 `socks5://` UDP/QUIC 桥接与 `chain://` 多跳回环入口端口自动屏蔽），将 `fingerprint-chromium`（148）降级为传统兼容备选并移除默认 Canvas 噪声注入及 `144+` ClientRects 噪声参数，同时提供 Windows 一键发现/导入本机 Chrome 与 Edge 的 `vanilla-chromium` 能力（[app_browser_core_discover.go](../backend/app_browser_core_discover.go)），保持存量 `user-data-dir` 与配置平滑承接；
   - 聚焦中文 Windows 宿主机上的 7 层真机隔离对照验收、严格站点 Turnstile 通过率验证与外壳防裸连、零 CDP、备份恢复及便携包无凭据泄漏打包闭环。
3. **阶段三：自主可控精简指纹内核（条件成熟后启动，以阶段二实机 7 层数据为决策依据）**
   - **架构选型**：跳过 Ungoogled Chromium（避免双层补丁冲突及编解码/DRM 特征缺失），直接基于标准 Chromium 源码叠加轻量去遥测补丁；
   - **补丁体量控制**：结合 `aliasmode`、`adryfish` 148 与 `fury-core` 的 `BSD-3-Clause` 补丁经验，收敛出专注“纯人工多开防关联”的核心补丁，剔除不需要的自动化相关补丁；
   - **维护节奏**：先聚焦 Windows x64，按每 3~4 个月跳版本节奏使用按需高配云主机编译；
   - **优先攻克宿主穿透短板**：
     1. `speechSynthesis.getVoices()` 按目标地区隔离（彻底切断 `zh-CN`/`ja-JP` 语音包泄露）；
     2. 系统字体按目标地区白名单屏蔽东亚宿主字体；
     3. 补齐屏幕参数 / DPI / 地理位置 / `MediaDevices` 的真实闭环实现；
     4. 跨大版本稳定的硬件画像映射与安全一致的 Canvas 噪声。

---

## 五、仓库文档地图

| 文档 | 定位 | 说明 |
| --- | --- | --- |
| [README.md](../README.md) | 项目对外入口与导航 | 简介、核心特性、下载运行与导航入口 |
| [DOCS.md](../DOCS.md) | 文档分层与治理规范 | L0/L1/L2/L3 分层、基准锁保护与脚本检查规则 |
| [DESIGN.md](../DESIGN.md) | 桌面 GUI 设计合约 | 国际浅色桌面风格规范、色板 Token 与 Anti-Slop 约束 |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 系统架构与核心不变量 | 模块边界、依赖图与可验证不变量 |
| [产品定位与指纹内核策略](product-vision-and-fingerprint-strategy.md) | 战略与内核演进基线（本文档） | 宿主隔离标准、100% 零 CDP 原则、内核选型与阶段规划 |
| [DECISIONS.md](DECISIONS.md) | 关键架构与产品决策 | 已敲定方案取舍与被否决替代方案 |
| [LESSONS.md](../LESSONS.md) | 实战经验库 | 高代价踩坑、隐含约束与可复用经验 |
| [AGENTS.md](../AGENTS.md) | AI 协作与工程红线 | 开发约束、代码规范与不可突破的产品边界 |
| [CHANGELOG.md](../CHANGELOG.md) | 全版本变更记录 | 由 `docs/changelogs/*.md` 自动聚合生成 |
