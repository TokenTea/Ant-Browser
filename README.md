# Ant Browser

> 面向高价值多账号隔离、宿主环境彻底隔离、用户画像稳定一致与 100% 零 CDP 的桌面指纹浏览器（Windows）。

[![Release](https://img.shields.io/github/v/release/TokenTea/Ant-Browser?sort=semver)](https://github.com/TokenTea/Ant-Browser/releases)
[![Platform](https://img.shields.io/badge/Platform-Windows-blue)](https://github.com/TokenTea/Ant-Browser/releases)
[![Issues](https://img.shields.io/github/issues/TokenTea/Ant-Browser)](https://github.com/TokenTea/Ant-Browser/issues)

当前版本：`1.12.0` · 2026-12-11

## 推荐内核项目

Ant Browser 现阶段默认配套使用的浏览器内核，来源于开源项目 [fingerprint-chromium](https://github.com/adryfish/fingerprint-chromium)（建议锁定经过实测稳定的版本，避开已知高版本噪声回归问题）。

如果你正在寻找可直接下载和维护的指纹内核版本，建议先查看它的 Releases 页面：

- <https://github.com/adryfish/fingerprint-chromium/releases>

关于宿主环境隔离边界（如中/日宿主机模拟纯美区画像）、零 CDP 基线以及后续多内核演进路线，详见 [产品定位与指纹内核策略](docs/product-vision-and-fingerprint-strategy.md)。

## 目录

- [项目简介](#项目简介)
- [近期更新](#近期更新)
- [更新日志](CHANGELOG.md)
- [核心特性](#核心特性)
- [界面预览](#界面预览)
- [Star History](#star-history)
- [快速开始](#快速开始)
- [常用操作](#常用操作)
- [常见问题](#常见问题)
- [Roadmap](#roadmap)
- [项目文档导航](#项目文档导航)
- [贡献](#贡献)
- [支持与反馈](#支持与反馈)
- [License](#license)

## 项目简介

本项目早期 fork 自 [black-ant/Ant-Browser](https://github.com/black-ant/Ant-Browser)，现已完全独立维护，围绕**防关联稳定性、宿主环境彻底隔离、用户画像长期一致与 100% 零 CDP** 持续演进，适合以下场景：

- 高价值多账号防关联与环境长期稳定养号
- 跨地区宿主隔离（例如在中文 / 日文宿主机上稳定模拟纯美国桌面环境特征）
- 需要独立代理出口与标准 `user-data-dir` 会话沉淀的运营或测试
- 注重本地配置、凭据与用户数据自主可控的团队或个人

核心价值：

- **100% 零 CDP 纯净运行**：彻底移除远程调试端口注入、CDP 协议及自动化脚本链路，避免调试特征触发风控
- **真实且稳定的画像隔离**：一账号一独立实例、一实例一稳定代理，保持地区、语言、时区与硬件画像长期一致
- **透明可控的本地管理**：统一管理浏览器内核、快捷打开码（`Ctrl+K`）、插件持久化、实例快照与本地/远程备份恢复

## 近期更新

### 1.12.0 · 2026-12-11

- 独立维护与 100% 零 CDP：移除自动化脚本、Launch Server 与远程调试端口注入，保留 Windows 默认浏览器外部链接零 CDP 路由与多开隔离。
- Windows 单进程 Mihomo 代理引擎：统一由 `bin/mihomo.exe` 承载全协议代理与 `chain://` 多跳链式代理（`dialer-proxy`），实例启动、测速、IP 健康检测、预热与代理下载全链路统一，移除历史 `xray`/`sing-box` 双栈与多端打包脚本。
- 桌面端 GUI/UX 全面重构：依据 `DESIGN.md` 建立单一精调浅色专业桌面工作台与 Radix UI 原语，全页面严格左对齐轴线（`1440px`/`1080px`）、多 Tab 弹窗定高防抖、表格撑满与弹性滚动链路修复，默认窗口调整为 `1440×900`（最小 `1200×720`）。
- 发布与更新流水线：升级为 Windows + Mihomo 单端自动构建发布，产出 NSIS 安装包、便携 ZIP 与 `update-manifest.json`。

### 1.11.0 · 2026-12-10

- 上游合并：并入 black-ant/Ant-Browser 至 `v1.9.8-beta.1`（`3a82c05`，含 `1.9.7` 正式版及应用内更新链路），带来应用内检查更新/按版本下载/退出静默安装、指纹内核能力表、代理引用自愈与异常节点清理、桥接 DNS 闭环。
- 默认浏览器路由：支持在 Windows 上一键注册/还原系统默认浏览器并直达默认应用设置页，外部链接与 CLI 登录回调弹窗选择实例或系统浏览器，全程零 CDP，并自动放行代理实例 `localhost`/`127.0.0.1` 本地回调。
- 单实例与保护：修复 Windows 单实例文件锁偏移导致次进程唤醒无法读取 IPC 端口的问题；运行中实例与被引用内核禁止删除，实例配置改为单条写入和批量事务保存。
- 数据迁移：上游代理绑定失效原因字段顺延为 v35，本地远程调试字段保持 v34，兼容已有 1.10.0 数据库。
- 本地保留：远程调试开关（默认关闭）、地区画像与代理定位、不强制追加检测书签、更新检查默认指向 `TokenTea/Ant-Browser`。

### 1.10.0 · 2026-11-10

- 上游合并：并入 black-ant/Ant-Browser 1.9.1，新增代理虚拟分组、实例动态代理、订阅定时刷新与节点对齐、插件加载机制重构、启动期数据库自愈和手动更新检查。
- 本地保留：实例级远程调试开关、地区与硬件指纹画像、代理定位备用地区、运行中实例禁止修改配置。
- 书签策略：默认书签不强制追加指纹检测与检测站点，并合并删除标记，备份导入后已删除书签不会复活。
- 数据升级：迁移链重排（远程调试字段调整为 v34），启动期按实际表结构自愈，兼容本地 1.9.1 数据库。
- 更新与发布：GitHub Release 更新检查、项目链接和发布流水线指向 TokenTea/Ant-Browser。

### 1.9.1 · 2026-09-23

- 地区画像：补齐美国、英国、德国、日本、韩国、新加坡、香港、台湾、印度、加拿大和俄罗斯的常用浏览器画像模板。
- 硬件画像：逻辑处理器快捷候选收敛为 8 / 12 / 16 / 24 / 32，同时保留自定义输入。
- 代理定位：热门地区备用选项和精确 IANA 时区解析覆盖同步完善。

### 1.9.0 · 2026-09-22

- 实例级远程调试：默认关闭，普通浏览器启动不再自动注入远程调试端口；自动化 Demo 按需显式开启。
- 实例配置安全：修复运行中实例删除、配置编辑和用户数据根目录迁移时的状态保护。
- 默认书签：指纹检测页不再固定出现在书签中，用户可以自行管理检测入口和启动行为。
- 数据一致性：SQLite、配置文件、备份导入和实例复制统一保存远程调试开关。

### 1.8.0 · 2026-09-03

- 备份渠道：支持本地、OpenList 和 S3（含兼容服务）三种备份位置。
- 备份范围：支持全量备份，也支持按实例选择性备份；远程历史支持扫描、下载和恢复。
- OpenList 定时备份：支持每日执行时间、最近执行状态和失败反馈；实例仍在运行时跳过本次任务。
- 凭据保护：OpenList Token、S3 访问凭据仅保存到本地敏感配置 `backup.local.yaml`，界面默认脱敏并支持按需显示。
- 恢复安全：备份包增加清单校验、路径校验和解压限制；恢复保留兼容字段，并按当前机器重新映射实例与外部内核路径。
- 代理连接栈：明确区分 `xray` + sing-box 组合栈与独立 `mihomo` 栈，统一代理测速、连通性、预热和运行时下载流程。
- 设置维护：新增系统设置重置，并增加定时备份的配置保护；开发入口整理为 `bat\dev.bat` 和 `scripts/dev.sh`。

### 1.7.0 · 2026-08-17

- 实例窗口标识：Windows 运行实例使用独立窗口图标，右上角显示 1-10 / A-Z 角标，窗口标题左侧同步显示运行码
- 应用图标：统一桌面快捷方式、应用窗口与侧边栏 Logo 的白色背景和蓝色指纹线稿标识
- 全局备份与恢复：覆盖应用配置、数据库和浏览器数据，仅支持保留现有数据的合并导入、进度展示和导出日志
- OpenList 备份渠道：配置归档到 `backup.channels.openlist`，使用 Token 认证；Token 仅保存在本地敏感配置 `backup.local.yaml`
- S3 渠道配置：增加 AWS S3 及兼容服务的 Endpoint、Region、Bucket、对象前缀、Path Style 和访问凭据配置；完整远程备份流程在 1.8.0 完善
- 备份恢复一致性：保留数据库迁移字段，兼容旧版本备份列缺失，按当前机器归一化实例/内核路径并按 `coreId` 映射外部内核
- 维护安全：浏览器停止失败时中止备份导入，避免未完成的维护操作继续写入数据
- 通知中心：支持按全部、未读、错误和警告筛选，批量标记已读、清空通知和跳转相关页面
- 运行稳定性：改善浏览器异常退出、停止状态、托盘操作以及应用启动和关闭阶段的反馈
- 退出诊断：新增应用生命周期日志和 Windows 只读退出诊断监视器，便于定位异常退出问题
- 代理兼容：修复 Clash 配置中 `null` 值导致的导入解析失败

### 1.6.0 · 2026-08-11

- 插件持久化：支持保存插件安装包、安装记录和实例插件配置，实例启动时自动恢复已配置插件
- 插件迁移：实例备份导入后自动修复插件安装目录、安装包和运行备份路径
- 指纹处理：跨平台画像使用宿主真实字体避免中日韩文字缺失，删除实例时同步清理指纹检测缓存
- 窗口启动：保留配置的启动窗口尺寸，仅在超出桌面工作区时收缩


### 1.5.0 · 2026-07-25

- 代理增强：支持 HTTPS 代理桥接，完善代理导入、测速和连接可用性处理
- 实例安全：增加实例删除数据审计，避免误删用户数据目录时缺少确认依据
- 会话恢复：新增实例最近会话恢复配置，创建、复制、更新和启动流程保持一致
- 启动服务：补充启动 API 服务端口设置，设置页可查看当前地址并保存偏好端口
- 界面优化：精简代理池导入流程，新增代理池使用说明入口，减少页面信息堆叠

### 1.4.0 · 2026-07-15

- VPN 优化：完善代理/VPN 检测展示，可直接查看配置代理、认证状态、浏览器出口 IP、ASN/网络、多源归属冲突和来源明细，避免单一 IP 库误判
- 指纹优化：优化指纹检测页的基线、修改前后对比、自动刷新和启动逻辑；Linux / macOS 指纹环境自动切换英文，避免中文字体缺失导致方块字
- 移除控制台栏目，应用启动后直接进入实例列表，减少无用入口
- 增强观测能力：提供指纹识别页面

### 1.3.0 · 2026-06-23

- 自动化增强：完善自动化脚本导入、运行、目标实例选择和执行记录管理，提升多实例自动化编排能力
- 插件管理：新增插件包管理能力，支持插件安装、导入、启停、删除、实例限制和单实例插件配置
- VPN 优化：优化代理/VPN 连接链路，完善 Xray、sing-box、Mihomo 等连接栈的启动、测速、检测和预热能力
- 实例迁移：支持实例导入导出，可将实例配置和完整浏览器用户数据目录打包迁移到新环境
- 代理适配：实例导入时按代理名称匹配本地同名代理，匹配不到或同名不唯一时自动清空代理
- 界面优化：优化实例列表、关键字展示、操作菜单和导入导出入口，减少页面拥挤和无效信息

### 1.2.0 · 2026-05-09

- 重点升级接口调用：Launch API 补齐实例增删改查、按 code / selector 启动、runtime session / status / stop 和统一 CDP 入口，方便外部系统直接调用浏览器能力
- 完善自动化接口链路：脚本执行支持 selector / params 覆盖和 `timeoutMs` 超时控制，双实例 runtime 流程支持超时取消与错误返回
- 增强代理池：新增链式代理导入、编辑和预览能力，支持 HTTP / SOCKS5 两层链路，并优化直连代理批量导入
- 优化代理检测：新增测速目标、IP 健康检测目标和桥接启动超时配置，链式代理也可以参与测速与健康检测
- 改进实例启动：代理异常时支持本次直连启动，不修改实例原有代理配置；默认代理池只保留直连节点
- 升级书签能力：新增 IP 检测站点默认书签，支持设置启动时自动打开，并可同步到已有未运行实例

### 1.1.0 · 2026-03-19

- 完善 Linux 支持：补齐 Linux 环境下的开发、打包、安装、启动与运行链路，并持续修复安装版启动与退出稳定性问题
- 补齐 macOS unsigned 内测构建链路：支持在原生 macOS 主机上打包 `.app` / `.zip`，并将用户状态目录放到 `~/Library/Application Support/ant-browser`
- 新增 SOCKS 代理测试支持：SOCKS 代理能力已进入测试阶段，后续会继续验证稳定性与兼容性
- 实验性支持接口触发浏览器：支持通过接口启动浏览器实例，便于后续接入自动化流程

完整历史版本记录见 [CHANGELOG.md](CHANGELOG.md)。

## 源码分支说明

- `master`：面向开发者的干净基线分支，不提交 `data/app.db`、实例目录或其他用户数据。首次启动时会自动初始化空数据库。
- `user_data`：在 `master` 基础上额外提交一份 `data/app.db` 测试快照，便于演示、联调和复现问题。
- 代理运行时 `bin/xray.exe`、`bin/sing-box.exe` 已随源码仓库提供；开发和发布打包不需要再单独下载这些运行时文件。

## 核心特性

- 100% 零 CDP 基线：彻底剥离 `--remote-debugging-port`、CDP 会话注入与自动化脚本模块，纯净模拟人工多开
- 默认浏览器外部链接路由：支持 Windows 一键注册/还原系统默认浏览器，拦截 CLI/外部链接回调时弹窗选实例，全程零 CDP
- 地区画像与隔离管理：支持地区画像与代理定位、标准 `user-data-dir` 隔离，支持创建、编辑、启动、停止、重启、克隆和保护删除
- 代理池与连接栈隔离：统一维护代理节点（含 Clash 导入、链式代理、虚拟分组与订阅对齐），严格按 `xray`（Xray + sing-box）与 `mihomo` 双栈执行测速、健康检测与预热
- 内核管理与能力对齐：支持维护多版本 Chrome 内核并对照 [内核能力支持表](backend/fingerprint_capabilities.json) 避免依赖无效开关
- 快捷启动与检索：支持实例 Code 与 `Ctrl + K` 快速启动，按标签、关键字、状态、代理、内核、分组、默认书签管理
- 插件、快照与备份恢复：支持按实例隔离加载插件、实例快照与 ZIP 导出导入，以及本地、OpenList、S3 多渠道定时备份恢复
- 敏感凭据与本地存储：OpenList Token、S3 凭据仅存 `backup.local.yaml`（界面脱敏），所有实例数据保存在本地自主可控

## 界面预览

### 1. 实例列表

<img src="images/readme/002-实例列表.png" alt="实例列表" width="100%" />

对应功能点：

- 统一查看和管理所有浏览器实例
- 按状态、代理、内核、分组、关键字筛选实例
- 支持 `新建配置`、启动、停止、重启、配置、克隆、删除
- 给实例分配快捷打开码，后续可以直接快速启动

### 2. 代理池配置

<img src="images/readme/003-设置代理池.png" alt="代理池配置" width="100%" />

对应功能点：

- 统一管理代理节点
- 支持按协议、分组筛选代理
- 支持手动维护代理和导入 Clash
- 支持查看延迟、IP 健康并挑选可用节点

代理连接栈规则：

- `default_connector_type` 只有两套连接栈：`xray` 和 `mihomo`。
- `xray` 表示 Xray + sing-box 组合栈：Xray 负责 vmess/vless/trojan/shadowsocks/链式代理等，sing-box 负责 hysteria2/tuic/anytls 等协议。
- `mihomo` 表示独立 Mihomo 栈：需要桥接的代理统一走 mihomo。
- 实例启动、代理测速、真实连通性、IP 健康、预热和插件下载代理必须按当前连接栈执行；不得在 `xray` 组合栈和 `mihomo` 栈之间自动混用。
- 详细约束见 [VPN / 代理协议审计报告](docs/audits/vpn-protocol-audit-report.md)。

### 3. 代理生效验证

<img src="images/readme/004-自定义代理.png" alt="代理生效验证" width="100%" />

对应功能点：

- 启动实例后访问 IP 检测网站验证代理是否真正生效
- 检查 IP 地区、ASN、运营商和风险值等信息
- 用于确认当前实例是否已经走目标代理出口

## Star History

<a href="https://www.star-history.com/?repos=TokenTea%2FAnt-Browser&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=TokenTea/Ant-Browser&type=date&theme=dark&legend=top-left" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=TokenTea/Ant-Browser&type=date&legend=top-left" />
    <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=TokenTea/Ant-Browser&type=date&legend=top-left" />
  </picture>
</a>

## 快速开始

### 环境要求

- 操作系统：
  - Windows 10 / 11（64 位）
  - Linux（amd64 / arm64）
  - macOS（amd64 / arm64，当前为 unsigned 内测包）
- 建议内存：8 GB 及以上
- 建议磁盘空间：2 GB 以上

### 下载与运行

1. 前往 Releases 页面下载最新版本：<https://github.com/TokenTea/Ant-Browser/releases>
2. 安装版直接运行 `AntBrowser-Setup-*.exe`
3. 便携版解压后运行 `ant-chrome.exe`
4. Linux 包下载后可直接安装 `ant-browser_<version>_<arch>.deb`，或解压 `tar.gz` 后运行 `ant-chrome`
5. macOS unsigned 包解压后运行 `AntBrowser-<version>-macos-<arch>.app`；如被 Gatekeeper 拦截，请对本机测试包执行 `xattr -dr com.apple.quarantine <app路径>` 后再打开

### 从源码运行

1. 开发默认使用 `master` 分支；该分支不带测试用户数据，适合作为日常开发基线。
2. 如需带测试库的演示环境，请切换到 `user_data` 分支。
3. Windows 统一执行 `bat\dev.bat`；默认是 `stable` 静态资源模式，需要热更新时使用 `bat\dev.bat live`，需要受限内存复现时使用 `bat\dev.bat limited`。
4. Windows 运行时使用 `bin/xray.exe`、`bin/sing-box.exe`；Linux 运行时使用 `bin/linux-<arch>/xray`、`bin/linux-<arch>/sing-box`；macOS 运行时使用 `bin/darwin-<arch>/xray`、`bin/darwin-<arch>/sing-box`。
5. 运行时文件采用“仓库固定 + 哈希校验”，校验清单在 `publish/runtime-manifest.json`，固定来源清单在 `publish/runtime-sources.json`。
6. 如需刷新 Linux / macOS 运行时，执行 `python3 tools/runtime/sync-runtime.py --target <target>`（会按固定来源下载、校验归档并更新 manifest）。

开发模式说明：

- `bat\dev.bat`：默认 `stable` 模式，先构建 `frontend/dist`，再以静态资源模式启动 Wails
- `bat\dev.bat stable`：先构建 `frontend/dist`，再以静态资源模式启动 Wails，不依赖外部 Vite dev server
- `bat\dev.bat live`：启动 Vite watcher，并通过 `-frontenddevserverurl` 接入桌面壳
- `bat\dev.bat limited`：在 `live` 基础上为 watcher 与其子进程附加 Windows Job Object 内存限制
- Linux shell 入口：`./scripts/dev.sh` 默认使用 `stable`，也可传入 `live` 或 `help`
- 如需为依赖下载配置代理，可在启动前设置 `DEV_PROXY_URL`、`DEV_NO_PROXY`、`DEV_GOPROXY`

### Windows 发布打包（源码）

Windows 发布脚本默认保持原有 NSIS 安装包行为，也可以生成便携 ZIP，或一次生成两种产物：

```powershell
bat\publish.bat zip
bat\publish.bat both
bat\publish.bat -Target WINDOWS -WindowsFormat INSTALLER
bat\publish.bat -Target WINDOWS -WindowsFormat PORTABLE
bat\publish.bat -Target WINDOWS -WindowsFormat BOTH
```

省略 `-WindowsFormat` 时等同于 `INSTALLER`。`zip` 快捷命令只生成便携 ZIP，`both` 快捷命令同时生成安装包和便携 ZIP。安装包和便携 ZIP 输出到 `publish\output\`。

### Linux 发布打包（源码）

Linux 发布脚本位于 `publish/linux/`。

```bash
bash publish/linux/publish-linux.sh --arch amd64
bash publish/linux/publish-linux.sh --arch arm64
```

详细说明见 [publish/linux/README.md](publish/linux/README.md)。

### macOS unsigned 发布打包（源码）

macOS 发布脚本位于 `publish/mac/`，必须在原生 macOS 主机上执行，且目标架构需与主机架构一致。

```bash
bash publish/mac/publish-mac.sh --arch amd64
bash publish/mac/publish-mac.sh --arch arm64
```

脚本会生成 unsigned `.app` 和 `.zip`，适合 PR 验证与内部测试。详细说明见 [publish/mac/README.md](publish/mac/README.md)。

### 准备浏览器内核

代理运行时已经随仓库提供，你只需要准备浏览器内核。

1. 打开应用，进入 `指纹浏览器 > 内核管理`
2. 优先使用应用内下载功能准备内核
3. 如果手动准备内核，请确保目录下存在 `chrome.exe`

建议目录结构：

```text
chrome/
  chrom-142/
    chrome.exe
    ...
```

### 第一次使用建议流程

1. 在 `代理池配置` 中先导入或新增可用代理节点
2. 在 `实例列表` 中点击 `新建配置`
3. 选择实例名称、内核、代理、标签和需要的启动参数
4. 返回实例列表，点击启动按钮运行实例
5. 打开 IP 检测网站，确认代理结果是否符合预期

### 备份与恢复

1. 打开 `系统维护 > 备份与恢复`。
2. 选择 `全量备份`，或选择需要迁移的实例。
3. 选择一个或多个备份位置：本地、OpenList、S3。
4. 从历史列表选择本地或远程备份，可下载并恢复；恢复采用合并方式，不会直接清空现有数据。
5. 需要自动备份时，先配置 OpenList，再设置每日执行时间。

OpenList Token 和 S3 访问凭据保存在应用用户配置目录中的 `backup.local.yaml`，不会写入 `config.yaml`；不要把该文件复制到公共仓库或提交到 git。
Windows 升级或卸载旧版本时，安装器会先将旧安装目录中的 `backup.local.yaml` 迁移到该用户配置目录，避免重装丢失凭据。

## 常用操作

| 目标 | 入口 | 说明 |
| --- | --- | --- |
| 新建浏览器实例 | `实例列表 > 新建配置` | 创建一个新的独立浏览器环境 |
| 配置代理池 | `代理池配置` | 维护代理节点并检查延迟、健康状态 |
| 绑定实例代理 | `实例编辑页` | 给指定实例分配目标代理节点 |
| 启动实例 | `实例列表` | 单击启动按钮即可运行目标实例 |
| 快速打开实例 | `Ctrl + K` | 可按 Code、实例名、标签、关键字快速检索 |
| 管理浏览器内核 | `内核管理` | 新增、编辑、删除和设置默认内核 |
| 验证代理结果 | 启动实例后访问 IP 检测网站 | 核对 IP、地区、ASN、风险值 |
| 备份与恢复 | `系统维护 > 备份与恢复` | 创建本地或远程备份，扫描、下载和恢复历史备份 |
| 设置重置 | `系统维护 > 系统设置 > 重置` | 将可管理设置恢复为默认值 |

## 常见问题

### 1. 应用无法启动怎么办？

先检查浏览器内核路径是否有效，并确认目标目录下存在 `chrome.exe`。

### 2. 实例启动了但代理没有生效怎么办？

先检查代理节点本身是否可用，再确认该实例已经正确绑定代理。建议启动后访问 IP 检测网站复核当前出口。

如果代理池里本地客户端可用节点很多，但 Ant Browser 中“只展示可用”数量明显偏少，先确认当前 `default_connector_type` 是否与本地客户端一致。Ant Browser 不会在 `xray` 组合栈和 `mihomo` 栈之间自动混用；切换连接栈后需要重新测速。

### 3. 实例太多，怎么快速找到目标实例？

可以在 `实例列表` 中按状态、代理、内核、分组、关键字筛选，也可以通过 `Ctrl + K` 使用实例 Code 或名称快速启动。

### 4. 多个账号怎么避免串号？

建议采用一账号一实例、一实例一稳定代理的方式，不要混用浏览器环境，也不要频繁切换同一实例的出口 IP。

### 5. 备份凭据会不会写进配置文件？

不会写入普通 `config.yaml`。OpenList Token 和 S3 访问凭据保存在应用用户配置目录中的本地文件 `backup.local.yaml`，界面读取时默认显示为脱敏值。

## Roadmap

1. **阶段一（当前重心：外壳层稳定性与地区一致）**：强化地区画像、代理出口 IP 归属、时区与语言偏好的一致性校验及错配提醒；持续加固默认零 CDP 体验、默认浏览器回调与宿主泄露观测边界；保持标准 Chromium `user-data-dir` 结构兼容。
2. **阶段二（架构解耦）**：抽象轻量内核驱动适配层，支持原生 Chromium、锁定版 `fingerprint-chromium` 与候选开源指纹内核按需切换。
3. **阶段三（中长期：自主可控精简内核）**：基于标准 Chromium 与精简 BSD-3-Clause 补丁集，按季度维护专注“纯人工多开稳定”的自有内核，重点补齐 `speechSynthesis` 语音包隔离、系统字体按地区隔离、屏幕/DPI/地理位置与跨版本硬件画像稳定。

完整规划与内核调研细节见 [产品定位与指纹内核策略](docs/product-vision-and-fingerprint-strategy.md)。

## 贡献

欢迎通过 Issue 和 Pull Request 参与改进。

- Bug 反馈：请附带版本号、系统版本、复现步骤和截图
- 功能建议：请说明业务场景、预期行为和现有问题
- 文档优化：欢迎直接提交 README、教程和截图说明相关改进

如果是较大改动，建议先开 Issue 对齐需求再提交 PR。

## 项目文档导航

- 产品定位与指纹内核策略：[`docs/product-vision-and-fingerprint-strategy.md`](docs/product-vision-and-fingerprint-strategy.md)
- 桌面 GUI 设计合约：[`DESIGN.md`](DESIGN.md)
- 全版本变更日志：[`CHANGELOG.md`](CHANGELOG.md)
- 代理协议与连接栈规范：[`docs/audits/vpn-protocol-audit-report.md`](docs/audits/vpn-protocol-audit-report.md)
- Windows 开发与发布：[`bat/README.md`](bat/README.md)
- Linux 打包：[`publish/linux/README.md`](publish/linux/README.md)
- macOS unsigned 打包：[`publish/mac/README.md`](publish/mac/README.md)
- 公共发布快照：[`tools/public-release/README.md`](tools/public-release/README.md)

## 支持与反馈

- Releases：<https://github.com/TokenTea/Ant-Browser/releases>
- Issues：<https://github.com/TokenTea/Ant-Browser/issues>
- 致谢上游与开源生态：[black-ant/Ant-Browser](https://github.com/black-ant/Ant-Browser)、[adryfish/fingerprint-chromium](https://github.com/adryfish/fingerprint-chromium)、<https://linux.do/>

## License

本项目源代码使用 [PolyForm Noncommercial License 1.0.0](LICENSE)。该许可仅授予非商业用途，商业使用不在许可范围内。第三方依赖和运行时文件按各自许可证执行。
