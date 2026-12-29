# FloatTodo · 正式版系统架构设计（ARCHITECTURE）

> 文档版本：v1.0
> 目标平台：Windows 10 / 11（x64）
> 核心原则：实用、克制、低资源占用、高可靠性，拒绝过度企业化封装。

---

## 1. 技术选型与决策依据

### 1.1 推荐技术栈总览
- **桌面壳与核心引擎**：**Tauri v2（Rust 1.80+）** + **`windows` crate（Win32 原生绑定）**
- **渲染内核**：Windows 系统内置 **Microsoft Edge WebView2**（本机已安装 v159，Win11 预装）
- **前端工程**：**Modular TypeScript + Vite 6 + 原生 CSS（沿用 `prototype-v3` 的 CSS Tokens 与 60/120fps rAF 物理引擎，不引入 React/Vue 等重型框架）**
- **本地数据库**：**SQLite 3（`rusqlite` bundled，WAL 模式）**
- **系统能力插件**：`tauri-plugin-global-shortcut`、`tauri-plugin-single-instance`、`tauri-plugin-autostart`、Tauri 内置 `TrayIconBuilder`
- **日志与诊断**：`tracing` + `tracing-appender`（本地按日轮转日志）

### 1.2 候选方案对比与迁移成本分析

| 方案 | 优势 | 劣势 | 迁移成本与长期维护评估 |
| :--- | :--- | :--- | :--- |
| **Tauri v2 + Rust + Modular TS/Vite（推荐）** | 1. 95%+ 直接复用 `prototype-v3` 已打磨的 CSS、SVG、Web Audio 与 120fps 弹簧引擎；<br>2. Rust 原生层可直调 Win32 API（多屏、DPI、电源休眠、置顶、托盘），安装包仅 ~6–10 MB；<br>3. 计时器与 SQLite 驻留 Rust 进程，彻底免疫 WebView 后台节流；<br>4. 当前开发机已具备 `rustc 1.96`、`pnpm 11`、`Win11 SDK`、`WebView2`（仅需补装 VS 2022 C++ Build Tools 链接器，详见 `DEVELOPMENT.md`）。 | 1. 需维护 Rust + TS 双语 IPC 边界；<br>2. 透明无边框 WebView2 窗口在阴影与超窗浮层承载上需精细工程设计（已在 §5.1 给出确切方案）。 | **迁移成本最低、产品还原度最高**；模块边界清晰，未来迭代视觉与系统能力成本均衡。 |
| **纯 Win32 / Direct2D / C++17（沿用根目录旧 `main.cpp`）** | 极小体积（<1MB）、极低内存（~10MB）、无 WebView2 依赖。 | 需用 Direct2D 从零重绘全部 `prototype-v3` UI（羽化遮罩、毛玻璃帘、圆柱游标鼓轮、SVG 描边动画、3 套形态编排、Web Audio 合成器与 7 个表单页）。 | **迁移成本极高（5–8× 工期）**，视觉与微交互极易退化，后期改一处圆角或动效成本高昂。 |
| **Electron（Node + Chromium）** | Web 迁移成本低、生态成熟。 | 安装包 120–180 MB、静止内存常驻 120–250 MB、冷启动慢。 | 与 FloatTodo「轻量、安静、常驻桌面」的产品定位直接冲突。 |

### 1.3 前端为何选择 Modular TypeScript + Vite（而非 React / Vue）
`prototype-v3` 的全部 UI 仅包含 7 个轻量视图，其性能敏感点在**逐帧 60/120fps 弹簧驱动的直接 DOM/Transform 更新**（`HoverEngine`、`VernierDial`、`Capsule ↔ Rest` 形变）。采用模块化 TypeScript + Vite：
- 消除虚拟 DOM Diff 开销与状态同步心智负担；
- 将原单文件 `app.js` 拆分为职责清晰的小模块（严格共享 TypeScript 类型定义，与 Rust `serde` 模型 1:1 对齐）；
- 产物体积 < 40KB gzipped，冷启动解析 < 15ms。

---

## 2. 前后端职责划分与模块依赖

核心架构原则：**Rust 后端是业务状态、时间与系统窗口的唯一事实来源（Single Source of Truth）；前端 WebView2 仅负责视觉呈现、60/120fps 微交互物理与用户输入采集。**

```mermaid
flowchart TB
  subgraph Frontend["WebView2 Frontend (TypeScript + Vite)"]
    UI["Views & Components\n(Capsule / Home / Rest / Tasks / Stats / Settings)"]
    Motion["Motion Engine\n(MorphSpring / HoverEngine / VernierDial)"]
    Audio["Acoustic Engine\n(Web Audio Synth)"]
    Store["Reactive View Store\n(Mirrors Rust Snapshots + UI Ephemeral State)"]
    IPC_F["Typed IPC Client\n(invoke / listen)"]
  end

  subgraph Backend["Rust Core (Tauri v2 + Win32)"]
    IPC_B["Command & Event Bridge\n(serde DTOs)"]
    Pomo["Pomodoro State Machine\n& Monotonic Clock Engine"]
    WinMgr["Native Window & Spatial Manager\n(Win32 rcMonitor / rcWork / DPI / Drag / Pin / Shadow)"]
    Sys["OS Integration\n(Tray / Global Hotkey / Power Sleep / Autostart / SingleInstance)"]
    DB["SQLite Repository\n(rusqlite WAL / Migrations / Daily Backup)"]
    Log["Tracing & Crash Guard\n(Rolling Logs + Panic Hook)"]
  end

  UI --> Store
  UI --> Motion
  UI --> Audio
  Store <--> IPC_F
  IPC_F <--> IPC_B
  IPC_B --> Pomo
  IPC_B --> WinMgr
  IPC_B --> DB
  Pomo --> DB
  Pomo --> WinMgr
  Pomo --> Sys
  Sys --> WinMgr
  Sys --> Pomo
  WinMgr --> DB
  Pomo -.-> Log
  WinMgr -.-> Log
  DB -.-> Log
```

### 职责边界一览
| 领域 | 归属 | 说明 |
| :--- | :--- | :--- |
| 番茄计时、状态流转、周期计算、防重记账 | **Rust Core** | 绝对权威；UI 只发意图命令（`start_focus`、`pause_focus` 等） |
| 屏幕工作区查询、多屏/DPI 适配、边界钳制、隐藏/唤回、置顶 | **Rust Core (Win32)** | 真实操作系统 HWND 几何与消息监听 |
| 本地任务、闪念、专注记录、设置、断点快照读写 | **Rust Core (SQLite)** | 事务安全落盘与自动备份 |
| 系统托盘、全局快捷键、单实例、开机自启、系统休眠事件 | **Rust Core** | 窗口隐藏时仍 100% 正常工作 |
| 胶囊悬停弹簧、刻度尺跟手阻尼、胶囊↔休息内容编排、提示音 | **WebView2 Frontend** | 高帧率渲染与低延迟输入响应 |

---

## 3. 正式项目目录结构

建议在仓库中建立清晰的工程目录（保留现有 `prototype-v3/` 作为只读视觉验收参考，待 Phase 6 发布验收后再归档）：

```text
FloatTodo/
├── docs/                        # 本套工程文档（PRD / DESIGN_SPEC / ARCHITECTURE 等）
├── prototype-v3/                # 已封板产品原型（只读参考）
├── src/                         # 前端源码（Modular TypeScript + Vite）
│   ├── main.ts                  # 启动入口、IPC 订阅、全局快捷键
│   ├── types/                   # 与 Rust serde 对齐的严格类型定义
│   ├── state/                   # 前端镜像 Store 与只读派生 Selector
│   ├── ipc/                     # 强类型 invoke / listen 封装与 Mock 适配层
│   ├── motion/                  # morph.ts / hoverEngine.ts / vernierDial.ts
│   ├── audio/                   # acoustic.ts（Web Audio 合成引擎）
│   ├── views/                   # capsule / home / rest / tasks / stats / settings / overlays
│   ├── styles/                  # tokens.css / base.css / surfaces.css / components.css
│   └── assets/fonts/            # 本地离线打包的 Plus Jakarta Sans / JetBrains Mono / Noto Serif SC
├── src-tauri/                   # Rust 桌面端源码
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── capabilities/            # Tauri v2 最小权限声明
│   ├── icons/                   # 托盘与程序图标
│   └── src/
│       ├── main.rs              # 启动入口与 Windows subsystem 声明
│       ├── lib.rs               # Tauri Builder 装配
│       ├── commands/            # IPC Command Handlers（timer / task / session / settings / window）
│       ├── domain/              # pomodoro.rs（状态机）/ clock.rs（单调+挂钟计时引擎）/ models.rs
│       ├── window/              # spatial.rs（边界与锚点算法）/ win32.rs（多屏、DPI、置顶、阴影、电源消息）
│       ├── storage/             # db.rs / migrations.rs / backup.rs / recovery.rs
│       ├── system/              # tray.rs / hotkey.rs / autostart.rs / single_instance.rs
│       └── infra/               # logging.rs / error.rs
├── tests/                       # 前端单元测试与 Playwright/WebView2 E2E 回归套件
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## 4. 核心业务流程（端到端时序）

### 4.1 隐藏专注 → 到点自然完成 → 三层唤回并展开休息

```mermaid
sequenceDiagram
  participant User
  participant OS as Windows OS / Tray
  participant Core as Rust Timer & Spatial Core
  participant DB as SQLite (WAL)
  participant UI as WebView2 Frontend

  User->>UI: 点击「开始专注」
  UI->>Core: invoke("start_focus", { taskId })
  Core->>DB: 写入 runtime_state (FOCUSING, started_at_ms)
  Core->>Core: 切换窗口至 capsule 精确尺寸与坐标
  Core-->>UI: emit("app:state_changed", snapshot)

  User->>OS: 按下全局快捷键 Alt+H
  OS->>Core: GlobalHotkey 回调
  Core->>Core: HWND Hide (保留坐标与计时，暂停 UI tick 推送)
  Core->>DB: 更新 runtime_state (capsule_visible = 0)
  Core->>OS: 更新托盘图标提示 "18:12 · 专注中（已隐藏）"

  Note over Core: Rust 后台单调时钟精准推进（0 WebView 渲染负载）

  Core->>Core: 检测到 elapsed >= target_sec（幂等 token 守卫）
  Core->>DB: 事务写入 focus_sessions(completed, credit=1) + 更新 cycle_index + runtime_state(SHORT_BREAK)
  Core->>Core: 3-Tier Spatial Resolve (原屏在线 -> 最小位移修正 -> 活动屏中央)
  Core->>Core: 以种子胶囊尺寸在解析坐标 ShowWindow(SW_SHOWNOACTIVATE)
  Core-->>UI: emit("timer:focus_completed", { breakKind, fromRect, toRect, fromHidden: true })
  UI->>UI: 播放完成提示音 + 启动 60/120fps 弹簧展开（同步驱动原生窗口 bounds 或固定大画布）
```

---

## 5. 系统窗口管理方案（Windows 原生关键设计）

这是桌面悬浮窗最核心、也最容易踩坑的工程环节，必须明确落地细节：

### 5.1 透明无边框窗口、阴影、零死区穿透与超窗浮层承载方案
> **关键平台约束**：在 Windows WebView2 中，浏览器子 HWND（`Chrome_WidgetWin_0/1`）全覆盖顶层 Tauri 客户区，会截获一切鼠标消息；**不能**依赖顶层 `WM_NCHITTEST` 或 `WS_EX_LAYERED` 按透明 CSS 像素做局部穿透。若静止态窗口大于视觉卡片，空白边会变成拦截底层应用点击的透明死区。

因此，正式版采用**「静止态精确视觉窗体 + 形变期单次扩窗 + 超窗浮层分级承载」**架构：

1. **静止态主 HWND = 精确 `VisualRect`（零死区、0% 鼠标轮询 CPU）**：
   - `capsule`（`320×52` / `294×52`）、`standard`（`376×H`）、`rest`（`376×344`）静止态下，主透明 HWND 严格等于逻辑 `VisualRect` 换算后的物理像素矩形，边缘外无任何多余透明拦截区。
   - 窗口内使用细描边，主窗口和胶囊不绘制外投影。
2. **形变期（`Standard ↔ Capsule` / `Capsule ↔ Rest` / `Standard ↔ Rest`）单次 `Union` 扩窗**：
   - 形变前调用 `prepare_morph_canvas` 计算起止矩形的最小并集。前端完成布局后通过 `present_morph_canvas` 按需扩窗。
   - 整个 60/120fps 弹簧形变、共享时钟/状态灯飞行与分层编排在单张 GPU 画布内完成，彻底消除 Windows 逐帧 `SetWindowPos` 导致的闪烁与边缘撕裂；
   - 形变结束瞬间，调用 `commit_morph_canvas(id)` 将主 HWND 精确收拢回终态 `VisualRect`、持久化最新胶囊位置并恢复任务栏 Z-order 守护。
3. **4 类超窗浮层的生产承载规范**（解决 `320×52px` 胶囊内无法容纳超窗 DOM 的问题）：
   - **胶囊右键菜单**：使用 Tauri v2 原生系统菜单 `MenuBuilder + window.popup_menu()`，天然突破 `52px` 窗口边界、自动避让屏幕边缘并贴合 Win11 视觉。
   - **内联闪念条（`.cap-slip`）**：打开时调用 `expand_slip_bounds(true, dir)`，临时沿下方（贴底时向上方）精准扩增主 HWND 高度 `+48px`（宽度不变，零侧边死区），保证输入框键盘焦点丝滑；关闭即立刻恢复 `52px`。
   - **胶囊微提示框（`.cap-tooltip`）**：预创建 1 个常驻复用的轻量 `no-activate + click-through` 透明辅助小窗（隐藏时 0 绘制开销），悬停 `340ms` 后定位至按钮上方/下方 `10px` 显示，不惊动主 HWND。
   - **轻提示（`.toast-pill`）**：主界面与休息态在窗口底部安全区内联呈现；胶囊态复用轻量无焦点辅助小窗定位在胶囊相邻安全区呈现；窗口隐藏态下关键完成事件直接唤回展开休息视界（v1.1 可选评估静音隐藏态系统通知）。
4. **不变量约束对象**：四壁钳制**始终作用于 `VisualRect`**。`bounds_for_surface` 统一选择胶囊的 `rcMonitor` 与主界面/休息视界的 `rcWork`；允许 0px 贴边与贴角。形变临时画布及其逐帧边界使用 `rcMonitor`，容纳任务栏上的源胶囊与工作区内的休息终态；提交后按终态表面边界收拢。
5. **PoC 验证门禁**：本方案在阶段二 `T2.2` 首周以最小独立 PoC 实机验证透明圆角、Halo 联动跟手与点击穿透后再推进 UI 迁移。

### 5.2 多显示器、混合 DPI 与环境变量变化
- **坐标体系严格约定**：
  - 所有屏幕与持久化窗口位置（`window_positions.x/y`、`rcMonitor`、`rcWork`）一律采用 **Windows 虚拟桌面物理像素（支持负整数，如左副屏 `x < 0`）**；
  - 表面标准尺寸（`320×52`、`376×344`）采用**逻辑 DIP**，物理像素尺寸严格按 `round(logical * (GetDpiForWindow(hwnd) / 96.0))` 计算。
- **Per-Monitor DPI Awareness v2**：通过 `app.manifest` 声明 `PerMonitorV2`；通过 `MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)` + `GetMonitorInfoW` 同时获取完整显示器 `rcMonitor` 和排除任务栏的 `rcWork`，两个区域同步使用窗口 DPI。
- **显示器标识**：使用 `MONITORINFOEXW.szDevice` + 完整显示器物理分辨率签名作为 `monitor_id` 持久化；位置的 `work_sig` 保存对应表面区域签名，保持现有存储字段兼容。
- **动态系统消息监听**（通过 Win32 `SetWindowSubclass`）：
  - `WM_DISPLAYCHANGE`：外接显示器拔插、分辨率变更 → 重新校验当前窗口位置（若离线则回退主屏中央）。
  - `WM_SETTINGCHANGE (SPI_SETWORKAREA)`：任务栏移动或显隐变化 → 按表面边界重新校验，主界面/休息视界以最小位移避让，胶囊保留完整屏幕内的位置。
  - `WM_DPICHANGED`：跨不同缩放比显示器拖动 → 使用系统建议矩形并同步刷新缩放比与 `Halo` 尺寸，避免窗口突变跳动。

### 5.3 拖动、置顶与显隐
- **自由拖动（零反馈震荡 + 混合 DPI 精确）**：前端监听 `pointerdown`，位移超过 `4px` 阈值后调用 `begin_window_drag()`；拖动过程中由 Rust 侧直接调用 Win32 `GetCursorPos(&mut pt)` 读取物理屏幕坐标（规避 WebView2 中 JS `clientX` 反馈抖动与 `screenX` 跨 DPI 舍入误差），同步执行对应表面区域的零死区边缘吸收钳制。置顶时调用 `SetWindowPos(hwnd, HWND_TOPMOST, ..., SWP_NOSIZE | SWP_NOACTIVATE)`，确保进入任务栏区域仍处于顶层；非置顶时加 `SWP_NOZORDER` 保留层级。联动 `Halo.move(hwnd)`，全程不进入阻塞动画的 `WM_ENTERSIZEMOVE` 模态循环。
- **置顶 / 贴回桌面**：
  - `pinned = true` → `SetWindowPos(hwnd, HWND_TOPMOST, ..., SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)`；
  - `pinned = false` → `SetWindowPos(hwnd, HWND_NOTOPMOST, ...)`（普通窗口层级，不干扰全屏应用；避免使用易被 Win+D 异常隐藏的桌面注入技巧）。
- **隐藏与不抢焦点唤回**：隐藏同时隐藏主窗口与 `Halo`（`ShowWindow(SW_HIDE)`）；到点唤回或全局快捷键恢复使用 `ShowWindow(SW_SHOWNOACTIVATE)` + 同步恢复置顶与 `Halo`，绝不打断用户正在打字的编辑器焦点。

---

## 6. 高精度计时器实现方案（Rust 后台引擎）

### 6.1 绝对时间 + 单调时钟双锚点设计
绝不依赖 `setInterval` 累计增量，采用双时钟模型：
1. **正常运行期（防系统改时干扰）**：记录段起点单调时钟 `seg_mono_start: std::time::Instant` 与已累计秒数 `accumulated_sec: f64`；当前进度严格计算为：
   $$\text{confirmed\_sec} = \text{accumulated\_sec} + \text{seg\_mono\_start.elapsed().as\_secs\_f64()}$$
2. **休眠 / 挂起 / 进程重启期（跨休眠准确）**：同步记录 `seg_wall_start_ms: i64`（UTC Unix 毫秒时间戳）。
   - 监听 Win32 `WM_POWERBROADCAST`：
     - 收到 `PBT_APMSUSPEND`：立即冻结并落盘 `runtime_state` 到 SQLite；
     - 收到 `PBT_APMRESUMEAUTOMATIC`：以 `now_wall_ms - last_checkpoint_ms` 校准休眠期间的真实流逝时间并重置单调时钟基点（若休眠跨过专注结束点，按恢复规则自动结算并唤回休息）。
3. **后台调度策略**：
   - 运行态使用 Tokio 异步定时器（精准对齐下一整秒边界与 `target_sec` 触发点）；
   - 窗口可见时每 `250ms` 或每整秒推送轻量 `timer:tick` 事件；**窗口隐藏期间完全停止向 WebView 推送 tick**，仅每秒更新一次托盘 tooltip，并在 `confirmed_sec >= target_sec` 精确瞬间触发结算与唤回；
   - 待机态（`IDLE` / `BREAK_DONE`）计时任务完全休眠，**0 CPU 唤醒**。
   - 每 5 秒节流刷新一次 SQLite `runtime_state` 检查点（进程被 Task Manager 强杀时最大精度损失 < 5 秒，且重启后通过 `last_checkpoint_ms` 仍可无缝补齐真实挂钟差值）。

---

## 7. 前后端 IPC 通信契约

采用 Tauri v2 强类型 `invoke`（请求/响应）+ `emit`（Rust 主动推送）：

### 7.1 核心 Commands（Frontend → Rust）
- **初始化与快照**：`get_bootstrap_state()` → 返回 `{ settings, tasks, laterItems, sessions, runtime, windowState, effectiveHotkey, recoveryNotice }`
- **番茄控制**：
  - `start_focus(taskId?)`、`pause_focus()`、`resume_focus()`、`adjust_active_focus(deltaMin)`、`abort_focus()`
  - `request_finish_focus()` → Rust 权威判定 5 分钟阈值，返回 `{ outcome: 'aborted_under_5m' }` 或 `{ outcome: 'confirm_required', elapsedMin, remainingMin }`
  - `confirm_finish_focus(choice: 'overlearn' | 'early_break' | 'early_idle')`
  - `finish_overlearning()`（复盘中途结束，记 `early_done` 保留有效时长）
  - `extend_break(deltaMin)`（上限 60m）、`skip_break()`、`start_next_from_break_done()`
- **任务与闪念**：`create_task(dto)`、`update_task(id, dto)`、`toggle_task_done(id)`、`toggle_substep(taskId, subId)`、`delete_task(id)`、`select_current_task(taskId)`、`add_later_item(text)`、`promote_later_to_task(id)`、`delete_later_item(id)`
- **记录与统计**：`create_manual_session(dto)`、`update_session_note(id, note)`、`delete_session(id)`、`get_stats_summary()`
- **设置与数据**：`update_settings(patch)` → 返回 `{ settings, effectiveHotkey, hotkeyFallbackUsed }`、`reset_window_positions()`、`open_data_dir()`
- **窗口与浮层控制**：`set_surface(surface)`、`hide_window()`、`show_window()`、`set_window_pinned(pinned)`、`begin_window_drag()` / `step_window_drag()` / `end_window_drag()`、`prepare_morph_canvas(unionRect)` / `commit_morph_canvas(finalVisualRect)`、`expand_slip_bounds(open, direction)`、`show_capsule_context_menu(screenX, screenY)`、`show_aux_tooltip(text, anchorRect)` / `hide_aux_tooltip()`、`show_aux_toast(message)`

### 7.2 核心 Events（Rust → Frontend）
- `timer:tick`：`{ phaseToken, confirmedSec, pausedSec, targetSec }`（仅可见时发送）
- `state:snapshot`：完整业务状态变更快照（任务/状态机/设置变更后广播）
- `timer:focus_completed`：`{ breakKind, fromHidden, fromRect, toRect, originReason, autoEnterBreak }`
- `timer:break_ended`：`{ wasLong, nextAction, preBreakSurface }`
- `window:visibility_changed`：`{ visible, surface }`
- `system:toast`：`{ message, level }`

---

## 8. 音频、日志与异常处理机制

### 8.1 隐藏态可靠提示音与 WebView2 运行时策略
- 前台及普通隐藏态下，WebView2 保持挂载，继续由 `Acoustic`（Web Audio API）播放品牌合成音色（铜磬 / 竹叩 / 晴磬），确保音色与原型 100% 一致；
- **WebView2 参数注入时机**：必须在 `src-tauri/src/main.rs` 入口最顶部（早于 `tauri::Builder` 创建 WebView2 环境）通过 `std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding")` 注入；
- **隐藏态必响兜底**：在 `T5.6` 实机验证长时间隐藏后 Web Audio 是否受省电模式静音；若存在延迟或静音风险，启用 Rust 侧预合成 PCM 音频（`rodio` / Win32 `PlaySoundW`）作为隐藏态完成提示音兜底。
- **旧版 Windows 10 WebView2 缺失兜底**：NSIS 安装包在 `tauri.conf.json` 中配置 `webviewInstallMode: { type: "downloadBootstrapper" }`，确保精简版 Windows 10 首次安装时自动引导安装 Evergreen WebView2 Runtime。

### 8.2 日志与崩溃自愈
- **日志路径**：`%LOCALAPPDATA%\FloatTodo\logs\floattodo.YYYY-MM-DD.log`（保留最近 7 天，单日上限自动轮转，默认 `INFO`，支持启动参数 `--debug` 切 `DEBUG`）。
- **Rust Panic Hook**：全局注册 panic 钩子，崩溃瞬间优先落盘当前 `runtime_state` 并记录完整 backtrace 至日志文件，严禁静默吞错。
- **前端错误捕获**：`window.addEventListener('error')` 与 `unhandledrejection` 统一通过 `log_frontend_error` Command 写入同一日志系统。
- **WebView2 进程崩溃恢复**：监听 WebView2 渲染进程异常退出事件，自动重新加载前端并从 Rust 权威状态无缝恢复当前倒计时画面。
