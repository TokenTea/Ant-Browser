<div align="center">
  <img src="build/appicon.png" alt="Ant Browser" width="88" height="88" />
  <h1>Ant Browser</h1>
  <p>面向 Windows 的多内核宿主隔离、100% 零 CDP 桌面指纹浏览器工作台。</p>
  <p>
    <a href="https://github.com/TokenTea/Ant-Browser/releases"><img src="https://img.shields.io/github/v/release/TokenTea/Ant-Browser?sort=semver&label=Release" alt="Release" /></a>
    <a href="https://github.com/TokenTea/Ant-Browser/releases"><img src="https://img.shields.io/badge/Platform-Windows_10%2F11_x64-0078D4" alt="Platform" /></a>
    <img src="https://img.shields.io/badge/Stack-Go_%2B_Wails_v2-00ADD8" alt="Go + Wails" />
    <img src="https://img.shields.io/badge/Runtime-Zero_CDP-059669" alt="Zero CDP" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-PolyForm_NC_1.0.0-475467" alt="License" /></a>
  </p>
</div>

**Ant Browser** 围绕**防关联稳定性、宿主环境彻底隔离、用户画像长期一致与 100% 零 CDP** 构建，将多内核浏览器管理、单进程 Mihomo 代理与链式出口、插件持久化、快照与多渠道备份收敛于单一轻量的原生桌面工作台中。

适合高价值多账号隔离、跨地区宿主环境隔离（如在中文 / 日文宿主机稳定呈现纯美区特征）以及注重本地数据自主可控的个人与团队。

## 界面预览

| 实例列表 | 代理池与出口健康检测 |
| :---: | :---: |
| ![实例列表](docs/assets/preview-instances.png) | ![代理池与出口健康检测](docs/assets/preview-proxies.png) |

## 核心能力

- **100% 零 CDP 纯净运行**：全程不启用 `--remote-debugging-port`、CDP 调试协议或自动化注入链路，保持与普通人工浏览一致的运行特征。
- **彻底的宿主环境隔离**：按实例维护独立 `user-data-dir`、地区语言、时区、WebRTC 策略（启动参数与 `Default/Preferences` 双保险）及硬件画像，参数能力以 [`backend/fingerprint_capabilities.json`](backend/fingerprint_capabilities.json) 为准。
- **单进程 Mihomo 代理引擎**：支持主流代理协议与 `chain://` 多跳链式代理（`dialer-proxy`），统一承载实例代理桥接、测速、出口 IP 健康检测与代理下载。构建及发布时自动从官方 `MetaCubeX/mihomo` 最新 Release 拉取并校验 SHA-256 摘要，随发行包内建提供。
- **默认浏览器外部链接路由**：支持注册 / 还原 Windows 系统默认浏览器，外部链接与 CLI 回调弹窗选实例打开，并自动隔离回环地址访问。
- **精调桌面工作台**：单一浅色原生桌面视觉（遵循 [`DESIGN.md`](DESIGN.md)），支持 `Ctrl + K` 快速启动、运行中编辑实例配置、高分屏缩放自适应与悬浮滚动条。
- **扩展、快照与备份恢复**：支持按实例隔离持久化加载扩展插件、实例快照与 ZIP 导入导出，以及本地 / OpenList / S3 多渠道备份与合并恢复；敏感凭据仅落盘于本地 `backup.local.yaml`，不进入主配置或发行包。

### 多内核驱动对比

| 内核驱动 | 定位 | 适用场景 |
| --- | --- | --- |
| `aliasmode-chromium` | **主力推荐（160+）** | 强风控站点、Cloudflare Turnstile 验证、原生字体与语音隔离 |
| `fingerprint-chromium` | 兼容模式 | 兼容 [`adryfish/fingerprint-chromium`](https://github.com/adryfish/fingerprint-chromium) 参数体系与既有配置 |
| `vanilla-chromium` | 本机原生 | 一键发现并复用本机 Chrome / Edge，轻量隔离日常会话 |

## 快速开始

### 系统要求

- Windows 10 / 11（64 位）
- 建议内存 8 GB 及以上、可用磁盘空间 2 GB 及以上

### 下载安装

前往 [Releases](https://github.com/TokenTea/Ant-Browser/releases) 下载最新发行版：

| 发行包 | 说明 |
| --- | --- |
| `AntBrowser-Setup-*.exe` | 标准安装版（默认安装至当前用户目录，免管理员权限） |
| `AntBrowser-*-windows-amd64-portable.zip` | 便携版，解压即用，配置与数据随目录留存 |

> 发行版已内置最新官方校验的 Mihomo 代理核心，默认不随包捆绑 Chromium 浏览器内核以保持包体精简。

### 三步上手

1. **准备内核**：启动应用进入 **内核管理**，下载推荐内核或一键导入本机 Chrome / Edge。
2. **配置代理**：进入 **代理池** 导入节点或配置 `chain://` 多跳链式出口，执行测速与出口 IP 健康检测。
3. **创建并启动实例**：在 **实例列表** 新建实例并绑定内核与代理，启动后核对出口地区、语言与时区特征；日常可通过 `Ctrl + K` 快速检索启动。

## 源码开发与构建

完整脚本说明与参数见 [`scripts/README.md`](scripts/README.md)。

```powershell
# 拉取最新官方 MetaCubeX/mihomo 代理核心并校验 SHA-256
python scripts/runtime/fetch-mihomo.py --target windows-amd64

# 启动本地开发调试（默认静态资源模式）
scripts\dev\dev.bat

# 本地编译 build\bin\ant-chrome.exe
scripts\build\build.bat

# 生成安装包与便携 ZIP（输出至 packaging\output\）
scripts\build\publish.bat both
```

## 文档导航

| 文档 | 内容 |
| --- | --- |
| [`docs/product-vision-and-fingerprint-strategy.md`](docs/product-vision-and-fingerprint-strategy.md) | 产品定位、宿主隔离边界与多内核演进 |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 系统分层、模块职责与核心不变量 |
| [`DESIGN.md`](DESIGN.md) | 桌面 GUI 设计合约与组件规范 |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | 关键架构取舍与已否决方案记录 |
| [`CHANGELOG.md`](CHANGELOG.md) | 版本变更日志（源目录：`docs/changelogs/`） |
| [`scripts/README.md`](scripts/README.md) | 开发、构建、发布、运行时校验与运维脚本说明 |

## 贡献与致谢

- 欢迎通过 [Issues](https://github.com/TokenTea/Ant-Browser/issues) 与 Pull Request 参与改进；提交问题前请脱敏代理凭据、Cookie 与个人配置，并附上版本号、Windows 版本与内核类型。
- 致谢开源社区与相关项目：[black-ant/Ant-Browser](https://github.com/black-ant/Ant-Browser)、[adryfish/fingerprint-chromium](https://github.com/adryfish/fingerprint-chromium)、[MetaCubeX/mihomo](https://github.com/MetaCubeX/mihomo)、[Wails](https://github.com/wailsapp/wails)。

## License

本项目源代码遵循 [PolyForm Noncommercial License 1.0.0](LICENSE)（仅授予非商业用途许可，商业使用不在许可范围内）。第三方依赖与运行时组件按各自许可证执行。
