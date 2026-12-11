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

以“中国或日本 Windows 宿主机运行纯美国 Windows 用户画像”为标杆场景，影响隔离效果的 7 个关键层面与当前仓库（基于 `fingerprint-chromium` 内核 + 外壳逻辑）能力边界如下（标注「已验证」与「当前边界」）：

| 层级 | 中/日宿主常见穿透风险 | 当前实现与覆盖状况 | 责任归属 |
| --- | --- | --- | --- |
| **1. 网络出口 / DNS / WebRTC** | 出口 IP 在美，但 DNS 解析或 WebRTC ICE 暴露宿主真实网络 / 局域网 IP | **基本覆盖**：统一采用单进程内置 `bin/mihomo.exe` 代理引擎（支持单节点与 `chain://` 多跳 `dialer-proxy`）、桥接 DNS 闭环，默认注入 `--disable-non-proxied-udp`（见 [profile_fingerprint_defaults.go](../backend/internal/browser/profile_fingerprint_defaults.go)），并对本地登录回调自动放行 `localhost`/`127.0.0.1` bypass | 外壳 + 内核 |
| **2. 语言 / `Accept-Language` / `Intl`** | `navigator.languages` 或 `Intl` 格式化残留 `zh-CN` / `ja-JP` 宿主区域 | **大部分覆盖**：启动前根据地区画像写入 `Preferences` 语言偏好（见 [app_instance_start_prepare.go](../backend/app_instance_start_prepare.go)）；仍需持续核查 Worker / 子上下文中的 `Intl` 与 HTTP 头完全一致 | 外壳 + 内核 |
| **3. 时区与地理位置** | 代理出口在美西但时区仍为东八区 / 美东；`Geolocation` 接口泄露或异常 | **半覆盖**：`--timezone` 已在内核生效；但 `fingerprint-chromium` 148 中 `--fingerprint-location` 仅注册了参数名、无对应实现（空开关），且外壳需强化与代理出口城市/州的联动校验 | 外壳校验 + 内核 |
| **4. 系统语音包 (`speechSynthesis.getVoices()`)** | **高危暗坑**：中文 Windows 默认返回 `Microsoft Huihui / Yaoyao (zh-CN)`，日文返回 `Haruka (ja-JP)`，美区真机应为英文语音列表 | **未覆盖**：`fingerprint-chromium` 148 公开补丁中无此拦截，网页可直接读出宿主语音包 | **内核必做** |
| **5. 系统字体指纹** | **头号暗坑**：中/日系统预装微软雅黑、宋体、Yu Gothic、Meiryo 等东亚字体，而纯正美区 Windows 通常不含这些语言包字体 | **仅微扰、未隔离**：`fingerprint-chromium` 仅做字体渲染扰动，未按目标地区做宿主字体白名单/屏蔽隔离 | **内核必做** |
| **6. 硬件 / GPU / Canvas / WebGL / WebGPU / Audio** | 同实例指纹飘移、Canvas 噪声破坏回读一致性、硬件能力与声称系统矛盾、缺失 WebGPU / MediaDevices 隔离 | **基础覆盖**：`fingerprint-chromium` 提供 seed 映射与内置 GPU 参数表，但存在跨大版本参数破坏性变更（如 144 移除独立 GPU 参数、150 出现 Canvas 噪声越界崩溃反馈，见 [fingerprint_capabilities.json](../backend/fingerprint_capabilities.json)），且缺 WebGPU/MediaDevices | 内核 |
| **7. 屏幕 / DPI / 键盘布局** | 屏幕参数无效、`navigator.keyboard` 返回宿主键盘布局、高分屏缩放特征异常 | **未覆盖**：`fingerprint-chromium` 148 中屏幕宽高与缩放比为空开关，且无键盘布局隔离 | **内核必做** |

---

## 四、浏览器内核策略与分阶段演进路线

### 现阶段内核选用原则

- **近期策略（先稳用现有生态，不急于重资产自编）**：继续配套 `adryfish/fingerprint-chromium`，**锁定经过实测稳定的版本**（避开 `150` 已记录的 Canvas 噪声崩溃风险），只传递经 [fingerprint_capabilities.json](../backend/fingerprint_capabilities.json) 实测有效的最小参数集，不依赖空开关参数。
- **数据结构防锁定原则**：保持标准 Chromium `--user-data-dir` 目录结构与原生持久化文件兼容，确保将来切换到其他同代 Chromium 内核或自维护内核时，现有实例的 Cookie、扩展与会话数据可以平滑承接。
- **零 CDP 底线**：不论底层内核本身是否带反检测补丁，面向高价值账号的默认运行模式始终坚持零 CDP，不依赖“先开调试端口再做隐藏”。

### 内核生态调研结论归档（截至 2026-12-10 已核实事实）

| 内核 / 项目 | 引擎与许可 | 公开源码实查结论 | 评估结论 |
| --- | --- | --- | --- |
| **`adryfish/fingerprint-chromium`** | Ungoogled Chromium<br>`BSD-3-Clause` | 延迟开源策略：`main` 分支无源码，`144`/`148` 历史分支完整公开补丁源码，`150` 尚未释放。`148` 分支共 18 个指纹 patch（约 220 KB，其中 `011-gpu-info.patch` 占 122 KB），含 4 个偏自动化补丁与 4 个仅声明未实现的空开关 | **阶段一继续沿用**：生态与现有参数体系成熟，锁稳定版本使用并警惕自动化残余特征 |
| **`aliasmode/aliasmode-chromium`**（接续 `heretic-tech/apostate`） | 标准 Chromium 159<br>`GPL-3.0` | 全量公开 `patches/`（150+ 个有序 C++ 补丁）、构建脚本与 `MANIFEST.lock`；强调单 seed 整机一致、跨版本保持画像、QUIC/WebRTC 走 SOCKS5、回环端口屏蔽与零自动化痕迹 | **优先实测候选**：若后续需替换预编译内核，优先对 Win x64 版做检测站与业务站点对比实测；需留意 `GPL-3.0` 分发边界及项目较新带来的稳定性观测 |
| **`furyteamtop/fury-antidetect-browser`（`fury-core`）** | 标准 Chromium 158<br>主仓 `AGPL-3.0` / `core/patches/` 为 **`BSD-3-Clause`** | 公开 `core/patches/` 下 50+ 个模块化补丁，覆盖语音包、字体过滤、MediaDevices、Widevine、跨机加密密钥 `os_crypt` 等，但不走普通 `--fingerprint-*` CLI 参数而使用专用句柄协议 | **核心自研参考源**：`core/patches/` 采用宽松的 `BSD-3-Clause`，非常适合作为未来自维护内核补丁的裁剪参考 |
| **已排除 / 避雷项** | `CloakBrowser` / `Camoufox` / `ovobrowser` / `voidex` / `Chromaphore` | - `CloakBrowser` 与 `Camoufox`：已本地实测，效果未达预期<br>- `ovobrowser`：仓库仅文档与示例，无公开 C++ 源码或补丁<br>- `voidex`：无源码且已长期停更<br>- `Chromaphore`：大量补丁面向 AI Agent 鼠标与截屏自动化 | **不采用 / 避雷** |

### 分阶段演进路线

1. **阶段一：外壳层稳定性与地区一致性加固（当前重心）**
   - 强化地区画像、代理出口 IP 归属地、时区、语言偏好的自动对齐与错配预警，在内核支持范围内消灭“美区 IP + 东八区 / 中文偏好”等低级穿帮；
   - 完善宿主环境泄露观测与能力边界提示（清晰区分外壳已拦截与待内核补齐的能力项）；
   - 持续打磨默认浏览器外部链接零 CDP 路由、实例生命周期保护与本地备份迁移稳定性。
2. **阶段二：内核驱动适配解耦**
   - 将当前耦合于 `fingerprint-chromium` 参数名的启动构造逻辑抽离为轻量驱动层（例如区分原生 Chromium、锁定版 `fingerprint-chromium` 与候选开源指纹内核），同时保留面向极高真实性单开场景的“零指纹参数原生内核模式”。
3. **阶段三：自主可控精简指纹内核（条件成熟后启动）**
   - **架构选型**：跳过 Ungoogled Chromium（避免双层补丁冲突及编解码/DRM 特征缺失），直接基于标准 Chromium 源码叠加轻量去遥测补丁；
   - **补丁体量控制**：结合 `adryfish` 148 与 `fury-core` 的 `BSD-3-Clause` 补丁经验，收敛出约 20 个专注“纯人工多开防关联”的核心补丁，剔除不需要的自动化相关补丁；
   - **维护节奏**：先聚焦 Windows x64，按每 3~4 个月跳版本节奏使用按需高配云主机编译；
   - **优先攻克 4 块宿主穿透短板**：
     1. `speechSynthesis.getVoices()` 按目标地区隔离（彻底切断 `zh-CN`/`ja-JP` 语音包泄露）；
     2. 系统字体按目标地区白名单屏蔽东亚宿主字体；
     3. 补齐屏幕参数 / DPI / 地理位置 / `MediaDevices` 的真实闭环实现；
     4. 跨大版本稳定的硬件画像映射与安全一致的 Canvas 噪声。

---

## 五、仓库文档地图

| 文档 | 定位 | 说明 |
| --- | --- | --- |
| [README.md](../README.md) | 项目总览与使用入门 | 项目定位、安装运行、构建打包与导航入口 |
| [DESIGN.md](../DESIGN.md) | 桌面 GUI 设计合约 | 国际浅色桌面风格规范、色板 Token 与 Anti-Slop 约束 |
| [产品定位与指纹内核策略](product-vision-and-fingerprint-strategy.md) | 战略与内核演进基线（本文档） | 宿主隔离标准、100% 零 CDP 原则、内核选型与阶段规划 |
| [AGENTS.md](../AGENTS.md) | AI 协作与工程红线 | 开发约束、代码规范与不可突破的产品边界 |
| [CHANGELOG.md](../CHANGELOG.md) | 全版本变更记录 | 各版本发布历史（分版本归档见 `docs/changelogs/`） |
| [桌面 GUI 设计合约](../DESIGN.md) | 前端桌面视觉与交互规范 | 单一浅色工作台、Radix UI 原语、Anti-Slop 负向清单 |
