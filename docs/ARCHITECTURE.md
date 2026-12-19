# Ant Browser 架构与核心不变量

> 本文件属于 L0 基准，修改须经用户批准并更新 `baseline.lock`。只记录稳定的模块边界与可验证不变量，不写函数清单、行号或进度状态。

## 架构定位

Ant Browser 是面向 Windows 的桌面指纹浏览器工作台，采用 **Wails v2 桌面宿主 + Go 业务与持久化层 + 单进程 Mihomo 代理引擎 + React/Radix UI 前端** 四层结构，围绕「100% 零 CDP、宿主环境彻底隔离、长期稳定一致的用户画像」组织边界。

## 模块依赖图

```mermaid
flowchart TD
    UI[frontend/src React + Radix UI] -->|Wails IPC 绑定| APP[backend/ Go 业务门面]
    MAIN[main.go + internal/] -->|单实例/生命周期/窗口尺寸| APP
    APP --> BR[backend/internal/browser]
    APP --> PX[backend/internal/proxy]
    APP --> DB[backend/internal/database]
    APP --> BK[backend/internal/backup]
    APP --> CFG[backend/internal/config]
    BR --> CHROME[chrome/ 指纹内核进程]
    PX --> MIHOMO[bin/mihomo.exe 单进程核心]
```

## 模块职责边界

| 模块 | 职责范围 | 禁止越界 |
|---|---|---|
| `main.go` 与 `internal/` | Wails 桌面宿主入口、Windows 单实例锁与外部链接激活转发、生命周期日志与窗口尺寸约束 | 不直接承载浏览器配置、代理规则或数据库业务逻辑 |
| `backend/` | 面向前端的 Wails 绑定 API、轻量内核驱动适配层（以 `aliasmode-chromium` 为主力，兼容 `fingerprint-chromium` 与 `vanilla-chromium`）、Windows 本机 Chrome/Edge 一键发现与导入、启动前 `Default/Preferences`（语言与 `webrtc.ip_handling_policy`）持久化、多跳 `chain://` 回环入口端口与桥接端口 `--aliasmode-closed-loopback-ports` 隔离、实例启停并发闸门、保存与启动期防裸连与零 CDP 托管参数清洗、Windows 默认浏览器路由、窗口角标与进程恢复 | 不引入任何 `--remote-debugging-port`、CDP 客户端或外部 HTTP Launch Server，不放行绕过代理或零 CDP 的启动参数 |
| `backend/internal/browser/` | 实例/内核/标签/书签/扩展的持久化与参数构造，对齐 `backend/fingerprint_capabilities.json`（默认注入 `--disable-non-proxied-udp`，不默认注入 Canvas 噪声并在 `144+` 启动时剥离 ClientRects 噪声） | 不静默绕过内核能力表使用已知空开关，不写入 `Secure Preferences` 加载扩展 |
| `backend/internal/proxy/` | 单进程 `bin/mihomo.exe` 生命周期管理、多跳 `chain://` (`dialer-proxy`) 桥接与跳点解析（按驱动支持常规 HTTP 桥接与 `socks5://` UDP/QUIC 桥接）、测速与出口健康检测 | 禁止重新引入 `xray`/`sing-box` 或独立 Go 内置代理栈形成双连接栈 |
| `backend/internal/database/` | SQLite WAL 持久化、按版本有序迁移与启动期列自愈 | 禁止在迁移之外静默丢弃存量用户库字段 |
| `backend/internal/backup/` & `backend/internal/snapshot/` | 实例快照打包、本地/OpenList/S3 备份恢复及 `backup.local.yaml` 敏感凭据隔离（SQLite 模式下代理池凭据不镜像写入普通 `config.yaml`） | 禁止将 OpenList Token、S3 密钥或 SQLite 代理池凭据写入普通 `config.yaml` 或导出至发布包 |
| `frontend/src/` | 遵循 `DESIGN.md` 的单一精调浅色桌面工作台、Radix UI 原语、内核推荐与兼容警示、本机 Chrome/Edge 一键导入交互与状态订阅 | 禁止多皮肤切换、卡片嵌套与绕过 Wails 绑定的本地直连探测 |
| `packaging/` & `scripts/` | Windows NSIS / 便携 ZIP 构建（按用户批准自用策略随包携带 `chrome/` 内置内核如 `aliasmode-chromium-160`）、按 `packaging/runtime-manifest.json` 经 `scripts/runtime/fetch-mihomo.py` 拉取校验最新官方 Mihomo 运行时与文档/运维脚本 | 发布 staging 必须排除本地用户数据（`data/`、`*.db`）、`backup.local.yaml` 及代理池明文凭据 |

## 核心不变量

- I1：100% 零 CDP 纯净运行。实例启动参数构造与默认浏览器外部链接路由均不得注入 `--remote-debugging-port` 或建立 CDP 调试会话。check: backend/browser_extension_launch_args_test.go
- I2：全协议代理与 `chain://` 多跳链式代理统一由单进程 `bin/mihomo.exe` 承载，不引入多套并行代理引擎。check: backend/internal/proxy/mihomo_manager_test.go
- I3：打包与运行目录中的 `bin/mihomo.exe` 不入 Git 源码库，须按 `packaging/runtime-manifest.json` 从官方 Release 拉取并校验 SHA-256 摘要，经运行时脚本核验可执行。check: scripts/runtime/verify-runtime.sh
- I4：默认指纹参数注入 `--disable-non-proxied-udp`（启动前同步落盘 `Default/Preferences` `webrtc.ip_handling_policy`），不默认注入 Canvas 噪声并在 `144+` 剥离 ClientRects 噪声，参数能力以 `backend/fingerprint_capabilities.json` 为准，不依赖已知空开关。check: backend/internal/browser/profile_fingerprint_defaults_test.go
- I5：SQLite 启用 WAL 模式与启动期 schema 自愈迁移，实例保存与备份导入保持事务一致性。check: backend/internal/database/schema_reconcile_test.go
- I6：OpenList Token 与 S3 访问凭据仅保存在本地敏感配置文件 `backup.local.yaml`，不写入普通 `config.yaml`。check: backend/app_backup_local_config_test.go
