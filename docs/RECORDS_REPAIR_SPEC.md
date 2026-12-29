# Verin · 「记录与统计」功能全面修复与增强规格说明书（RECORDS_REPAIR_SPEC）

> **文档状态**：已完成并全部验收通过（Phase 1–5 闭环通过）  
> **创建日期**：2026-12-29  
> **适用范围**：Verin · 墨刻时仪（`D:\ccgui\FloatTodo`），涵盖 Rust Core（`floattodo-core`）、Tauri IPC 命令层、WebView2 前端视图/样式、Mock 后端、引导沙盒及全链路自动化测试。  
> **上游依据**：[PRD.md](PRD.md)、[DESIGN_SPEC.md](DESIGN_SPEC.md)、[DATABASE.md](DATABASE.md)、[ARCHITECTURE.md](ARCHITECTURE.md)、[pause-escalation-and-quick-strike.md](pause-escalation-and-quick-strike.md)、[TEST_PLAN.md](TEST_PLAN.md)、[WINDOW_REPAIR.md](WINDOW_REPAIR.md)

---

## 一、目标与核心原则

本次专项修复旨在彻底清零「记录与统计」功能审查中发现的全部 **P0 数据账目缺陷、P1 功能与边界缺陷、P2 视觉/可访问性与测试缺口**，并同步落地 **4 项高价值增强能力**（分页加载与精确单日汇总、记录筛选、支持日期/时段的补录、7 日趋势双维度切换与详情查看）。

### 严格约束与修改边界（严禁改动其他正常功能）

1. **数据零破坏**：保持 SQLite Schema v2 完全向后兼容，不修改既有 7 张表的字段、约束与历史数据，不执行破坏性迁移。
2. **几何与美学守恒**：
   - 待机首页（`IDLE`）窗口尺寸与 `prototype-v3` 保持 `0px` 误差；
   - 所有子页继续沿用首页外框高度、内部 `.subpage-body` 滚动，不触发原生窗口尺寸跳变；
   - 严格遵循「晨纸 / 夜墨」5 语义色、离线字体栈与克制极简风格，零弹窗轰炸。
3. **单一事实来源**：Rust Core 与 SQLite 始终为账目、统计、分页与撤销的唯一权威；`mockBackend.ts` 与 `tour/sandbox.ts` 与之保持 1:1 语义一致。

#### 严禁触碰的功能与文件清单（Out-of-Scope / 零改动红线）
本次修复仅作用于「记录与统计」链路及其直接相关的记账/恢复逻辑，**严禁顺手重构、修改或影响以下任何正常功能**：

| 保护领域 | 严禁改动的文件 / 逻辑 |
| :--- | :--- |
| **Win32 窗口、形变、拖动与任务栏覆盖** | `src-tauri/src/window/win32.rs`、`crates/floattodo-core/src/window/spatial.rs`、`src/motion/morph.ts`、`src/motion/hoverEngine.ts`、`src/motion/capsuleLayout.ts`、`src/motion/tooltip.ts`、`src/motion/vernierDial.ts`；以及 `commands/mod.rs` 中的窗口拖动、8 边缩放、形变画布（`prepare/present/reveal/commit_morph_canvas`）、任务栏 Z-order 守护与过渡桥逻辑。 |
| **悬浮胶囊与暂停四档警示** | 胶囊视图渲染、快捷托盘与高光、`src/pause/escalation.ts`、四档警示色阶/滚轮换牌/流动文案/警示卡展开缩回节奏、`src/audio/acoustic.ts` 声学合成。 |
| **主界面首页、休息视界与普通专注流** | 首页待机布局与 `0px` 几何基准、机械刻度尺、任务栏 `✓` 三拍划掉轮换与空清单原位直写、`↺ 重置新轮`、闪念条（`#capSlip`）、子步骤勾选、`±5m` 调时、休息视界（`rest`）视觉与延长/跳过逻辑；单任务常规「提前完成」弹窗文案与 3 选 1 流转保持 100% 原样（仅在存在轮内前序分段时补充透明分段说明）。 |
| **任务管理、设置页、托盘与热键** | 任务/子步骤/稍后处理页的 UI 与交互、设置页现有布局与开关（本次**不新增**任何设置项）、`src-tauri/src/system/tray.rs` 与 `hotkey.rs` 全局快捷键逻辑。 |
| **交互式教学引导（Tour）** | `src/tour/steps.ts`、`src/tour/controller.ts`、`src/tour/positioning.ts`、`src/styles/tour.css` 与原生 `enter/exit_tour_stage` 逻辑零改动；仅补全 `src/tour/sandbox.ts` 中原本为 no-op 的记录方法，保持 100% 内存隔离。 |
| **全局主题与窗口外框样式** | `src/styles/tokens.css`、`src/styles/base.css`、`src/styles/surfaces.css` 零改动；CSS 改动严格限定在 `src/styles/components.css` 的记录/补录/详情区块内。 |

> **边界验收红线**：全部既有测试（Vitest 原有 29 项、Rust 原有 18 项、Playwright 原有 28 项，含双主题首页 `0px` 几何校验、胶囊托盘高光、暂停警示、划掉轮换、9 步交互引导）必须**零删改原断言、100% 原样通过**。

---

## 二、问题清单与详细修复规格

### 2.1 P0 · 数据一致性与记账准确度修复

#### P0-1：删除记录事务回退任务统计 + 4 秒无损撤销
- **现状问题**：`repo::insert_session` 写入 `completed`/`early_done` 专注记录时会累加 `tasks.done_pomo` 与 `tasks.actual_sec`，但 `repo::delete_session` 仅删除 `focus_sessions` 行，导致任务页番茄数与时长永久虚高。
- **修复规格**：
  1. **事务扣减**（`repo::delete_session`）：在单个数据库事务内先查出待删 `FocusSession` 完整快照；删除该行后，若 `kind == "focus"` 且 `status IN ("completed", "early_done")` 且 `task_id` 存在，原子扣减：
     - `tasks.done_pomo = MAX(0, done_pomo - session.pomo_credit)`
     - `tasks.actual_sec = MAX(0, actual_sec - session.actual_sec)`
     - 更新 `tasks.updated_at = now_ms`。
  2. **4 秒无损撤销**（新增 `restore_deleted_session` 命令）：
     - Rust `SharedCore` 暂存最近一条被删除的 `FocusSession` 快照（`last_deleted_session: Option<DeletedSessionBackup>`，在下次删除/新建/重置或 15 秒自然过期后清理）；
     - 调用 `restore_deleted_session` 时，在事务内按原 `started_at`、`ended_at`、`stat_day`、`actual_sec`、`target_sec`、`paused_sec`、`pause_count`、`pomo_credit`、`source`、`status`、`note` 恢复记录；
     - 若原关联 `task_id` 仍存在，同步加回 `tasks.done_pomo` 与 `tasks.actual_sec`；若原任务已被删，则自动将 `task_id` 置为 `None` 并保留 `task_title_snapshot` 恢复，绝不因外键报错。
  3. **前端防误触交互**：
     - 记录详情页点击「删除记录」后，不弹出重型模态框，而是按钮原地变为朱砂高亮「确认删除？」（3 秒未再次点击自动复原，失焦或离开页面复原）；
     - 再次点击确认后执行删除，返回记录列表并在底部浮现 **4 秒带「撤销」按钮的轻提示**（复用 `.toast-pill.has-action`）。

#### P0-2：轮内分段记账、提前完成阈值口径统一与切换任务分段闭环
- **现状问题**：
  1. 轮内用首页 `✓` 划掉任务 A 后，切到任务 B 短暂专注再点「完成」，`request_finish_focus` 用整轮 `confirmed_sec` 判断 5 分钟并向弹窗报告整轮分钟数，而 `confirm_finish_focus` 只写入当前段 `seg_elapsed`，造成弹窗承诺与实际入账矛盾，且允许不足 1 分钟的新段记为 `early_done`；
  2. 专注中通过「任务切换抽屉」或「任务页点选/勾选完成」切换任务时未做分段结算，导致旧任务时长全部算到新任务名下；
  3. `mockBackend.ts` 在提前完成、结束复盘路径仍按 `runtime.confirmedSec` 记账，轮内划掉后会重复统计。
- **修复规格**：
  1. **权威口径统一**（`pomodoro.rs`）：
     - 提前完成是否进入 3 选 1 确认卡，继续以**本轮已连续有效专注时长 `confirmed_sec >= 300s`** 判断（保证连续学习满 5 分钟即可自由选择复盘 / 提前短休 / 提前结束，不因中途完成前序任务而剥夺正常流转）；
     - `FinishRequestOutcome::ConfirmRequired` 扩展字段：
       ```rust
       ConfirmRequired {
           elapsed_min: i64,         // 本轮累计已专注分钟
           segment_elapsed_min: i64, // 当前任务分段已专注分钟（四舍五入，不足 60s 时为 0）
           remaining_min: i64,       // 距完整周期剩余分钟
           has_prior_segment: bool,  // 本轮是否已存在前序分段入账
       }
       ```
     - 弹窗文案透明对齐（`renderFinishModalHtml`）：
       - 无前序分段（`hasPriorSegment === false`）：保持原有文案完全不变；
       - 有前序分段（`hasPriorSegment === true`）：明确告知「本轮已累计专注 X 分钟（前序任务已分段记账，当前任务 Y 分钟）」，选项说明同步写明当前任务将记入 Y 分钟（若当前段 `< 60s` 则说明「前序分段已保留，当前段不足 1 分钟不另记重复记录」）。
     - `confirm_finish_focus(EarlyBreak | EarlyIdle)` 与 `finish_overlearning`：
       - 若无前序分段（`segment_confirmed_sec == 0.0`），按实际 `seg_elapsed` 写入 `early_done`；
       - 若有前序分段且 `seg_elapsed >= 60.0`，写入当前任务 `early_done`（`pomo_credit = 0`）；若 `seg_elapsed < 60.0`，跳过写入无效零碎短段，保留前序已入账记录。
  2. **任意专注中切任务自动分段**（`pomodoro.rs::select_current_task`）：
     - 当处于 `FOCUSING` 或 `PAUSED` 且目标 `task_id != current_task_id` 时：
       - 若当前段已专注 `seg_elapsed >= 60.0`，先为旧任务写入一条 `early_done`（`pomo_credit = 0`）分段记录；
       - 推进 `segment_confirmed_sec = confirmed_sec`、`segment_started_at_ms = Some(now_ms)`，重置当前段 `paused_sec = 0.0` 与 `pause_count = 0`；
       - 再切换 `current_task_id` 并同步目标任务的 `task_paused_sec`。
     - 若 `seg_elapsed < 60.0`（如刚开局误选后马上换任务），不写多余记录，直接切换任务。
  3. **Mock 后端 1:1 同步**（`mockBackend.ts`）：
     - 对齐 `selectCurrentTask`、`requestFinishFocus`、`confirmFinishFocus`、`finishOverlearning`、`startNextFromBreakDone`、`deleteSession`、`restoreDeletedSession` 的全部段锚点重置与记账逻辑，彻底消除重复记账与浏览器/原生行为漂移。

#### P0-3：崩溃/离线恢复时间倒挂与复盘任务未轮换修复
- **现状问题**：`recovery.rs` 离线完成专注时按 `started_at_ms + target_sec * 1000` 计算 `ended_at`，存在暂停或分段时会算错结束时间，甚至出现 `ended_at < started_at`；且 `OVERLEARNING` 离线完成/超时后未轮换离开已完成任务。
- **修复规格**（`recovery.rs`）：
  1. 在覆写 `rt.last_checkpoint_ms = now_ms` 之前保留 `let prev_checkpoint_ms = rt.last_checkpoint_ms;`；
  2. 离线自然完成（`total >= target && delta_sec < FOCUS_STALE_SEC`）：
     - 真实结束时刻按溢出时间反推：`let overflow_ms = ((total - target).max(0.0) * 1000.0).round() as i64;`
     - `let end_ms = (now_ms - overflow_ms).clamp(start_ms, now_ms);`（恒保证 `started_at <= ended_at <= now_ms`）；
  3. 离线超时清理（`delta_sec >= FOCUS_STALE_SEC`）：
     - 有效结束时刻取 `prev_checkpoint_ms.clamp(start_ms, now_ms)`（准确反映关闭前最后确认时刻，不忽略暂停）；
  4. 当恢复前状态为 `PomodoroPhase::Overlearning` 且本次恢复结算/清理完成时，调用 `first_open_task_id(conn)` 将 `rt.current_task_id` 自动轮换至下一未完成任务（无则回退 `None` 自由专注）。

---

### 2.2 P1 · 跨日实时刷新、分页筛选、补录增强与信息完整展示

#### P1-1：跨零点（00:00）统计自动刷新 + 每日热备 + 独立统计 IPC
- **后端**（`commands/mod.rs`、`lib.rs`、`db.rs`）：
  1. `SharedCore` 记录 `last_stat_day: i32`（初始化为启动时的本地自然日 `YYYYMMDD`）；
  2. `spawn_background_timer` 每 5 秒（`tick_count % 20 == 0`）检查当前本地自然日，**即便处于 `IDLE` / `BREAK_DONE` 也不跳过此轻量整数比对**（无 SQLite 访问，待机 CPU 增量可忽略）：
     - 一旦检测到跨自然日：更新 `last_stat_day`，广播最新 `state:snapshot` 刷新首页与记录页，并在独立后台线程异步执行一次 `db::ensure_daily_backup`（落实 `DATABASE.md §4.1` 跨日热备）；
  3. 新增并注册独立 IPC 命令：
     - `get_stats_summary()` → 返回实时 `StatsSummary`（落实 `ARCHITECTURE.md §7.1`）；
     - `query_focus_sessions(params)` → 独立分页与筛选查询接口（见下节）；
     - `restore_deleted_session()` → 4 秒无损撤销删除接口。
- **前端**（`main.ts`）：
  - 每次进入「记录与统计」页（`pushView('stats')`）以及文档由隐藏切回可见且日期已变化时，主动调用后端刷新最新 `stats` 与当前记录分页，彻底消除「概览停在昨天、记录切到昨天」的自相矛盾。

#### P1-2 & 可选增强 1：分页加载（「加载更多」）+ 精确全库单日合计 + 列表筛选
- **后端接口**（`repo.rs`、`commands/mod.rs`）：
  - 新增 `SessionFilter`：`all`（全部专注记录）| `valid`（仅有效专注：`status IN ('completed', 'early_done')`）。
  - 新增 `SessionPageDto`：
    ```rust
    pub struct SessionPageDto {
        pub items: Vec<FocusSession>,       // 当前页记录（按 ended_at DESC, id DESC）
        pub total: i64,                     // 当前筛选条件下总条数
        pub has_more: bool,                 // offset + items.len() < total
        pub day_totals: HashMap<i32, i64>,  // 本页涉及的每个 stat_day 在全库中的精确有效总秒数
    }
    ```
  - `query_focus_sessions(limit: i64, offset: i64, filter: String)`：默认每页 `40` 条（上限 `200`）；`day_totals` 直接由 SQL 对本页出现的所有 `stat_day` 聚合全库有效时长，**彻底解决分页截断导致边界日期总时长少算的问题**。
  - 顺带将 `build_bootstrap_dto` 内的默认首屏 `sessions` 条数收紧为 `40` 条（减轻高频操作序列化开销），记录页列表由分页缓存驱动，并在新增/补录/编辑/删除/撤销记录后自动刷新当前页。
- **前端交互**（`renderers.ts`、`main.ts`、`components.css`）：
  - 「学习记录」标签页顶部提供克制的轻量筛选胶囊：`全部` / `仅有效`（默认 `全部`，右侧以淡色小字显示 `共 N 条`）；
  - 列表底部当 `hasMore === true` 时展示柔和的「加载更多（已显示 X / 共 Y 条）」按钮，点击追加下一页并精确保持滚动位置，彻底突破 120 条上限。

#### P1-3 & 可选增强 2：补录专注增强（日期/时间选择 + 快捷时长 + 任务分组 + 外键安全）
- **后端**（`commands/mod.rs`、`repo.rs`）：
  - 扩展 `create_manual_session` 参数（向后兼容）：
    ```rust
    pub fn create_manual_session(
        state: State<'_, AppState>,
        task_id: Option<i64>,
        minutes: i32,
        note: String,
        ended_at_ms: Option<i64>, // 可选：指定补录结束时刻（UTC 毫秒），缺省为 now_ms
    ) -> Result<BootstrapStateDto, AppError>
    ```
  - 校验规则：
    - `minutes` 钳制至 `[5, 180]` 整数分钟；
    - `ended_at` 若传入则钳制为 `<= now_ms`（禁止补录未来时间），并拒绝过早的非法时间戳（早于 2020-01-01 返回校验错误）；`started_at = ended_at - minutes * 60_000`；`stat_day = local_stat_day_from_ms(ended_at)`；
    - `task_id` 校验：先查库确认任务存在，若不存在则自动将 `resolved_task_id = None`、标题回退 `"自由专注"`，避免 SQLite 外键错误；
    - `note` 统一 trim 并限制 `<= 200` 字（与详情页编辑备注保持完全一致）。
- **前端界面**（`renderManualLogPage`、`main.ts`）：
  - **对应任务**：`<select id="mlTask">` 内置「自由专注」+ `<optgroup label="进行中">` + `<optgroup label="已完成">`（仅在有已完成任务时显示该分组），清晰区分活跃与归档任务；
  - **专注时长**：保留 `5–180` 分钟输入框（默认 `25`），下方新增一排轻量快捷芯片：`15m` / `25m` / `45m` / `60m`，点击即填入并高亮；
  - **补录日期与结束时间**：
    - 轻量日期快捷切换：`今天` / `昨天` / `自选日期`（点击「自选日期」展开 `<input type="date" max="today">`）+ 紧凑的结束时间输入框 `<input type="time">`（默认当前时刻；切至「昨天」时默认设为 `21:00` 或保留已选时刻，用户可自由修改）；
    - 自动提示实际记录时段预览（如 `昨天 20:15–21:00 · 45m`），所见即所得；
  - **备注**：支持最多 `200` 字输入，并显示字数提示。

#### P1-4：时长精准显示、暂停时长与完整元数据呈现
- **精准单次时长格式**（`src/utils/format.ts` 新增 `fmtSessionDur(sec)`）：
  - `sec <= 0` → `0秒`
  - `0 < sec < 60` → `${Math.round(sec)}秒`（如 `5秒`、`42秒`，绝不再把误触 5 秒的放弃记录虚报为 `1m`）
  - `sec >= 60` → 沿用 `fmtDur(sec)`（如 `18m`、`1h 15m`）
  - 汇总时长 `fmtDur(sec)`：当 `0 < sec < 60` 时返回 `<1m`，`sec === 0` 返回 `0m`，`>= 60` 保持原有 `Xm` / `Xh Ym` 规则不变（兼容既有 `tests/formatters.test.ts`）。
- **跨年日期与跨午夜时段格式**（`src/utils/format.ts`）：
  - `dayLabel(statDay, now)`：当年显示 `今天` / `昨天` / `M月D日`，跨年显示 `YYYY年M月D日`；
  - 新增 `fmtTimeRange(startedAt, endedAt)`：同日显示 `14:00–14:25`，跨自然日显示 `23:50–次日 00:15`（或开始日标 `昨日 23:50–00:15`，统一用 `前日 23:50–00:15` 明确归属日为 `endedAt` 所在日）。
- **学习记录列表行增强**（`renderStatsPage`）：
  - 元数据行展示：`{时段} · {fmtSessionDur(actualSec)}` + 若 `pauseCount > 0` 展示 `· 暂停 ${pauseCount} 次${pausedSec > 0 ? `（${fmtSessionDur(pausedSec)}）` : ''}`；
  - `.log-note-preview` 增加 2 行省略（`-webkit-line-clamp: 2; overflow-wrap: anywhere`），防止长备注撑爆列表。
- **记录详情页完善**（`renderSessionDetailPage`）：
  - 顶部标题行：任务标题（`overflow-wrap: anywhere` 安全折行）+ 右侧状态/来源语义标签（`完整` / `提前结束` / `已结束` / `补录`）；
  - 紧凑 2×2 指标卡（`.session-meta-grid`，采用 `--bg-recessed` 圆角卡片，零视觉喧宾夺主）：
    1. **时间**：`今天 · 14:00–14:25`
    2. **专注时长**：`25m`（计时模式附 `/ 目标 25m`；补录附 `手动补录`）
    3. **番茄计入**：`+1 完整番茄` 或 `不计入（提前结束 / 补录 / 未完成）`
    4. **暂停情况**：`未暂停` 或 `暂停 N 次 · 共 Xm`
  - 学习备注 `<textarea id="sdNote" maxlength="200">` + 实时字数指示 `0/200`；
  - 底部「删除记录」采用原地二次确认（「确认删除？」）+ 返回后 4 秒撤销条。

#### 可选增强 3：概览页「近 7 日趋势」双维度切换与单日详情交互
- **后端模型升级**（`models.rs`、`repo.rs`、`domain.ts`）：
  - 扩展 `DayTrendBar`：
    ```rust
    pub struct DayTrendBar {
        pub stat_day: i32,
        pub label: String,
        pub pomos: i32,
        pub focus_sec: i64,     // 当日有效专注总秒数（completed + early_done）
        pub valid_count: i32,   // 当日有效专注条数
        pub is_today: bool,
    }
    ```
- **前端交互**（`renderStatsPage`、`main.ts`、`components.css`）：
  - `.trend-head` 右侧内置极简双态切换（`.mini-seg`）：**`番茄数`** | **`专注时长`**（默认 `番茄数`，记忆于 `uiFlags.trendMetric`，与现有默认外观一致）；
    - `番茄数` 模式：柱高按 `pomos` 比例计算，顶部显示番茄整数；
    - `专注时长` 模式：柱高按 `focusSec` 比例计算，顶部显示紧凑时长（如 `45m` / `1.5h`），让仅补录或频繁提前结束的用户同样看到真实的 7 日学习趋势；
  - 单日柱列 `.t-col` 支持鼠标悬停 / 键盘聚焦 / 点击选中：在柱状图下方一行极轻的汇总栏（`.trend-detail-line`）实时显示选中日详情，例如：`今天 · 2 番茄 · 1h 05m（3 次有效专注）`（未选中时默认展示今日或近 7 日日均摘要）；
  - 顶部 `.stat-strip` 保持 3 栏布局（`今日专注`、`本周累计`、`今日番茄`），为 `本周累计` 增加 `title="近 7 个自然日有效专注总时长"` 说明。

---

### 2.3 P2 · 主题细节、键盘可访问性与引导沙盒完善

1. **夜墨主题 Token 修正**（`src/styles/components.css`）：
   - `.log-tag.manual` 背景由硬编码 `rgba(53, 94, 139, 0.12)` 改为 `var(--indigo-wash)`，晨纸与夜墨双主题一致。
2. **完整键盘可访问性**（符合 `PRD.md §4`）：
   - `.log-row` 改为语义 `<button type="button" class="log-row">`（重置默认按钮对齐样式，自动获得 Tab 聚焦、`:focus-visible` 朱砂描边环、Enter/Space 打开详情）；
   - `.seg-tabs` 与记录筛选栏补充 `role="tablist"` / `role="tab"` / `aria-selected`；
   - `.t-col` 改为可聚焦 `<button type="button" class="t-col">` 以便键盘切换查看 7 日每日详情。
3. **引导沙盒真实记录交互**（`src/tour/sandbox.ts`）：
   - 实现纯内存版的 `createManualSession`、`updateSessionNote`、`deleteSession`、`restoreDeletedSession`、`queryFocusSessions`、`getStatsSummary`，并修正 `computeStats` 的 `weekSec` 按真实 7 日汇总、补齐 `DayTrendBar.focusSec` / `validCount`，确保第 9 步用户顺手体验「记录」页时全部交互真实反馈且 100% 隔离不污染真实数据库。

---

## 三、涉及文件与架构变更清单

| 模块层 | 文件路径 | 核心变更 |
| :--- | :--- | :--- |
| **Rust 领域模型** | `src-tauri/crates/floattodo-core/src/domain/models.rs` | 扩展 `DayTrendBar`（`focus_sec`/`valid_count`）、`FinishRequestOutcome::ConfirmRequired`（`segment_elapsed_min`/`has_prior_segment`）、新增 `SessionPageDto` |
| **Rust 状态机** | `src-tauri/crates/floattodo-core/src/domain/pomodoro.rs` | 统一 `request_finish_focus`/`confirm_finish_focus`/`finish_overlearning` 分段口径；`select_current_task` 专注中自动分段 |
| **Rust 存储与恢复** | `src-tauri/crates/floattodo-core/src/storage/repo.rs` | `delete_session` 事务回退任务番茄与时长并返回快照；新增 `restore_session`、`query_focus_sessions`（分页+筛选+全库精确 `day_totals`）；`get_stats_summary` 填充 `focus_sec`/`valid_count`；备注 200 字校验 |
| **Rust 崩溃恢复** | `src-tauri/crates/floattodo-core/src/storage/recovery.rs` | 修复离线完成与超时清理的 `ended_at` 计算防止时间倒挂；补齐 `OVERLEARNING` 恢复后的任务轮换 |
| **Tauri 命令与定时** | `src-tauri/src/commands/mod.rs`、`src-tauri/src/lib.rs` | 跨零点检测 + 推送快照 + 异步每日热备；注册 `get_stats_summary`、`query_focus_sessions`、`restore_deleted_session`；增强 `create_manual_session`（`ended_at_ms` 与外键安全校验）；缓存 `last_deleted_session` |
| **前端类型与工具** | `src/types/domain.ts`、`src/utils/format.ts` | 对齐新 DTO；新增 `fmtSessionDur`、`fmtTimeRange`、`fmtShortChartDur`；`dayLabel` 支持跨年年份、`fmtDur` 支持 `<1m` |
| **前端 IPC / Mock / 沙盒** | `src/ipc/client.ts`、`src/ipc/mockBackend.ts`、`src/tour/sandbox.ts` | 接入新命令；同步 Mock 分段记账/删改恢复/分页筛选；补全引导沙盒记录交互 |
| **前端视图与控制** | `src/views/renderers.ts`、`src/main.ts`、`src/styles/components.css` | 概览双维度趋势与单日详情条；记录筛选+分页+暂停时长+跨日时段+`<button>` 语义化；补录日期/时间/快捷芯片/任务分组；详情元数据卡+字数统计+原地二次确认+4 秒撤销；夜墨 `--indigo-wash` 修复 |
| **自动化测试** | `domain/tests.rs`、`storage/tests.rs`、`tests/formatters.test.ts`、`e2e/prototype.spec.ts` / `e2e/records.spec.ts` | 补齐 Rust、Vitest、Playwright 全覆盖回归测试 |

---

## 四、分阶段实施计划

1. **阶段 1 · Rust 核心与存储层**：更新 `models.rs`、`repo.rs`、`pomodoro.rs`、`recovery.rs`，编写并跑通全部新增 Rust 单元测试。
2. **阶段 2 · Tauri IPC 与跨日守护**：更新 `commands/mod.rs`、`lib.rs`，实现跨零点刷新与热备、分页查询、删除撤销与增强补录命令。
3. **阶段 3 · 前端契约、Mock 与引导沙盒**：更新 `domain.ts`、`format.ts`、`client.ts`、`mockBackend.ts`、`tour/sandbox.ts`，确保浏览器预览与原生桌面 1:1 行为一致。
4. **阶段 4 · 记录相关页面 UI 与交互**：更新 `renderers.ts`、`main.ts`、`components.css`，落地概览双维趋势、筛选分页、增强补录、详情元数据与删除确认/撤销、双主题与键盘无障碍。
5. **阶段 5 · 全量回归、Release 构建与实机验收**：
   - 运行 `pnpm typecheck`、`pnpm test`、`cargo test --workspace`、`pnpm build`、`pnpm exec playwright test --workers=4`；
   - 核验晨纸/夜墨双主题首页 `0px` 几何回归及所有记录子页固定外框内部滚动；
   - 重新编译 Release 版本并同步至 `D:\ccgui\FloatTodo\.build\Verin-Smooth\floattodo.exe`，启动供验收并同步记录到 [WINDOW_REPAIR.md](WINDOW_REPAIR.md)。

---

## 五、验收检查清单（Acceptance Checklist）

- [x] **P0-1 账目闭环**：删除任意关联任务的专注记录后，`tasks.done_pomo`、`tasks.actual_sec`、`todaySec`、`weekSec`、`todayPomos` 与 7 日趋势同步精确回退；点击 4 秒「撤销」后原记录与任务统计完整无损还原（原任务已删时优雅回退 `task_id = NULL`）。（Rust `delete_session_rolls_back_task_credits_and_restore_recovers_losslessly` + Playwright `e2e/records.spec.ts` 通过）
- [x] **P0-2 分段一致性**：专注中通过首页 `✓`、任务切换抽屉或任务页切任务，旧任务满 60 秒准确分段入账、零重复计算；轮内点击「完成」弹窗文案与实际入账时长完全吻合；Mock 后端与 Rust 行为完全一致。（Rust `mid_focus_task_switch_and_segmented_finish_align_totals_without_double_count` + `mockBackend.ts` 同步通过）
- [x] **P0-3 恢复时间准确**：模拟暂停+分段后的离线完成与超时清理，入库记录严格满足 `started_at <= ended_at <= now_ms`；`OVERLEARNING` 恢复后当前任务自动轮换。（Rust `recovery_after_pause_and_segment_never_inverts_timestamps_and_rotates_overlearning` 通过）
- [x] **P1-1 跨零点刷新**：跨 `23:59 → 00:01`（含跨月/跨年），概览页今日数据、7 日柱图「今」与记录页日期标签同步更新，并触发当日热备。（`commands/mod.rs` 5s 跨日检测 + 异步热备 + `get_stats_summary` + 前端进入/聚焦刷新 + `tests/formatters.test.ts` 跨月跨年测试通过）
- [x] **P1-2 分页与筛选**：超过 40 / 120 条记录时可通过「加载更多」完整浏览，边界日期的当日合计与全库真实总时长 100% 一致；`全部` / `仅有效` 筛选即时生效。（Rust `query_focus_sessions_paginates_filters_and_computes_exact_full_day_totals` + Playwright `e2e/records.spec.ts` 通过）
- [x] **P1-3 补录增强**：支持选择今天/昨天/历史日期与结束时间、快捷时长芯片、按进行中/已完成分组选任务；禁止未来时间；传入失效 `task_id` 不报错；`pomo_credit = 0` 且同步计入对应日期有效时长与任务 `actual_sec`。（`commands/mod.rs` + Playwright `e2e/records.spec.ts` 通过）
- [x] **P1-4 展示与防误触**：`< 60s` 放弃记录精确显示秒数而非 `1m`；列表与详情展示暂停时长、目标时长、状态标签、番茄计入；长备注 2 行省略不撑高列表；删除需原地二次确认并提供 4 秒撤销。（`tests/formatters.test.ts` + Playwright `e2e/records.spec.ts` 通过）
- [x] **可选增强 · 趋势双维**：概览 7 日趋势支持「番茄数 / 专注时长」切换，悬停或键盘聚焦柱子可查看该日日期、番茄数与有效时长。（Playwright `e2e/records.spec.ts` 通过）
- [x] **P2 视觉、无障碍与沙盒**：夜墨主题「补录」标签采用 `var(--indigo-wash)`；记录行/标签/趋势柱完整支持键盘 Tab + Enter/Space；引导模式内体验记录增删改真实生效且退出后 0 污染真实库。（`components.css` + `renderers.ts` + `tour/sandbox.ts` + `e2e/tour.spec.ts` 通过）
- [x] **边界守恒（零误伤其他功能）**：变更文件严格落在本文档第三节白名单内，未触碰 `win32.rs` / `spatial.rs` / `src/motion/*` / `src/pause/*` / `src/audio/*` / `src/tour/{steps,controller,positioning}.ts` / `tokens.css` / `base.css` / `surfaces.css` / `tray.rs` / `hotkey.rs`；既有 29 项前端单测、18 项 Rust 单测与 28 项 Playwright E2E 原断言零删改全部通过。
- [x] **回归门禁**：`pnpm typecheck`、`pnpm test`（32/32）、`cargo test --workspace`（22/22）、Playwright 全量 E2E（31/31）、双主题首页 `0px` 几何校验与 Release 实机启动全部通过。
