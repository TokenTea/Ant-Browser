# DOCS.md

项目文档体系的治理约束与分层规则。本文件属于 L0 基准，修改需要用户批准并登记 `baseline.lock`。

## 文档分层（按“谁说了算”划分）

| 层 | 文档 | 谁能改 | 改动方式 | 自动检查 |
|---|---|---|---|---|
| **L0 基准** | `DOCS.md`、`DESIGN.md`、`docs/product-vision-and-fingerprint-strategy.md`、`docs/ARCHITECTURE.md`、`docs.policy.toml`、`scripts/ops/check-docs.py` | 仅用户 | Agent 提议 → 用户当轮批准 → 改文件 → `--accept-baseline` | `baseline.lock` 哈希锁（C2） |
| **L1 规则** | `AGENTS.md` | 用户，或提议后用户批准 | 精简约束，避免长篇架构说明 | 行数上限 ≤ 100（C6） |
| **L2 经验与决策** | `LESSONS.md`、`docs/DECISIONS.md` | Agent 可追加 | 只收真实高代价经验或重大否决决策；同教训多次出现后晋升 | 行数上限与字段/晋升检查（C7） |
| **L3 入口与流水** | `README.md`、各子目录 `README.md`、`docs/changelogs/*.md` | Agent 随代码/发版维护 | `README.md` 只留入口；更新日志只写 `docs/changelogs/<版本号>.md` | 白名单与断链（C1/C3/C4） |
| **派生物** | `CHANGELOG.md` | 脚本生成（禁止手改） | 运行 `python scripts/ops/check-docs.py --sync-changelog` | SemVer 聚合一致性（C4） |

## 冲突优先级

`用户当轮指令 > L0 基准 > L1 规则 > 代码现状 > L2 经验与决策 > L3 入口与流水`

执行环境类事实（路径、脚本命令）以仓库真实存在的文件与命令为准；L0 管意图、红线与架构不变量。

## 发现偏离与修改基准流程

代码实现与 L0 基准冲突时，Agent **不得静默修改任何一边**：

1. 停下并报告偏离：指出具体基准条款、代码位置及两者差异。
2. 由用户裁定是改代码还是改基准。
3. 若修改 L0 基准：用户当轮明确批准 → 修改文件 → 运行：

```powershell
python scripts/ops/check-docs.py --accept-baseline --reason "用户<日期>批准：<改了什么>"
```

**禁止行为**：不得未经用户批准运行 `--accept-baseline`；不得为绕过检查修改 `docs.policy.toml`、`scripts/ops/check-docs.py` 或 `baseline.lock`；不得在白名单外新增过程报告（`SUMMARY.md`、`*_v2.md`、交接笔记等）。

## 文档职责唯一来源

| 主题 | 唯一权威位置 | 禁止出现的位置 |
|---|---|---|
| 对外简介、安装与导航 | `README.md` | 不放近期更新、不抄录 `scripts/README.md`、不写手写 TOC |
| 桌面 GUI 视觉与组件规范 | `DESIGN.md` | 不在 `AGENTS.md` 重复色板与间距明细 |
| 产品定位、宿主隔离与内核演进 | `docs/product-vision-and-fingerprint-strategy.md` | 不在 `README.md` 重复展开 Roadmap |
| 模块边界与架构不变量 | `docs/ARCHITECTURE.md` | 不写函数清单、行号或“已完成/待办”等易腐状态词 |
| 重大否决与取舍理由 | `docs/DECISIONS.md` | 不在多个文档分散重复争论已否决方案 |
| 高代价踩坑与隐含约束 | `LESSONS.md` | 不记普通编译报错或代码里一眼能看清的常识 |
| 版本变更日志 | `docs/changelogs/<版本号>.md`（聚合到 `CHANGELOG.md`） | 不再手工编辑 `CHANGELOG.md` 或写进 `README.md` |
| 开发、打包、运维脚本用法 | `scripts/README.md` | 不在根目录 `README.md` 展开全部参数 |

## 新增文档前的四问

1. 它回答的问题，代码、Git 历史或单测能回答吗？能，就不建。
2. 它的变更频率和某份现有文档一致吗？一致，就并入。
3. 过时后能被 `scripts/ops/check-docs.py` 检出吗？不能，就把内容压到最少。
4. 它有明确的边界和归档策略吗？没有，就会只增不删，不建。

## 自动检查脚本（`scripts/ops/check-docs.py`）

需要 Python >= 3.11（仅用标准库）。常用命令：

```powershell
python scripts/ops/check-docs.py                                  # 全量检查，任务结束前须为 0 阻断
python scripts/ops/check-docs.py --sync-changelog                 # 从 docs/changelogs/*.md 聚合生成 CHANGELOG.md
python scripts/ops/check-docs.py --accept-baseline --reason "..." # 仅在用户当轮批准基准改动后执行
```

| 检查项 | 检查内容 | 级别 |
|---|---|---|
| C1 | 文档白名单、`docs/` 份数配额（上限 6 份，不含 `docs/changelogs/`）、过程产物拦截 | 阻断 |
| C2 | L0 基准哈希锁（`baseline.lock`）完整性校验 | 阻断 |
| C3 | Markdown 相对链接有效性（阻断）与反引号代码路径存在性（告警） | 阻断 / 告警 |
| C4 | `docs/changelogs/<SemVer>.md` 首行格式与 `CHANGELOG.md` 聚合一致性 | 阻断 |
| C5 | `docs/ARCHITECTURE.md` 不变量 `check:` 路径有效性及 `manual` 占比统计 | 阻断 |
| C6 | `AGENTS.md` 行数上限（≤ 100 行） | 阻断 |
| C7 | `LESSONS.md` 行数上限（≤ 300 行）、索引一致性、必填字段及重复出现晋升提示 | 阻断 / 告警 |
| C8 | 基准文档易腐内容（行号/状态词告警）与仓库明文凭据扫描（阻断） | 告警 / 阻断 |
