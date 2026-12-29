# Verin · 墨刻时仪

> **Quiet time, held in order.** · 静刻时光，安顿专注

一款安静、克制、面向深度专注的 Windows 10/11 桌面悬浮伴侣与时计工具（原工程代号 FloatTodo）。

- **桌面原生外壳**：Tauri v2（Rust + Win32 + WebView2），无外投影的细内描边、多显示器与 Per-Monitor DPI 自适应边界、原生系统托盘、全局快捷键（`Alt+H`）、休眠/唤醒 (`WM_POWERBROADCAST`) 与分辨率/DPI 变化监听。
- **零漂移计时核心**：Rust 单调时钟（`Instant`）+ 休眠恢复对账 + 5 秒 SQLite 持久化检查点，后台隐藏、锁屏或异常重启后状态精确恢复。
- **本地离线存储**：SQLite WAL（`rusqlite` bundled）+ 完整性校验 + 每日 `VACUUM INTO` 热备（保留近 7 份）+ 损坏自动隔离与恢复。
- **克制的视觉与触感**：晨纸 (`#F5F2EB`) / 夜墨 (`#18191D`) 双主题、离线内置字体、机械游标时长调节器 (`25–90m`)、专注中 `±5m` 实时调整、墨匣抽屉悬浮胶囊与青瓷/靛蓝休息视界。

---

## 目录结构

- `src/` — 模块化 TypeScript + Vite 前端（`views/`、`motion/`、`audio/`、`ipc/`、`styles/`、`types/`、`utils/`）
- `src-tauri/` — Tauri v2 原生桌面端与 Win32 系统集成层
  - `crates/floattodo-core/` — 独立可测试的 Rust 核心业务层（状态机、单调时钟、SQLite 持久化、空间几何边界、日志与恢复）
- `tests/` — 前端 Vitest 单元测试
- `docs/` — 完整工程与品牌文档（`BRAND_GUIDELINES.md`、`PRD.md`、`DESIGN_SPEC.md`、`ARCHITECTURE.md`、`DATABASE.md`、`DEVELOPMENT.md`、`TASKS.md`、`TEST_PLAN.md`）
- `src/assets/brand/` — Verin 品牌矢量源文件（App Icon、独立徽标、水平组合标志）
- `scripts/generate-brand-icons.mjs` — 从矢量源确定性生成多分辨率 `icon.ico`、托盘图标与 NSIS 安装包视觉资源
- `prototype-v3/` — 只读交互原型与视觉验收基准

---

## 开发与构建

### 1. 安装依赖与前端校验

```powershell
pnpm install
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm build
```

首次执行浏览器回归前运行 `pnpm exec playwright install chromium --only-shell`。
回归覆盖双主题原型尺寸、胶囊与休息形变、延迟提示、底边闪念、隐藏态恢复、离线字体和任务/记录流程。
最近一次验收结果见 [原型验收记录](docs/PROTOTYPE_ACCEPTANCE.md)。

Windows 桌面构建完成后，可运行 `pnpm test:native:taskbar` 验证任务栏覆盖、显隐与重启恢复、闪念和休息往返及置顶设置。该检查需要当前显示器底部有可见任务栏，会临时移动鼠标并启动独立测试实例；先退出已有 FloatTodo，测试数据与截图保存到 `.build/audit/`。

### 2. 编译与运行桌面端

- **标准 MSVC 环境**（已安装 Visual Studio 2022 Build Tools）：
  ```powershell
  pnpm tauri dev
  pnpm tauri build
  ```
- **无 MSVC 环境（本机 `x86_64-pc-windows-gnu` + Zig / Windows SDK 回退方案）**：
  ```powershell
  .\scripts\run-cargo.ps1 test --workspace
  .\scripts\run-cargo.ps1 build
  .\scripts\copy-webview2-dll.ps1 -Profile debug
  .\src-tauri\target\debug\floattodo.exe
  ```

### 3. 独立数据目录调试

```powershell
.\src-tauri\target\debug\floattodo.exe --data-dir "$env:TEMP\FloatTodoDev"
```

### 4. 在线更新与发布（Windows x64）

v1.0.0 用户需先手动安装一次新版。自 v1.0.1 起，在设置底部点击“检查更新”，确认版本后选择“安装并重启”。更新包来自本仓库的最新正式 Release。安装前校验签名和版本，计时期间会阻止安装。点击关于区域的 Verin 图标可打开仓库。

发布时同步修改 package.json、src-tauri/Cargo.toml、src-tauri/tauri.conf.json 和 mockBackend.ts 的版本号。使用 PowerShell 7，在项目根目录执行以下命令。

```powershell
pnpm build
.\scripts\run-cargo.ps1 build --release --locked
.\scripts\package-update.ps1
```

将生成的安装包、同名 .sig 和 latest.json 一起上传到对应的 vX.Y.Z 正式 Release，并将其设为 Latest。请离线备份签名密钥，切勿提交私钥。脚本默认读取用户目录下的 .tauri/verin-updater/verin.key，也可通过 -Key 指定路径。
