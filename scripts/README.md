# scripts

本目录统一收录 Ant Browser（Windows + Mihomo 单端架构）的开发、构建、打包、运维诊断、运行时校验与图标生成脚本。

## 目录结构

```text
scripts/
├── dev/
│   ├── dev.bat                         # 本地开发启动器（stable / live / limited）
│   ├── generate-bindings.bat           # 重新生成 Wails 前端绑定（frontend/src/wailsjs）
│   └── run-limited-frontend-dev.ps1    # 为 limited 模式 Vite watcher 附加内存限制
├── build/
│   ├── build.bat / build.ps1           # 本地编译 build\bin\ant-chrome.exe 并拷贝 bin\
│   └── publish.bat / publish.ps1       # 打包 Windows NSIS 安装包与便携 ZIP（输出至 packaging\output\）
├── ops/
│   ├── check-docs.py                   # 文档分层、基准锁、断链、密钥与 Changelog 聚合自检
│   ├── test_check_docs.py              # check-docs.py 单元测试
│   ├── recover-profiles.ps1            # 从现有 data\<userDataDir> 补回丢失的实例配置
│   ├── start-diagnostics-watcher.bat   # 手动启动只读退出诊断监视器
│   ├── ant-chrome-diagnostics-watcher.ps1
│   └── install-ant-chrome-diagnostics-watcher.ps1
├── runtime/
│   ├── fetch-mihomo.py                 # 从 MetaCubeX/mihomo 最新 Release 拉取并校验 bin\mihomo.exe
│   └── verify-runtime.sh               # 校验 bin\mihomo.exe（PE 头、元数据 SHA-256 与 -v 输出）
└── icons/
    ├── ant_browser_logo.svg            # B4 最终品牌图标 SVG 母版
    ├── ant_logo.py                     # 品牌图标渲染核心（基于 ant_browser_logo.svg 与 Pillow 缩放）
    ├── gen_app_icon.py                 # 生成应用 PNG / ICO / favicon / 前端 UI logo
    └── gen_tray_icon.py                # 生成系统托盘 ICO
```

## 开发入口（`scripts/dev/`）

```bat
scripts\dev\dev.bat
scripts\dev\dev.bat live
scripts\dev\dev.bat limited --no-pause
```

- **默认 `stable`**：生成 Wails 绑定、构建 `frontend/dist`、以静态资源模式启动 `wails dev`，不依赖外部 Vite server。
- **`live`**：启动 `frontend/scripts/dev-watcher.mjs`（默认优先 `5218` 端口）并接入 HMR。
- **`limited`**：在 `live` 基础上通过 `run-limited-frontend-dev.ps1` 施加 Windows Job Object 内存约束（默认 `512 MB`）。
- 如需为依赖下载设置代理，可在启动前设置 `DEV_PROXY_URL`、`DEV_NO_PROXY`、`DEV_GOPROXY`（未设置 `DEV_GOPROXY` 时默认 `https://goproxy.cn,direct`）。

常用参数与环境变量：

- `NO_PAUSE=1` / `CI=1`：脚本结束时不执行 `pause`
- `FRONTEND_PROCESS_MEMORY_LIMIT_MB`、`FRONTEND_NODE_MAX_OLD_SPACE_SIZE_MB`、`FRONTEND_NODE_MAX_SEMI_SPACE_SIZE_MB`、`FRONTEND_DISABLE_HMR`

## 构建与发布（`scripts/build/`）

### 本地编译

```bat
scripts\build\build.bat
```

产物输出至 `build\bin\ant-chrome.exe`；若本地缺少 `bin\mihomo.exe`，会先调用 `scripts/runtime/fetch-mihomo.py` 自动下载并校验，再复制至 `build\bin\bin\mihomo.exe`。

### 发布打包

```bat
scripts\build\publish.bat
scripts\build\publish.bat zip
scripts\build\publish.bat both
scripts\build\publish.bat -Target WINDOWS -WindowsFormat BOTH -Version 2.0.0
```

输入清单：
- `build\bin\ant-chrome.exe`
- `packaging\config.init.yaml`
- `packaging\installer.nsi`
- `bin\mihomo.exe`（不入 Git，源配置：`packaging/runtime-manifest.json`，打包缺失时自动调用 `scripts/runtime/fetch-mihomo.py` 拉取校验）
- `chrome\`（若存在有效 `chrome.exe` 会一并打入安装包，否则保留 `chrome\README.md`）

输出目录：`packaging\output\`（`AntBrowser-Setup-<version>.exe` 与 `AntBrowser-<version>-windows-amd64-portable.zip`）。

NSIS（`makensis.exe`）按以下顺序探测：`MAKENSIS_PATH` -> `NSIS_PATH` -> `NSIS_HOME` -> `PATH` -> 默认安装目录。

## 运维工具（`scripts/ops/`）

### 文档治理与变更日志聚合（`check-docs.py`）

```powershell
# 运行全量文档检查（需 Python >= 3.11）
python scripts/ops/check-docs.py

# 运行 check-docs.py 单元测试
python -m unittest discover -s scripts/ops -p "test_*.py" -v

# 根据 docs/changelogs/*.md 重新生成根目录 CHANGELOG.md
python scripts/ops/check-docs.py --sync-changelog

# 用户当轮批准基准修改后登记 baseline.lock
python scripts/ops/check-docs.py --accept-baseline --reason "用户<日期>批准：<变更内容>"
```

### 实例配置恢复（`recover-profiles.ps1`）

当 `data\<userDataDir>` 存在但数据库 `browser_profiles` 记录丢失时使用（执行 `-Apply` 前请先关闭 Ant Browser）：

```powershell
# 仅预览不写库
powershell -ExecutionPolicy Bypass -File scripts/ops/recover-profiles.ps1 -AppRoot "$env:LOCALAPPDATA\Programs\Ant Browser"

# 备份 app.db 至 data\recovery-backups\ 并写回配置
powershell -ExecutionPolicy Bypass -File scripts/ops/recover-profiles.ps1 -AppRoot "$env:LOCALAPPDATA\Programs\Ant Browser" -Apply

# 对疑似跨内核风险目录创建副本后再恢复
powershell -ExecutionPolicy Bypass -File scripts/ops/recover-profiles.ps1 -AppRoot "$env:LOCALAPPDATA\Programs\Ant Browser" -Apply -RepairRisky
```

### 只读退出诊断监视器

默认指向 `%LOCALAPPDATA%\Programs\Ant Browser`，可通过 `-InstallDir` 指定便携版或自定义安装目录。

## 运行时校验与图标（`scripts/runtime/` & `scripts/icons/`）

```bash
# 拉取最新官方 MetaCubeX/mihomo 并校验 SHA-256 与 -v 输出
python scripts/runtime/fetch-mihomo.py --target windows-amd64

# 仅在缺失或本地校验失败时拉取
python scripts/runtime/fetch-mihomo.py --target windows-amd64 --if-missing

# 校验本地 bin/mihomo.exe 与元信息一致性
bash scripts/runtime/verify-runtime.sh windows-amd64
```

```bash
# 重新生成应用与托盘图标（需安装 Pillow；首次改动 SVG 母版后加 --from-svg）
python scripts/icons/gen_app_icon.py --from-svg
python scripts/icons/gen_tray_icon.py
```
