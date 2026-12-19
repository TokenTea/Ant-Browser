# 运行时数据目录（`data/`）

本目录为本地运行时数据根目录，默认受 `.gitignore` 忽略（仅保留本说明文件），不提交到 Git 仓库。

常见子目录与文件说明：

- `app.db`（及 WAL 附属文件 `app.db-wal` / `app.db-shm`）：SQLite 主数据库，保存实例配置、代理节点、分组、标签、书签与插件记录
- `logs/`：应用运行日志（按配置开启文件写入时生成 `app.log`）及生命周期诊断日志
- `extensions/`：用户导入扩展插件目录（含 `packages/` 安装包缓存）
- `diagnostics/`：只读退出诊断监视器日志与异常退出采样记录（`incidents/`）
- `<userDataDir>/`：各个浏览器实例相互隔离的 Chromium `user-data-dir` 目录
