# FloatTodo · 开发与工程规范（DEVELOPMENT）

> 文档版本：v1.0
> 适用对象：客户端 / 全栈工程师

---

## 1. 本地开发环境要求（Windows 10 / 11 x64）

以下依赖已在当前开发主机核验完毕，团队成员新装环境按此对齐：

| 组件 | 最低版本 | 当前已检版本 | 说明 |
| :--- | :--- | :--- | :--- |
| **Node.js** | `>= 20.x` | `v26.4.0` | 前端构建与工具链 |
| **pnpm** | `>= 9.x` | `11.1.2` | 前端包管理（禁用 npm/yarn 混用） |
| **Rust & Cargo** | `>= 1.80` | `1.96.0` | Tauri v2 与 Win32 原生核心 |
| **Visual Studio 2022 Build Tools** | MSVC v143（`cl.exe` + `link.exe`） | **未安装（实测缺失，开工前必需补装）** | Rust `x86_64-pc-windows-msvc` 链接与 `rusqlite` 编译强依赖 |
| **Windows 10/11 SDK** | `10.0.22621+` | `10.0.26100.0` | Win32 API 头文件与导入库 |
| **Microsoft Edge WebView2 Runtime** | Evergreen | `159.0.4402.78` | 运行时渲染内核（Win11 系统自带） |
| **Git** | `>= 2.40` | 已安装 | 版本控制（建议正式开发启动时初始化 Git 仓库） |

### 环境快速自检命令（PowerShell）
```powershell
node -v; pnpm -v; rustc --version; cargo --version
# 必须确认 MSVC 链接器可用（缺失时请安装 Visual Studio 2022 Build Tools 并勾选「使用 C++ 的桌面开发」）
$tmp = Join-Path $env:TEMP "ft_link_check"; New-Item -ItemType Directory -Force $tmp | Out-Null
'fn main(){println!("ok");}' | Set-Content "$tmp\main.rs"
rustc "$tmp\main.rs" -o "$tmp\main.exe"; & "$tmp\main.exe"
```

---

## 2. 仓库过渡与工作区组织

正式工程初始化时建议：
1. **初始化 Git 仓库**并配置 `.gitignore`（忽略 `node_modules/`、`dist/`、`src-tauri/target/`、`.build/`、临时截图与 `*.exe` 等构建产物）。
2. 将历史旧版 C++ 源码（`main.cpp`、`surface.h`、`draw.h` 等）归档至 `archive/legacy-cpp/`，直接清理根目录冗余的旧版 `.exe` 二进制与 `.build/` 目录以免污染 Git 历史；保持 `prototype-v3/` 作为只读视觉验收基准。
3. 在仓库根目录初始化 Tauri v2 + Vite + TypeScript 工程（`src/` + `src-tauri/`），并在 `src-tauri/src/main.rs` 入口最顶部注入 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`（须先于 WebView2 初始化），同时在 `tauri.conf.json` 配置 `webviewInstallMode: { type: "downloadBootstrapper" }` 兜底旧版 Windows 10。

---

## 3. 常用开发、构建与测试命令

> 注：以下命令为阶段 1 工程脚手架建立后的标准命令规范。

```powershell
# 安装前端依赖
pnpm install

# 启动完整桌面开发模式（Vite HMR + Rust 增量编译）
pnpm tauri dev

# 启用开发态动效调试面板与详细日志（仅开发环境有效，Release 自动剔除）
$env:RUST_LOG="floattodo=debug"; $env:VITE_ENABLE_LAB="1"; pnpm tauri dev

# 仅启动前端 UI 预览（使用 Mock IPC 调试纯样式/动效）
pnpm dev

# 指定独立数据目录运行（避免影响个人日常数据）
pnpm tauri dev -- -- --data-dir "$env:TEMP\FloatTodoDev"

# 前端类型检查与单元测试
pnpm typecheck
pnpm test

# Rust 静态检查与单元测试
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml

# 生产发布构建（输出 NSIS 安装包 + 便携单文件 .exe）
pnpm tauri build
```

### 无 MSVC 本机回退编译路径（`x86_64-pc-windows-gnu`）
在未安装 Visual Studio 2022 Build Tools 的开发主机上，可使用仓库内置的 GNU 工具链辅助脚本（配合 `.build/shims/`、Zig C 编译器、Windows SDK `rc.exe` 与 `.NET cvtres.exe`）：

```powershell
# 运行 Rust Workspace 全部单元测试
.\scripts\run-cargo.ps1 test --workspace

# 编译原生桌面可执行文件（src-tauri\target\debug\floattodo.exe）
.\scripts\run-cargo.ps1 build

# 复制 WebView2Loader.dll 至输出目录（GNU 动态链接必需）
.\scripts\copy-webview2-dll.ps1 -Profile debug
```

---

## 4. 代码与工程规范

### 4.1 TypeScript / 前端规范
1. **严格类型**：`tsconfig.json` 必须启用 `"strict": true`、`noUnusedLocals`、`noUnusedParameters`。
2. **IPC 单一入口**：禁止在视图组件内直接调用 `@tauri-apps/api/core` 的 `invoke`；所有前后端调用必须经过 `src/ipc/client.ts` 的强类型封装。
3. **样式与 Token 纪律**：
   - 严禁在组件内联样式或 CSS 中硬编码颜色值，必须统一使用 `tokens.css` 中定义的 CSS 变量；
   - 保持 `prefers-reduced-motion` 完整支持。
4. **动画零回流原则**：
   - 任何 60/120fps rAF 帧循环内**严禁**调用 `getBoundingClientRect()`、`offsetWidth`、`clientHeight` 等触发布局回流的读取 API；几何数据必须在渲染挂载或 `resize` 阶段预先缓存。
   - 静止待机态必须自动停止 rAF 循环（0% 空闲 CPU）。
5. **禁止全局状态分叉**：业务状态一律以 Rust 推送快照为准，前端仅维护纯展示临时状态（如悬停进度 `p`、拖动态、弹窗开关、路由栈）。

### 4.2 Rust / 桌面端规范
1. **零静默错误**：核心路径禁用 `.unwrap()` / `.expect()`，统一返回 `Result<T, AppError>` 并通过 `thiserror` 映射到可序列化的前端错误码与本地日志。
2. **锁纪律**：`Mutex` / `RwLock` 临界区内严禁执行磁盘 IO、SQLite 查询或 Win32 阻塞窗口调用，避免死锁与 UI 线程卡顿。
3. **Win32 `unsafe` 隔离**：全部 Win32 API 调用必须封装在 `src-tauri/src/window/win32.rs` 与 `system/` 的安全抽象层内，每处 `unsafe` 须附简短安全前置说明注释。
4. **格式化与检查**：提交前必跑 `cargo fmt --check` 与 `cargo clippy -- -D warnings`。

### 4.3 Git 提交规范
采用 Conventional Commits：
- `feat(timer): ...` / `fix(window): ...` / `perf(motion): ...` / `docs: ...` / `test(db): ...` / `chore: ...`

---

## 5. 调试方法与排障指南

### 5.1 WebView2 前端调试
- 开发模式下在悬浮窗上按 `F12` 或 `Ctrl + Shift + I` 打开 Edge DevTools（Release 构建自动禁用）。
- 检查动画帧率与回流：打开 DevTools → Performance 录制 3 秒悬停/形变/刻度尺拖动，确认主线程无紫色 `Recalculate Style / Layout` 尖刺。

### 5.2 Rust 后端与 Win32 消息调试
- 启动前设置 `$env:RUST_LOG="floattodo=debug,floattodo::window=trace"`，实时观察工作区 `rcWork`、DPI 缩放、`WM_DISPLAYCHANGE`、`WM_POWERBROADCAST` 与计时器状态迁移日志。
- 日志文件实时落地于 `%LOCALAPPDATA%\FloatTodo\logs\floattodo.YYYY-MM-DD.log`。

### 5.3 隐藏窗口与系统休眠联调
- **隐藏到点唤回验证**：开发态支持通过命令行或调试指令快速将剩余时长设为 5 秒（仅 debug build 暴露 `debug_fast_forward` Command，Release 条件编译 `#[cfg(debug_assertions)]` 彻底移除），测试隐藏胶囊后 5 秒准时唤回、发声并展开休息。
- **休眠模拟**：可利用系统睡眠真实测试，或在 Rust 单元测试中注入虚拟时钟 `ClockSource` 模拟休眠 10 分钟 / 5 小时与系统时钟回拨场景。

### 5.4 数据库排障
- 开发期间可使用 SQLite CLI 或 DB Browser for SQLite 只读查看 `%LOCALAPPDATA%\FloatTodo\floattodo.db`（WAL 模式下请勿在应用运行时手工替换主库文件）。
- 需重置环境时，先完全退出托盘进程，再删除或备份数据目录后重启。
