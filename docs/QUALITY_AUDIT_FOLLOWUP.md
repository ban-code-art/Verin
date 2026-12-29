# Verin 交付前复审

## 交付判断

**建议进入候选发布验证。** 14 个修前有失败证据的问题已修复并回归。P0 涉及数据恢复、错误计账或基本计时中断，P1 涉及进度、交互、异常路径或文件保留，P2 为受限条件下的计时偏差。额外防护和未经实机验证的风险单独列出，不计入 14 项。

|级别|数量|修复结果|
|---|---:|---|
|P0|4|空备份不得遮住有效数据，零字节主库恢复，崩溃补记原子提交，自然结束失败可重试|
|P1|9|时长边界、过期命令、稍后转任务、备注草稿、同名子步骤、快速录入、备份替换、日志清理、备份保留|
|P2|1|调整时长和休眠对账使用相同的计时起点|

## 审计记录（修改业务代码前）

范围为当前工作树的 Rust 核心、SQLite、Tauri 命令与 Windows 事件、前端页面、计时和形变、引导、模拟后端、构建配置和自动测试。原型目录仅作参考。沿用已有 QUALITY_AUDIT_REPORT.md 的已修复项作回归基线。已有 Vitest 35、核心 Rust 26、Chromium 35 全通过。新增用例使用临时库和虚拟时钟，故障注入只在测试连接创建 TEMP TRIGGER。以下行号指修前版本，核心路径相对 src-tauri/crates/floattodo-core/src。

### 已确认（新增用例修前失败）

|等级|证据与复现|后果|
|---|---|---|
|P0|storage/db.rs 171 起，损坏主库，含任务的有效备份之后放入 0 字节 .db。audit_empty_backup_cannot_mask_real_data|可写方式打开候选使空文件通过检查，恢复后任务数从 1 变 0。原备份仍在。|
|P0|storage/recovery.rs 49 起，补记成功后让 runtime_state 更新失败，再恢复同一快照。audit_recovery_rollback_does_not_duplicate_credit|同一次专注累计 2 个番茄。|
|P0|domain/pomodoro.rs 915，首次自然结束时拒绝插入记录，解除故障再次 tick。audit_failed_finish_can_retry_once|内存提前消耗 completed_token，后续不再结算。|
|P1|domain/pomodoro.rs 591，90 分钟第 5399 秒调用缩短。audit_last_seconds_adjustment_never_panics|下限 91 超过上限 90 引起 panic。按钮通常有禁用保护，后端边界仍可触发。|
|P1|domain/pomodoro.rs 865，专注两分钟收到迟到的退出休息命令。audit_stale_break_action_preserves_focus|当前轮被重置。直接重复开始也缺少状态校验。未在真实托盘复现竞态。|
|P1|storage/repo.rs 441，拒绝删除稍后条目后执行转任务。audit_promotion_failure_is_atomic|报告失败却已创建任务，重试可重复。|
|P2|domain/pomodoro.rs 171、600，运行 4 秒，调整时长，再模拟睡眠 60 秒且无挂起检查点。audit_adjustment_before_sleep_keeps_elapsed_time|恢复得到 60 秒而非 64 秒。|
|P1|src/main.ts 778、1758，记录详情输入 draft，点一次删除，尚未确认。e2e/quality.spec.ts|重绘清空未保存备注，取消删除也无法找回。|

### 风险与建议

- P1 主库打开的任意错误均触发隔离。锁冲突、权限、磁盘错误缺少损坏依据。隔离还会删除 WAL 旁文件。应区分错误并保留现场。
- P1 任务分段、手工补录、提前结束等路径包含多次写入。单个 SQL 失败或进程中断可能产生部分提交。后台及退出检查点忽略错误，日志还会报告成功。
- P2 src/main.ts 的 stats-load-more 缺少刷新代次检查，旧页可能混入新筛选。刷新已加载列表请求超过 200 行会被两端截短。跨日查询失败会提前标记已更新。
- P2 前端按页重建 DOM，需检查编辑态。长期记录查询按日重复聚合，建议用大库测量后决定索引。Windows 任务栏、混合 DPI、真实睡眠及系统退出需单独实机验收。
- 桌面仅主窗口授权，检查了 CSP、模板转义、IPC 边界和日志路径。本轮不作依赖无漏洞或所有输入均安全的保证。建议发布前复核安装包签名、更新来源与日志隐私。

## 修复方案（按执行顺序）

1. 只在确定损坏时隔离，候选只读核对结构和版本，保留旁文件。恢复补账和最终检查点同事务。
2. 计时写入用暂存引擎与 SQLite 同步提交。普通 tick 保持无事务。修复状态入口、时钟锚点、时长边界和检查点日志。合并任务联动写入。
3. 同记录重绘保留草稿。列表按 200 的接口上限分批刷新并丢弃过期应答。保留样式、布局和动效时序。
4. 先重跑复现用例，再跑工作区测试、静态检查、生产前端构建与完整浏览器回归。

## 第二轮故障注入与补充方案

- 已确认 P1。storage/repo.rs 的 update_task 和模拟端用文本映射单个完成标记。创建两个同名子步骤，只完成第一个，仅修改任务标题，audit_duplicate_substeps_keep_independent_progress 修前失败。按同名出现顺序逐个保留进度。
- 已确认 P1。src/main.ts 的 taskQuickForm 先清空后写入。让首次 createTask 拒绝，浏览器实测输入从 retry task 变为空。改为成功后再清空，并统一处理表单失败及过长子步骤。
- 潜在 P1。src-tauri/src/lib.rs 在单实例插件初始化前就运行数据库恢复。第二次启动可能与主实例同时补账。将恢复延后到单实例检查之后，守护尚未就绪的回调。真实双启动尚未验证。
- 潜在 P1。设置先改变内存再分两次提交，窗口显隐单写运行状态可能把当前秒数与旧检查点配对。采用事务提交和同一时点快照。自启动注册表与 SQLite 仍是两个系统。

## 第三轮存储边界与方案

- 已确认 P0。主库已存在但被截断到 0 字节时 SQLite 会直接初始化新库，audit_truncated_primary_uses_last_good_backup 未获得恢复来源。打开之前区分新建与截断。仅将已存在的空文件纳入损坏恢复。
- 已确认 P1。vacuum_into 开始就移除旧文件。在事务内强制 VACUUM 失败后 audit_failed_vacuum_preserves_previous_backup 读取原备份得到文件不存在。先生成临时文件，成功后再替换。恢复也先验证和复制候选，再隔离原库。
- 通过补充测试。第 1000 次专注完成后任务累计 1,500,000 秒和 1000 个番茄。每轮重复 tick 无额外记账。另在最后一步 runtime_state 写入失败时验证任务、记录和内存同步回滚。

## 文件保留策略补查与方案

- 已确认 P1。infra/logging.rs 的 cleanup_old_logs 对日志目录中所有超龄文件执行删除。临时目录放入 10 天前的 notes.txt 后测试证实被删除。
- 已确认 P1。storage/db.rs 的 prune_old_daily_backups 误把 floattodo-archive.db 算入每日备份。测试保留数为 1 时，最新的真备份被挤掉。
- 仅允许清理符合应用实际命名和日历日期的常规文件，跳过链接、目录和非标准名称。保留原来的七天和七份设置。

## 修复落实与复测

|检查项|结果|证据|
|---|---|---|
|Rust 工作区|40 项通过，核心新增 14 项，桌面壳未定义单测|scripts/run-cargo.ps1 test --workspace|
|前端单元|7 文件，35 项通过|pnpm test|
|Chromium|38 项通过，含新增 3 项|pnpm exec playwright test --workers=3|
|静态与构建|Clippy 工作区全目标无警告，TypeScript、Vite、Windows debug 与 release 构建和 git diff --check 通过|scripts/run-cargo.ps1 clippy --workspace --all-targets、pnpm build、scripts/run-cargo.ps1 build --release --locked|
|Windows WebView2|独立标识调试版两轮冒烟通过，原运行实例保留|本机 .build/audit/native-final.log|

### 具体落点与观察

- 核心层在 PomodoroEngine::transaction 中暂存引擎，等待 SQLite 提交后才发布。普通 tick 仅在到期时进入事务。测试覆盖插入失败、最后一步失败以及恢复失败后重试。storage/repo.rs 中关联写入共享事务，命令层同步处理勾选、切换、创建、删除和设置。检查点失败记录错误。
- storage/db.rs 只对明确的损坏错误和已存在的空主库启动恢复。只读检查版本、基本结构和完整性，先暂存副本再隔离，隔离时保留仍存在的 WAL/SHM。较新版本主库拒绝降级写入。仍沿用原产品的无有效备份时隔离并新建策略。备份无法还原上次备份之后未包含的修改。
- src-tauri/src/lib.rs 将数据库初始化放到单实例插件之后。独立测试进程使用 com.verin.audit.qafollowup 和临时目录，第二进程退出且其目录未创建数据库。实测真实 IPC 修改同名子步骤、拒绝迟到的跳休和重复开始、显隐状态切换、暂停后终止测试进程再启动，确认秒数、暂停态和设置保留，再继续和放弃。原实例占用 Alt+H，测试实例日志出现预期的备用快捷键尝试，未发送系统热键。最后两项文件清理修改使用临时目录单测复验，未重跑桌面冒烟。
- src/main.ts 的记录加载按每次最多 200 条分批，并核对请求代次和来源。e2e/quality.spec.ts 注入 250 条补录，加载到 240 条，进入末行详情后返回，并人为延迟旧页直至筛选切换。验证刷新后 240 条保留，新筛选只保留 40 条。此项修后验证，未计为修前实测缺陷。编辑保护仅覆盖同页面重绘，退出编辑页不会自动保存草稿。
- 浏览器用例验证日夜主题几何、形变中间帧、减少动效、重复结束、隐藏计时、底边闪念、暂停提示、引导中断和数据隔离。没有修改 CSS、字体、动画曲线或原型。复核了 hoverEngine 指针释放、morph 帧和定时器取消、引导退出解绑与音频节点停止。网页模拟后端的周期任务和全局 IPC 监听按单页面生命周期运行，后续支持热重挂载时应增加统一销毁入口。
- 检查了主窗口能力配置、模板文本转义、本地存储和异常日志。保护用户已有改动，未覆盖旧报告，未提交暂存区。未运行针对外部目标的测试，未上传本地数据。

Release 可执行文件位于 src-tauri/target/release/floattodo.exe，同目录有 WebView2Loader.dll。已检查正式应用标识，未包含测试标识。未运行这一正式标识的二进制，避免唤起正在运行的用户实例。

### 发布前剩余验收

1. Win10/11 真机，任务栏自动隐藏和覆盖、125% 与 150% 混合 DPI、拔插副屏、系统真实睡眠与关机、登录自启动。已有实例运行期间跳过会移动鼠标的整套任务栏脚本。验收应确认窗口可唤回、位置不越界、时长不重复入账。
2. 安装、升级、卸载和签名检查。隔离数据库测试无法替代历史版本真实用户库升级验证。确认旧库原件保留及恢复提示可见。
3. 多日真实运行监测内存、句柄、日志和大量历史记录的查询延迟。1000 轮虚拟时钟不能证明多日资源稳定。持久写入失败时仍需关注日志，建议后续加入用户可见的存储健康提示。系统注册表与数据库之间无法保证单事务一致。
4. 本机原始日志位于 .build/audit/，包括 repro.log、edge.log、prune.log、ui-repro.log、ui2.log、workspace-final.log、js2.log、post-e2e.log、clippy-final.log 和 native-final.log。该目录由 Git 忽略。可复跑的核心回归用例在 domain/tests.rs、storage/tests.rs、storage/db.rs、infra/logging.rs，浏览器回归在 e2e/quality.spec.ts。
