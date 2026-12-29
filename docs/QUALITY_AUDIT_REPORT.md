# Verin 番茄钟（FloatTodo）全面质量审计报告与修复方案

- **审计对象**：`D:\ccgui\FloatTodo`（Tauri v2 + Rust / Win32 + TypeScript / Vite + SQLite WAL）
- **基线版本**：`floattodo.exe`（v1.0.0，声效三级策略与记录系统修复后的最新源码状态）
- **审计视角**：资深软件架构师、测试工程师、产品负责人联合深度审查
- **执行原则**：保持现有 UI、视觉设计、交互与动画 100% 不变；不做无故重构；所有问题均提供精确代码依据与复现路径；严格区分「已确认缺陷」「潜在风险」与「优化建议」。

---

## 一、审计范围与审查结论概览

本次审计覆盖项目全量核心代码：
- **Rust 领域核心与持久化**（`floattodo-core`）：`domain/{models,pomodoro,clock}.rs`、`storage/{db,repo,recovery}.rs`、`window/spatial.rs`、`infra/{logging,paths}.rs`
- **Tauri 桌面桥接、Win32 与系统集成**（`src-tauri/src`）：`main.rs`、`lib.rs`、`commands/mod.rs`（3050 行）、`window/win32.rs`（869 行）、`system/{tray,hotkey}.rs`、`capabilities/default.json`
- **前端主控、视图、动效与引导**（`src/`）：`main.ts`、`views/renderers.ts`、`audio/acoustic.ts`、`ipc/{client,mockBackend}.ts`、`motion/{morph,hoverEngine,vernierDial,capsuleLayout,tooltip}.ts`、`pause/escalation.ts`、`tour/{controller,positioning,sandbox,steps}.ts`
- **构建与静态检查门禁**：Vitest、Playwright E2E、`cargo test --workspace`、`cargo clippy --workspace --all-targets -- -D warnings`

**审计汇总**：
- **已确认 P0 级缺陷**：6 项（状态机卡死、SQLite 外键报错、损坏库恢复选错备份、窗口隐藏后永久失踪、复盘状态退化与右键失效、托盘状态/引导沙盒穿透）
- **已确认 P1 级缺陷**：7 项（Win32 休眠恢复重复触发、关窗/关机缺少落盘检查点、快照时钟回跳、游标尺拖拽卡死与切页丢时长、表单重复提交、自启失败仍持久化开关、备注/子步骤长度校验不一致）
- **已确认 P2 级缺陷**：2 项（胶囊按钮事件监听泄漏、`cargo clippy --all-targets -- -D warnings` 存在 17 条告警）
- **潜在风险与手工实机项**：5 项（已在第四节如实列明）
- **后续架构优化建议**：4 项（列入 v1.1，不在本次交付中做无故重构）

---

## 二、已确认问题清单（按严重程度分级）

### P0 级缺陷（严重逻辑错误 / 数据异常 / 窗口失控，必须修复）

#### P0-1 · 休息结束（`BREAK_DONE`）点击「返回主页」后，主界面停留在 `BREAK_DONE` 导致核心操作失效
- **代码依据**：
  - `src/views/renderers.ts:230`：`BREAK_DONE` 页面的「返回主页」按钮绑定 `data-act="to-standard"`。
  - `src/main.ts:1289`：`to-standard` 调用 `switchSurface('standard')` → `set_surface('standard')`。
  - `src-tauri/src/commands/mod.rs:1641-1653`：`set_surface` 仅修改 `runtime.surface`，未退出 `PomodoroPhase::BreakDone`。
- **复现路径**：
  1. 在胶囊态完成一轮专注进入休息并等待休息倒计时归零，进入 `BREAK_DONE` 界面；
  2. 点击「返回主页」（或顶部「主界面」）；
  3. 回到主界面后尝试拖动游标刻度尺、按 `Space`、点击任务右侧 `✓`、点击任务页再返回、或右键悬浮窗。
- **根因与影响**：主界面虽切回 `standard`，但 `runtime.state` 仍为 `BREAK_DONE`：游标刻度尺因 `isIdle === false` 无法拖动、`Space` 键无响应、`✓` 快捷划掉报错「当前状态不可直接划掉任务」、倒计时显示 `00:00`、从子页面返回会跳回休息页，且长休息恢复场景下 `cycle_index` 不会被清零。
- **修复方案**：在 `commands/mod.rs::set_surface`（以及 `mockBackend.ts`、`tour/sandbox.ts`）中，当 `surface == WindowSurface::Standard` 且当前处于 `PomodoroPhase::BreakDone` 时，先调用 `core.engine.exit_break(&core.conn, false)`  cleanly 回归 `IDLE`（同时处理长休息 `cycle_index` 归零与目标时长复位）。

#### P0-2 · 专注进行超过 60 秒后删除当前正在专注的任务，触发 SQLite `FOREIGN KEY constraint failed`
- **代码依据**：
  - `src-tauri/src/commands/mod.rs:1233-1246`：`delete_task` 先调用 `repo::delete_task(&core_ref.conn, id)?` 删除任务行，随后若 `current_task_id == Some(id)` 再调用 `core_ref.engine.select_current_task(&core_ref.conn, next_open)?`。
  - `src-tauri/crates/floattodo-core/src/domain/pomodoro.rs:288-330`：`select_current_task` 在 `FOCUSING/PAUSED` 态切换任务且当前分段 `seg_elapsed >= 60.0` 时，会调用 `repo::insert_session` 写入 `task_id: self.runtime.current_task_id`（即刚被删掉的 `id`）。
- **复现路径**：
  1. 选中任务 A 开始专注，持续超过 60 秒；
  2. 展开主界面 → 进入「任务」列表（或任务编辑页）删除任务 A；
  3. 后端因 `PRAGMA foreign_keys = ON` 抛出外键约束异常，前端提示「操作失败，请重试」，且任务 A 已被删但 `runtime.current_task_id` 仍悬空指向无效 ID。
- **修复方案**：
  1. 在 `repo.rs` 新增 `first_open_task_id_excluding(conn, exclude_id)`；
  2. 在 `commands/mod.rs::delete_task` 中，若 `current_task_id == Some(id)`，**先**查找排除 `id` 后的下一条待办并调用 `select_current_task`（保留真实任务名快照并完成分段入库），**再**执行 `repo::delete_task`（由 `ON DELETE SET NULL` 自动将记录上的 `task_id` 置空同时保留 `task_title_snapshot`）。同步对齐 `mockBackend.ts`。

#### P0-3 · 损坏数据库自动恢复按文件名倒序选备份，导致陈旧的 `pre-migration-v1-*.db` 永远覆盖更新的 `floattodo-YYYY-MM-DD.db`
- **代码依据**：
  - `src-tauri/crates/floattodo-core/src/storage/db.rs:171-196`：`try_restore_latest_valid_backup` 直接对路径执行 `candidates.sort(); candidates.reverse();`。
- **复现路径**：
  1. 用户从 v1 升级到 v2 后，`backups/` 目录下留存了 `pre-migration-v1-20260101-120000.db`；
  2. 后续数月持续产生 `floattodo-2026-06-15.db` 等每日备份；
  3. 若主库意外损坏触发自动恢复，因 ASCII 中 `'p' > 'f'`，`pre-migration-v1-*.db` 永远排在 `floattodo-*.db` 之前被选中，导致数月真实学习记录被回滚丢失。
- **修复方案**：`try_restore_latest_valid_backup` 改为按文件 `metadata().modified()` 修改时间降序排序（相同或无法读取时再按文件名降序兜底），并新增单元测试覆盖验证。

#### P0-4 · 打开「记下打断」（`#capSlip`）或暂停警告卡期间触发 `Alt+H` / 托盘隐藏，窗口会卡死无法隐藏或隐藏后永久无法唤出
- **代码依据**：
  - `src-tauri/src/commands/mod.rs:549-555`：`sync_native_window_bounds` 在 `slip_origin.is_some() && capsule_visible` 或 `warning_card_origin.is_some()` 时直接 `return`。
  - `src-tauri/src/commands/mod.rs:2916-2967`：`toggle_window_visibility_native` / `show_window_native` 及 `hide_window` 未清理 `slip_origin` 与 `warning_card_origin`。
- **复现路径**：
  1. 胶囊态点击 `+` 展开 `#capSlip`（写入 `slip_origin = Some(...)`）；
  2. 按 `Alt+H` 隐藏窗口（此时 `capsule_visible = false`，`sync_native_window_bounds` 将窗口隐藏，但 `slip_origin` 仍残留为 `Some(...)`）；
  3. 再次按 `Alt+H` 或点击托盘「显示/隐藏」，`capsule_visible` 变为 `true`，进入 `sync_native_window_bounds` 时因 `slip_origin.is_some() && capsule_visible` 提前 `return`，原生窗口永远停留在隐藏状态！
  4. 同样地，在暂停警告卡展开时按 `Alt+H`，因 `warning_card_origin.is_some()` 提前 `return`，数据态变隐藏但窗口根本不会隐藏。
- **修复方案**：在 `sync_native_window_bounds` 处理 `!capsule_visible` 之前、以及 `hide_window` / `toggle_window_visibility_native` / `show_window_native` / `set_surface` / `handle_tray_action` 中统一清理 `slip_origin` 与 `warning_card_origin`；前端 `applySnapshot` 在收到 `!next.runtime.capsuleVisible` 时同步调用 `closeSlip()` 与 `closePauseWarningCard(false)`。

#### P0-5 · 复盘态（`OVERLEARNING`）暂停后恢复会退化为普通 `FOCUSING`，且右键菜单「完成当前专注」在复盘态完全无响应
- **代码依据**：
  - `src-tauri/crates/floattodo-core/src/domain/pomodoro.rs:245-277`：`pause_focus` 允许 `Focusing | Overlearning`，但 `resume_focus` 硬编码将状态设为 `PomodoroPhase::Focusing`。
  - `src-tauri/src/commands/mod.rs:2688-2703`：右键菜单在 `Overlearning` 下展示 `ctx_pause` 与 `ctx_finish`；前端 `src/main.ts:2236` 将 `ctx_finish` 路由至 `finish-focus` → `openFinishModal`，后者在 `OVERLEARNING` 态静默忽略。
  - `src/views/renderers.ts:153-159`：胶囊态在 `OVERLEARNING` 下仍渲染暂停按钮，与主界面（`renderHome` 隐藏暂停按钮）不一致。
- **复现路径**：
  1. 专注超过 5 分钟点击「完成」→ 选择「已做完，继续复盘收尾」进入 `OVERLEARNING`（此时原任务已标记 `done = true`）；
  2. 在胶囊态点击暂停，或右键选择「暂停专注」，再点击继续；
  3. 状态被错误降级为 `FOCUSING`，`current_task_id` 指向已完成任务，主界面重新出现 `✓` 和 `±5m`，且自然结束时漏掉 `rotate_current_task_after_done`；
  4. 若在 `OVERLEARNING` 态右键点击「完成当前专注」，点击后无任何反应。
- **修复方案**：
  1. `pomodoro.rs::pause_focus` 仅允许 `PomodoroPhase::Focusing`（`OVERLEARNING` 明确返回提示「复盘收尾阶段不可暂停，可直接结束复盘」）；`complete_focus_naturally` 始终调用 `rotate_current_task_after_done(conn)`（若当前任务未完成则是安全空操作）。
  2. `renderers.ts`：`renderCapsule` 在 `OVERLEARNING` 下仅展示「结束复盘」与「展开主界面」（隐藏暂停按钮，与 `renderHome` 完全一致）；`renderHome` 显示 `✓` 前增加 `!task.done` 防御。
  3. `commands/mod.rs::show_capsule_context_menu` 在 `PomodoroPhase::Overlearning` 下仅提供 `ctx_finish_overlearning`（「结束复盘」），并在 `main.ts` 中新增 `ctx_finish_overlearning` 路由；同时 `Space` 快捷键与托盘 `tray_toggle_pause` 不对 `OVERLEARNING` 触发暂停。
  4. 同步更新 `mockBackend.ts`。

#### P0-6 · 系统托盘悬停提示在回归 `IDLE` / `BREAK_DONE` 后永久卡死在 `00:01 · 专注中/休息中`，且托盘菜单未隔离新手引导沙盒
- **代码依据**：
  - `src-tauri/src/commands/mod.rs:647-706`：后台定时器在 `IDLE` 或 `BREAK_DONE` 时固定返回 `tooltip_opt = None`，其余 IPC 命令也未更新托盘 tooltip。
  - `src-tauri/src/commands/mod.rs:2969-3032`：`handle_tray_action` 未检查 `core.tour_stage.is_some()`，在引导期间右键托盘点击「开始/暂停」「跳过休息」「切换置顶」会直接篡改真实 SQLite 数据和真实窗口位置。
  - `src-tauri/src/commands/mod.rs:2718`：右键菜单写死 `隐藏至托盘 (Alt+H)`，未使用动态 `core.effective_hotkey`。
- **修复方案**：
  1. 提取统一的 `format_tray_tooltip(&RuntimeSnapshot) -> String` 与 `sync_tray_tooltip(&AppHandle, &SharedCore)`，在初始化、所有状态跃迁、可见性切换及定时器自然结束时同步刷新托盘提示（如 `Verin · 就绪`、`Verin · 休息已满`）。
  2. `handle_tray_action` 在 `core.tour_stage.is_some()` 时直接拦截并发送轻提示（不触碰真实状态与窗口）。
  3. 右键菜单「隐藏至托盘」动态拼接 `effective_hotkey`。

---

### P1 级缺陷（稳定性 / 并发 / 输入边界 / 生命周期，本次一并修复）

#### P1-1 · Win32 系统唤醒重复触发 `NativeSystemEvent::Resume`
- **代码依据**：`src-tauri/src/window/win32.rs:819` 同时对 `PBT_APMRESUMEAUTOMATIC` 与 `PBT_APMRESUMESUSPEND` 派发 `Resume`。Windows 在用户唤醒机器时会先后连续发送这两个广播，导致 `on_system_resume`、快照推送和窗口重同步执行两次。
- **修复方案**：仅在 `PBT_APMRESUMEAUTOMATIC` 时派发 `NativeSystemEvent::Resume`（Windows 文档保证无论自动唤醒还是用户唤醒均必发 `PBT_APMRESUMEAUTOMATIC`）。

#### P1-2 · 窗口关闭或操作系统关机缺少最终检查点落盘
- **代码依据**：`src-tauri/src/lib.rs` 未注册 `.on_window_event(...)`，仅托盘退出菜单调用 `checkpoint_before_exit`，若用户按 `Alt+F4` 或系统关机，最多丢失近 5 秒的 `runtime_state` / `task_paused_sec` 进度。
- **修复方案**：在 `src-tauri/src/lib.rs` 注册 `.on_window_event`，捕获 `WindowEvent::CloseRequested | WindowEvent::Destroyed` 时立即调用 `commands::checkpoint_before_exit(win.app_handle())`。

#### P1-3 · 非引导 IPC 命令构建快照前未同步单调时钟，导致倒计时短暂回跳 1 秒
- **代码依据**：仅 `get_bootstrap_state` 调用了 `sync_monotonic()`，而 `toggle_substep`、`set_surface`、`update_settings`、`add_later_item` 等命令直接读取 `core.engine.runtime` 中的旧值（滞后可达 250ms）。
- **修复方案**：在 `PomodoroEngine` 新增无副作用的只读方法 `synced_runtime_snapshot(&self) -> RuntimeSnapshot`，供 `build_bootstrap_dto` 统一使用；并在 `set_surface` / `hide_window` / `show_window` / `toggle_window_visibility_native` 写库前调用 `sync_monotonic()`。

#### P1-4 · 游标刻度尺在丢失指针捕获时 `isDragging` 永久卡死，且吸附动画期间切页会丢弃时长修改
- **代码依据**：
  - `src/motion/vernierDial.ts:104-110`：未监听 `lostpointercapture`，若拖拽中系统弹窗/热键夺走焦点，`isDragging` 永远保持 `true`，导致 `main.ts::render()` 持续跳过重绘。
  - `src/main.ts`：`pushView`、`switchSurface`、`hide-window` 未调用 `vernierDial.flushPendingSnap()`，滚轮/点击调整时长尚未落稳就跳转页面会静默丢失 `focusMin` 修改。
- **修复方案**：在 `vernierDial.ts` 增加 `lostpointercapture` 监听收尾拖拽；在 `main.ts` 抽取 `flushPendingDialMinute()`，在 `pushView`、`switchSurface`、`hide-window`、`start-focus` 中统一落盘未提交的吸附时长。

#### P1-5 · 表单与关键计时动作缺少并发防重入锁，快速连击可产生重复记录/任务
- **代码依据**：`src/main.ts` 中 `qf.onsubmit`、`tef.onsubmit`、`mlf.onsubmit`、`sdf.onsubmit`、`hif.onsubmit`、`el.slipForm.onsubmit` 以及 `start-focus` / `start-next-focus` / `skip-break` 均无 in-flight 保护。
- **修复方案**：为表单提交添加轻量 `dataset.submitting` 防连击锁，为关键计时跃迁（`start-focus` / `start-next-focus` / `skip-break`）添加 `transitionBusy` 并发锁，出错时在 `finally` 中安全释放。

#### P1-6 · 开启「开机自启」写入 Windows 注册表失败时仍将 `auto_start_os = true` 持久化并静默吞错
- **代码依据**：`src-tauri/src/commands/mod.rs:1545-1567` 先 `repo::save_settings` 后调 `autolaunch.enable()/disable()`，失败后仅写日志，导致 UI 显示「已开启」与实际系统状态不符。
- **修复方案**：当 `autolaunch.enable()/disable()` 返回错误时，将 `core.engine.settings.auto_start_os` 回滚为 `prev_autostart`、重新保存设置并返回明确的 `AppError::Internal` 错误提示给前端。

#### P1-7 · 任务备注缺少长度上限，且超长子步骤在入库时被静默丢弃
- **代码依据**：`src-tauri/crates/floattodo-core/src/storage/repo.rs:193-260` 未校验 `note` 长度，`sub_texts` 超过 200 字直接跳过不入库；`src/views/renderers.ts:547` 的 `#teNote` 缺少 `maxlength`。
- **修复方案**：`repo.rs` 在创建/更新任务时校验 `note` 不超过 1000 字，对超长单条子步骤给出明确校验错误（超过 200 字提示），前端 `#teNote` 增加 `maxlength="1000"`。

---

### P2 级缺陷（资源微泄漏与代码质量门禁）

#### P2-1 · 胶囊按钮每次点击泄漏 1 个 `window` 级 `pointercancel` 监听器
- **代码依据**：`src/motion/hoverEngine.ts:94-101` 同时以 `{ once: true }` 注册 `pointerup` 与 `pointercancel`，正常点击仅消费 `pointerup`，导致 `pointercancel` 闭包累积在 `window` 上。
- **修复方案**：在 `release` 回调中显式 `removeEventListener` 同时移除两个监听器。

#### P2-2 · `cargo clippy --workspace --all-targets -- -D warnings` 未通过（共 17 条告警）
- **代码依据**：
  - `src-tauri/src/commands/mod.rs:2327, 2840`：2 处 `clippy::needless_return`
  - `src-tauri/src/window/win32.rs:766`：1 处 `clippy::unwrap_or_default`（`HRGN::default()`）
  - `src-tauri/crates/floattodo-core/src/storage/tests.rs`：10 处 `clippy::inconsistent_digit_grouping` + 1 处 `clippy::module_inception`
  - `src-tauri/crates/floattodo-core/src/domain/tests.rs`：2 处 `clippy::field_reassign_with_default` + 1 处 `clippy::module_inception`
- **修复方案**：逐项清理全部 17 条告警，使工作区在 `--all-targets -- -D warnings` 下实现 **0 warning**。

---

## 三、潜在风险与未覆盖实机验证项（如实披露）

以下事项在当前单机自动化测试环境中无法 100% 物理模拟，已通过代码走查确认主路径防御到位，建议正式发布前由人工在目标环境完成抽检：
1. **双屏异构 DPI（如 100% + 150%/200%）热插拔与跨屏拖拽**：当前测试机未连接第二块物理显示器；`spatial.rs` 坐标夹紧与 `WM_DPICHANGED` 已通过单元测试与代码审计，但真实多屏拖动仍需实机验收。
2. **真实 Windows 睡眠 / 休眠（>15 分钟与 <15 分钟）及 24 小时跨夜长跑**：算法逻辑（`on_system_resume`、跨日 `stat_day` 刷新与后台每日备份）已有自动化测试，但真实内核电源事件与长时间内存驻留曲线需人工长跑观察。
3. **长时间隐藏态 WebView2 音频播放与 Windows 效率模式（EcoQoS）**：已配置 `--disable-background-timer-throttling` 等 WebView2 启动参数，但在极端省电/锁屏策略下的提示音及时性建议实机验证。
4. **`win32.rs` Z-order 遍历上限 64 窗口**：`is_taskbar_above_window` 限制最多向上遍历 64 个顶层窗口以避免死循环，极端情况下系统存在超过 64 个置顶浮窗时可能漏检（实际桌面环境极罕见）。
5. **系统全局快捷键跨应用冲突**：当前已内置 `Alt+H` → `Ctrl+Alt+H` 回退并回显 `effectiveHotkey`，但被管理员权限进程独占的快捷键在无提示覆盖时需用户手动避让。

---

## 四、后续版本架构优化建议（列入 v1.1，本次不改动）

为遵循「不做无故重构、不破坏现有稳定行为」原则，以下建议仅作架构演进记录：
1. **模块化拆分 `src-tauri/src/commands/mod.rs`（当前约 3050 行）**：可按职责拆分为 `commands/{timer,tasks,records,window,tour,tray}.rs`，降低单文件维护成本。
2. **大任务/记录规模下的增量推送**：当前每次 IPC 返回完整 `BootstrapStateDto`（含全量任务与前 50 条记录），个人日常使用毫秒级完成；若未来用户任务突破数千条，可演进为分域增量事件。
3. **自动化 UI 冒烟接入 Tauri WebDriver（Windows 原生窗口实测）**：目前 Playwright E2E 基于浏览器 mockBackend，Rust 侧由 `cargo test` 覆盖；后续可引入 Tauri WebDriver 对原生 `HWND` 做真机端到端校验。
4. **结构化错误码枚举透传前端**：目前前端对部分业务错误统一显示「操作失败，请重试」或 toast，后续可将可恢复校验错误（如自启写入失败、备注超长）直接展示后端人类可读文案。

---

## 五、本次修复范围与严格边界约束

- **允许修改**：仅修复第二节列出的 P0-1 ~ P0-6、P1-1 ~ P1-7、P2-1 ~ P2-2 共 15 项已确认缺陷，并新增对应单元测试与 E2E 回归测试。
- **严禁改动**：
  - 不改动现有视觉样式、配色、字体、间距、布局和过渡动画（`src/styles/app.css` 保持 0 改动）；
  - 不改变现有正常交互流程、新手引导脚本与声效三级策略；
  - 不执行 `git reset`，保留当前工作区所有未提交改动。

---

## 六、修复与回归验证跟踪表

| 编号 | 级别 | 概要 | 修复状态 | 自动化验证 |
| :--- | :--- | :--- | :---: | :--- |
| P0-1 | P0 | `BREAK_DONE` 返回主页退出休息态并复位周期 | 已修复 | `audit-regression.spec.ts` (P0-1) |
| P0-2 | P0 | 删除当前专注任务前先切任务并保分段快照 | 已修复 | `cargo test` (`deleting_active_focusing_task_after_60s_preserves_slice_without_fk_failure`) + E2E (P0-2) |
| P0-3 | P0 | 损坏库备份恢复改按 mtime 降序选最新有效备份 | 已修复 | `cargo test` (`corrupt_recovery_prefers_newer_daily_backup_over_older_pre_migration_backup`) |
| P0-4 | P0 | 隐藏/切换可见性清理 `slip_origin` 与 `warning_card_origin` | 已修复 | 编译通过 + 前后端状态流核查 + 既有隐藏/警告卡 E2E |
| P0-5 | P0 | 禁止 `OVERLEARNING` 暂停、修复胶囊/右键菜单与任务轮换 | 已修复 | `cargo test` (`overlearning_forbids_pause_and_synced_snapshot_reflects_live_clock`) + E2E (P0-5) |
| P0-6 | P0 | 托盘 tooltip 全状态刷新 + 托盘操作隔离引导沙盒 + 动态快捷键 | 已修复 | 编译与 Clippy 通过 + 引导隔离 E2E |
| P1-1 | P1 | Win32 仅监听 `PBT_APMRESUMEAUTOMATIC` 消除重复唤醒 | 已修复 | 编译与 Clippy 通过 |
| P1-2 | P1 | `lib.rs` 增加关窗/销毁检查点落盘 | 已修复 | 编译与 Clippy 通过 |
| P1-3 | P1 | `synced_runtime_snapshot` 消除 IPC 快照时钟回跳 | 已修复 | `cargo test` (`overlearning_forbids_pause_and_synced_snapshot_reflects_live_clock`) |
| P1-4 | P1 | VernierDial `lostpointercapture` 兜底 + 切页 flush 时长 | 已修复 | Vitest (`vernierDial.test.ts`) + E2E (P1-4) |
| P1-5 | P1 | 表单与关键计时跃迁并发防重入锁 | 已修复 | E2E (`audit-regression.spec.ts` P1-5) |
| P1-6 | P1 | `auto_start_os` 注册表失败自动回滚并报错 | 已修复 | 编译与 Clippy 通过 |
| P1-7 | P1 | 任务备注 1000 字上限 + 子步骤 200 字校验一致 | 已修复 | `cargo test` (`task_note_and_substep_length_validation_enforces_bounds`) |
| P2-1 | P2 | `hoverEngine` 释放按钮时同步移除 `pointercancel` | 已修复 | 类型检查 + 胶囊悬停 E2E |
| P2-2 | P2 | 清理全部 17 条 Clippy 告警实现 `-D warnings` 0 告警 | 已修复 | `cargo clippy --workspace --all-targets -- -D warnings` 0 告警 |

### 回归验证汇总（实测结果）
- `pnpm typecheck`：通过（0 错误）
- `pnpm test`（Vitest）：**7 文件 / 35 用例全部通过**
- `pnpm build`（Vite 生产构建）：通过
- `cargo test --workspace`：**26 / 26 通过**（含本次新增 4 项审计单测）
- `cargo clippy --workspace --all-targets -- -D warnings`：通过（**0 告警 / 0 错误**）
- `pnpm exec playwright test --workers=4`：**35 / 35 通过**（含本次新增 4 项审计 E2E 用例，所有既有 UI/动效/引导/记录用例 0 退化）
