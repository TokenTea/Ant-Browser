# 运行时代理目录（`bin/`）

Windows（x86_64）：

- `bin/mihomo.exe` — 内建单进程 Mihomo 代理核心，统一承载全部实例代理、多跳链式代理（`chain://` / `dialer-proxy`）、测速、IP 健康检测、预热与代理下载。
- **按需拉取校验**：本地构建、打包及 CI 发布时，自动通过 [`scripts/runtime/fetch-mihomo.py`](../scripts/runtime/fetch-mihomo.py) 从官方 `MetaCubeX/mihomo` 最新 Release 下载 `windows-amd64` 兼容版资产（优先 `compatible`，回退 `v1`，均为 `GOAMD64=v1`），强制校验 GitHub Release 官方 SHA-256 `digest`、PE 文件头与 `-v` 输出后写入本目录及 `bin/.mihomo-release.json`（均被 `.gitignore` 忽略）。
- 运行时源清单位于 [`packaging/runtime-manifest.json`](../packaging/runtime-manifest.json)；可通过 `bash scripts/runtime/verify-runtime.sh windows-amd64` 执行离线/本地校验。
