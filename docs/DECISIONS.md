# DECISIONS — 关键架构与产品决策

本文件只记录已敲定并影响代码结构、依赖或流程的重大决定，重点写清**为什么**与**被否掉的替代方案**，避免后续会话反复推翻重来。

## 决定总表

| 编号 | 日期 | 一句话结论 | 状态 | 落盘位置 |
|---|---|---|---|---|
| D1 | 2026-12-10 | 确立完全独立维护路线，不再同步上游 `black-ant/Ant-Browser` | 已生效 | `docs/product-vision-and-fingerprint-strategy.md` |
| D2 | 2026-12-11 | 彻底移除 CDP、自动化脚本与 Launch Server，坚持 100% 零 CDP | 已生效 | `backend/browser_extension_launch_args_test.go` |
| D3 | 2026-12-11 | 收敛为 Windows 单进程 `bin/mihomo.exe` 代理引擎，移除双栈与多端打包 | 已生效 | `backend/internal/proxy/mihomo_manager_test.go` |
| D4 | 2026-12-11 | 桌面端采用单一精调浅色工作台（`DESIGN.md` + Radix UI），移除多皮肤 | 已生效 | `DESIGN.md` |
| D5 | 2026-12-10 | 指纹内核分三阶段演进，阶段一锁定稳定 `fingerprint-chromium` | 已生效 | `docs/product-vision-and-fingerprint-strategy.md` |
| D6 | 2026-12-13 | 变更日志以 `docs/changelogs/<版本号>.md` 为唯一事实源并自动聚合 `CHANGELOG.md` | 已生效 | `scripts/ops/check-docs.py` |
| D7 | 2026-12-14 | 阶段二轻量内核驱动解耦（主力 `aliasmode-chromium` + 兼容备选 `fingerprint-chromium` + 原生 `vanilla-chromium`） | 已生效 | `backend/browser_kernel_driver.go` |
| D8 | 2026-12-18 | 订阅源刷新默认禁用同国家自动替换；备份默认排除内核与瞬态缓存并跳过外部内核还原 | 已生效 | `backend/app_proxy_source_refresh.go` |

---

## D1 确立完全独立维护路线

**为什么**：本仓库核心目标是高价值多账号防关联、宿主彻底隔离与长期稳定画像，而上游长期向自动化编排与外部调用发力，继续频繁合并只会引入大量冗余代码与迁移冲突。

**否掉**：持续跟踪合并上游新特性（已验证在 `1.10.0`、`1.11.0` 合并时造成迁移版本号与本地策略反复冲突）。

**落盘位置**：[产品定位与指纹内核策略](product-vision-and-fingerprint-strategy.md)、`packaging/config.init.yaml`。

## D2 坚持 100% 零 CDP 纯净运行

**为什么**：`--remote-debugging-port` 与外部 CDP 会话链路会引入明显的自动化风控特征，与纯人工多开防关联定位根本冲突；Windows 外部链接路由已能通过单实例唤醒与启动参数实现零 CDP 选实例打开。

**否掉**：保留实例级远程调试开关或提供“开启调试端口后再隐藏”的兼容模式（存在配置误开与特征泄露风险）。

**落盘位置**：`docs/changelogs/2.0.0.md`、`backend/browser_extension_launch_args_test.go`、`backend/app_default_browser_test.go`。

## D3 统一收敛为 Windows 单进程 Mihomo 代理引擎

**为什么**：历史 `xray` + `sing-box` 与独立 `mihomo` 双连接栈并存导致测速、IP 健康检测、桥接复用、预热与代理下载行为长期不一致，维护与打包体积成倍放大；单进程 `bin/mihomo.exe` 配合 `dialer-proxy` 可统一覆盖全协议与 `chain://` 多跳链路。

**否掉**：继续维护多套连接栈或同时支持 macOS/Linux 打包脚本（非 Windows 端缺乏真机闭环验证，分散维护精力）。

**落盘位置**：`bin/README.md`、`backend/internal/proxy/mihomo_manager_test.go`、`.github/workflows/publish-windows.yml`。

## D4 单一精调浅色桌面工作台（`DESIGN.md`）

**为什么**：高频盯屏管理多实例与代理状态需要高信息密度、稳定视觉锚点与统一 Radix UI 交互原语；多皮肤切换增加 CSS 维护成本且容易滋生 Web 后台式排版漂移。

**否掉**：保留浅色/深色/多套配色皮肤切换与自由网页式卡片排版。

**落盘位置**：`DESIGN.md`、`AGENTS.md`。

## D5 指纹内核三阶段演进与阶段一选型

**为什么**：自维护 Chromium C++ 补丁编译与长期维护成本高，阶段一先聚焦外壳层隔离与地区一致性；实查排除 `CloakBrowser`、`Camoufox`、`ovobrowser`、`voidex`、`Chromaphore`，阶段一锁定经实测稳定的 `adryfish/fingerprint-chromium` 并对齐 `backend/fingerprint_capabilities.json`，同时保持标准 `user-data-dir` 兼容以便后续切入阶段二适配层与阶段三精简自有内核。

**否掉**：立即投入重资产全量自编 Chromium，或接入无公开源码/偏自动化补丁的第三方内核。

**落盘位置**：[产品定位与指纹内核策略](product-vision-and-fingerprint-strategy.md)、`backend/fingerprint_capabilities.json`。

## D6 变更日志单一事实源与自动聚合

**为什么**：`.github/workflows/publish-all.yml` 已优先读取 `docs/changelogs/<版本号>.md` 生成 Release Notes，手工同时维护 `README.md`、`CHANGELOG.md` 与 `docs/changelogs/` 三处必然产生版本遗漏与格式分裂。

**否掉**：以根目录 `CHANGELOG.md` 手工编辑作为主源（单文件随版本增长后易误改旧版本并引发分支冲突）。

**落盘位置**：`scripts/ops/check-docs.py`、`DOCS.md`、`CHANGELOG.md`。

## D7 轻量内核驱动适配解耦（Stage 2）

**为什么**：单一绑定 `adryfish/fingerprint-chromium` 的私有参数名与 `144+` 版本变更规则，会导致版本演进受制于单家上游；在外壳层保持统一实例画像意图，通过薄驱动接口 `browserKernelDriver` 按 `Core.EngineType`（支持手动指定或零子进程静态识别）映射到 `aliasmode-chromium`（v1.14.0 起晋升为主力推荐内核 · GPL-3.0 · 支持本地便携打包，CI 发行包不捆绑且支持按需一键下载）、`fingerprint-chromium`（传统兼容备选）与 `vanilla-chromium`（本机 Chrome/Edge 原生零指纹参数模式），可立即获得三条互不绑架的路径并平滑承接阶段三自维护内核，同时不触动存量实例 `user-data-dir` 与配置。

**否掉**：引入重型内核插件系统、在公开 CI 发行包中默认捆绑大容量/GPL-3.0 浏览器内核，或在 UI 中为仍在高频变动的 `aliasmode` 实验开关堆砌专属配置控件。

**落盘位置**：`backend/browser_kernel_driver.go`、`backend/internal/browser/core_engine.go`、`frontend/src/modules/browser/pages/CoreManagementPage.tsx`。

## D8 订阅源刷新防漂移与备份范围收敛

**为什么**：① 订阅源刷新若在名称与地址均失配时默认按同国家 1:1 替换，会导致实例在无感知情况下静默切换出口节点并破坏账号环境稳定性，因此改为按源显式开关 `allow_country_match`（默认关闭），并在节点配置变更时清空过期延迟与 IP 健康指标；② 备份包默认纳入 `chrome/` 与浏览器瞬态缓存会显著膨胀体积且在跨机/定时场景拖慢归档，同时定时备份遇运行中实例直接失败会导致长期漏备，因此默认 `IncludeCores: false`、跳过瞬态目录与缓存、定时备份自动跳过运行中实例并记录提示、还原阶段阻断向应用根目录之外写入外部内核（保留 OpenList 与 S3 远程备份渠道）。

**否掉**：维持订阅源无条件同国家回退替换、默认将全部浏览器内核与缓存打入备份包，或删除 OpenList / S3 远程备份渠道。

**落盘位置**：`backend/app_proxy_source_refresh.go`、`backend/internal/backup/spec_scope.go`、`backend/app_backup_archive.go`、`backend/app_backup_scheduler.go`、`backend/app_backup_file_import.go`。
