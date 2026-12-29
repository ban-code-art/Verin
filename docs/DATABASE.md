# FloatTodo · 本地数据持久化与数据库设计（DATABASE）

> 文档版本：v1.0
> 存储引擎：SQLite 3（Rust `rusqlite` bundled）
> 数据目录：`%LOCALAPPDATA%\FloatTodo\`

---

## 1. 存储位置与运行参数

### 1.1 目录布局
```text
%LOCALAPPDATA%\FloatTodo\
├── floattodo.db          # 主数据库（SQLite 3）
├── floattodo.db-wal      # WAL 预写日志
├── floattodo.db-shm      # WAL 共享内存索引
├── backups\              # 每日自动热备份（保留最近 7 份）
│   └── floattodo-2026-12-28.db
└── logs\                 # 应用运行与异常日志（保留最近 7 天）
    └── floattodo.2026-12-28.log
```

> 测试与开发隔离：启动传入 `--data-dir <path>`（或环境变量 `FLOATTODO_DATA_DIR`）可指定独立数据目录，避免自动化测试污染用户真实数据。

### 1.2 SQLite 连接初始化 PRAGMA
每次打开主库连接时必须依次执行：
```sql
PRAGMA journal_mode = WAL;        -- 并发读写安全 + 防断电损坏
PRAGMA synchronous = NORMAL;      -- WAL 模式下兼顾性能与持久化安全
PRAGMA foreign_keys = ON;         -- 强制外键完整性
PRAGMA busy_timeout = 3000;       -- 避免短暂锁竞争直接失败
PRAGMA temp_store = MEMORY;
```

---

## 2. 完整数据表结构（Schema v1）

### 2.1 `tasks`（学习任务表）
```sql
CREATE TABLE tasks (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT    NOT NULL CHECK (length(trim(name)) > 0 AND length(name) <= 100),
  note         TEXT    NOT NULL DEFAULT '',
  sort_order   INTEGER NOT NULL DEFAULT 0,
  done         INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  done_pomo    INTEGER NOT NULL DEFAULT 0 CHECK (done_pomo >= 0),
  actual_sec   INTEGER NOT NULL DEFAULT 0 CHECK (actual_sec >= 0),
  created_at   INTEGER NOT NULL,  -- UTC Unix 毫秒
  updated_at   INTEGER NOT NULL,
  completed_at INTEGER            -- NULL 表示未完成
);

CREATE INDEX idx_tasks_done_order ON tasks (done, sort_order ASC, id DESC);
```

### 2.2 `task_substeps`（任务检查子步骤表）
```sql
CREATE TABLE task_substeps (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id    INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  text       TEXT    NOT NULL CHECK (length(trim(text)) > 0 AND length(text) <= 200),
  done       INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_substeps_task ON task_substeps (task_id, sort_order ASC, id ASC);
```

### 2.3 `later_items`（闪念 / 稍后处理表）
```sql
CREATE TABLE later_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  text       TEXT    NOT NULL CHECK (length(trim(text)) > 0 AND length(text) <= 100),
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_later_created ON later_items (created_at DESC);
```

### 2.4 `focus_sessions`（专注与休息记录表）
```sql
CREATE TABLE focus_sessions (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id             INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  task_title_snapshot TEXT    NOT NULL DEFAULT '自由专注',
  kind                TEXT    NOT NULL CHECK (kind IN ('focus', 'short_break', 'long_break')),
  status              TEXT    NOT NULL CHECK (status IN ('completed', 'early_done', 'aborted', 'skipped')),
  source              TEXT    NOT NULL DEFAULT 'timer' CHECK (source IN ('timer', 'manual')),
  stat_day            INTEGER NOT NULL, -- 本地自然日 YYYYMMDD（如 20261228）
  started_at          INTEGER NOT NULL, -- UTC Unix 毫秒
  ended_at            INTEGER NOT NULL, -- UTC Unix 毫秒
  target_sec          INTEGER NOT NULL CHECK (target_sec >= 0),
  actual_sec          INTEGER NOT NULL CHECK (actual_sec >= 0),
  paused_sec          INTEGER NOT NULL DEFAULT 0 CHECK (paused_sec >= 0),
  pause_count         INTEGER NOT NULL DEFAULT 0 CHECK (pause_count >= 0),
  pomo_credit         INTEGER NOT NULL DEFAULT 0 CHECK (pomo_credit >= 0),
  note                TEXT    NOT NULL DEFAULT '',
  created_at          INTEGER NOT NULL
);

CREATE INDEX idx_sessions_day_kind ON focus_sessions (stat_day DESC, kind, started_at DESC);
CREATE INDEX idx_sessions_task     ON focus_sessions (task_id);
```

> **设计要点**：保存 `task_title_snapshot` 与 `ON DELETE SET NULL`，确保即使用户事后删除或重命名任务，历史学习记录仍保持客观、完整、不失真。

### 2.5 `app_settings`（应用配置键值表）
```sql
CREATE TABLE app_settings (
  key        TEXT PRIMARY KEY,
  value_json TEXT    NOT NULL,
  updated_at INTEGER NOT NULL
);
```

#### 配置项完整默认值对照表
| key | 类型 | 默认值 | 取值约束 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `focusMin` | integer | `25` | `[25, 90]` | 默认专注时长（分钟） |
| `shortBreakMin` | integer | `5` | `[1, 15]` | 短休息时长（分钟） |
| `longBreakMin` | integer | `20` | `[10, 45]` | 长休息时长（分钟） |
| `cyclesPerLong` | integer | `4` | `[2, 8]` | 进入长休息所需完整番茄轮数 |
| `strictMode` | boolean | `false` | `true / false` | 严格模式（禁止中途暂停） |
| `autoEnterBreak` | boolean | `true` | `true / false` | 专注结束后自动进入休息 |
| `autoStartFocus` | boolean | `false` | `true / false` | 休息结束后自动开始下一番茄 |
| `autoCapsule` | boolean | `true` | `true / false` | 开始专注时自动收为胶囊 |
| `capsuleShowTime` | boolean | `true` | `true / false` | 胶囊是否显示倒计时 |
| `capsuleShowProgress` | boolean | `true` | `true / false` | 胶囊是否显示顶部进度条 |
| `soundEnabled` | boolean | `true` | `true / false` | 提示音总开关 |
| `soundVolume` | integer | `72` | `[0, 100]` | 提示音量百分比 |
| `soundProfile` | string | `"bell"` | `"bell" \| "bamboo" \| "chord"` | 提示音色方案 |
| `theme` | string | `"day"` | `"day" \| "night"` | 主题外观（晨纸 / 夜墨） |
| `pinned` | boolean | `true` | `true / false` | 悬浮窗始终置顶 |
| `hoverScheme` | string | `"dock"` | `"dock" \| "veil" \| "wing"` | 内部扩展配置（v1 UI 锁定 `"dock"`，不暴露设置开关） |
| `morphScheme` | string | `"unfurl"` | `"unfurl" \| "iris" \| "mist"` | 内部扩展配置（v1 UI 锁定 `"unfurl"`，不暴露设置开关） |
| `autoStartOs` | boolean | `false` | `true / false` | Windows 开机自动启动（正式版新增） |
| `globalHotkey` | string | `"Alt+H"` | 合法系统热键 | 全局隐显快捷键 |

### 2.6 `window_positions`（窗口空间位置记忆表）
```sql
CREATE TABLE window_positions (
  surface_key  TEXT PRIMARY KEY CHECK (surface_key IN ('capsule', 'standard')),
  x            INTEGER NOT NULL,       -- Windows 虚拟桌面物理像素 X（允许负数，支持左副屏）
  y            INTEGER NOT NULL,       -- Windows 虚拟桌面物理像素 Y（允许负数）
  monitor_id   TEXT    NOT NULL,       -- 显示器唯一标识（设备名 + 分辨率签名）
  work_sig     TEXT    NOT NULL DEFAULT '', -- 记忆时的 rcWork 签名（left,top,right,bottom）
  dpi_scale    REAL    NOT NULL DEFAULT 1.0,
  is_custom    INTEGER NOT NULL DEFAULT 0 CHECK (is_custom IN (0, 1)),
  updated_at   INTEGER NOT NULL
);
```

> **坐标单位规范**：`x, y` 严格保存视觉矩形（`VisualRect`）左上角的 **Windows 虚拟桌面物理像素**；窗口标准尺寸（`320×52`、`376×344`）为逻辑 DIP，在定位与钳制时按 `round(logical * dpi_scale)` 换算为物理尺寸。

### 2.7 `runtime_state`（运行时断点快照单行表）
用于应对系统崩溃、强制结束、断电或正常重启后的无缝状态恢复：
```sql
CREATE TABLE runtime_state (
  id                INTEGER PRIMARY KEY CHECK (id = 1),
  state             TEXT    NOT NULL DEFAULT 'IDLE'
                    CHECK (state IN ('IDLE','FOCUSING','PAUSED','OVERLEARNING','SHORT_BREAK','LONG_BREAK','BREAK_DONE')),
  surface           TEXT    NOT NULL DEFAULT 'standard'
                    CHECK (surface IN ('capsule','standard','rest')),
  capsule_visible   INTEGER NOT NULL DEFAULT 1 CHECK (capsule_visible IN (0, 1)),
  pre_break_surface TEXT    NOT NULL DEFAULT 'capsule'
                    CHECK (pre_break_surface IN ('capsule','standard','hidden')),
  current_task_id   INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  cycle_index       INTEGER NOT NULL DEFAULT 0 CHECK (cycle_index >= 0),
  phase_token       INTEGER NOT NULL DEFAULT 1,
  completed_token   INTEGER NOT NULL DEFAULT 0,
  target_sec        INTEGER NOT NULL DEFAULT 1500,
  confirmed_sec     REAL    NOT NULL DEFAULT 0,
  paused_sec        REAL    NOT NULL DEFAULT 0,
  pause_count       INTEGER NOT NULL DEFAULT 0,
  started_at_ms     INTEGER,          -- 当前会话起始 UTC 毫秒
  last_checkpoint_ms INTEGER NOT NULL, -- 最近一次落盘 UTC 毫秒
  last_break_kind   TEXT    NOT NULL DEFAULT 'short' CHECK (last_break_kind IN ('short','long'))
);
```

---

## 3. 数据迁移策略

1. **版本号管理**：采用 SQLite 原生 `PRAGMA user_version`（初始 `0` → 建表后置为 `1`）。
2. **原子升级流程**：
   - 应用启动检查 `current_version < LATEST_SCHEMA_VERSION`；
   - **升级前先自动热备份** `backups/pre-migration-v{old}-{timestamp}.db`；
   - 每个迁移脚本（`migrations/0001_init.sql`、`0002_xxx.sql`）包裹在单个 `BEGIN IMMEDIATE ... COMMIT` 事务内执行，并在事务末尾更新 `PRAGMA user_version`；
   - 任意步骤失败自动 `ROLLBACK`，写入错误日志并提示用户安全回退，绝不留下半升级破损库。
3. **首次启动初始化**：
   - 正式版首次启动创建空库（**不再**写入原型里的演示假数据，避免污染真实用户的首次统计）；
   - 初始化 `runtime_state (id=1, state='IDLE', surface='standard')` 与 `app_settings` 默认项。

---

## 4. 备份、损坏检测与恢复策略

### 4.1 自动每日热备份
- 每日首次启动或跨自然日触发一次在线热备份：使用 SQLite 官方 `VACUUM INTO 'backups/floattodo-YYYY-MM-DD.db'`（或 Online Backup API），不阻塞正常读写。
- 自动清理超过 **7 份** 的最旧备份文件（保留 `pre-migration-*` 至少 3 份）。
- 备份操作在后台低优先级线程执行，失败仅记日志不打断用户使用。

### 4.2 启动完整性校验与自愈
1. 启动打开主库后执行轻量 `PRAGMA quick_check(1)`；
2. 若返回 `ok` → 正常加载 `runtime_state` 并按挂钟规则恢复会话；
3. 若检测到数据库损坏（罕见磁盘故障）：
   - 将损坏文件重命名为 `floattodo.corrupt-{timestamp}.db` 留证；
   - 自动从 `backups/` 中寻找最新一份通过 `quick_check` 的备份还原；
   - 若无可用备份，则初始化干净新库并向用户弹出清晰说明，确保应用永不“闪退无法启动”。

### 4.3 运行时断点恢复规则（与 `PRD.md` 对齐）
| 重启前 `runtime_state.state` | 离线时长 `deltaSec` | 恢复行为 |
| :--- | :--- | :--- |
| `FOCUSING` / `OVERLEARNING` | `confirmed_sec + deltaSec < target_sec` | 无缝续接倒计时，轻提示剩余时长 |
| `FOCUSING` / `OVERLEARNING` | 已超 `target_sec` 且 `deltaSec < 4h` | 自动补记 1 完整番茄（幂等防重）；若开启自动休息且尚未超出休息时长，无缝衔接休息倒计时，否则落入 `BREAK_DONE` / `IDLE` |
| `FOCUSING` / `OVERLEARNING` | 已超 `target_sec` 且 `deltaSec >= 4h` | 若离线前已专注 ≥ 5 分钟则记 `early_done` 真实时长，清理并回归 `IDLE` |
| `SHORT_BREAK` / `LONG_BREAK` | `confirmed_sec + deltaSec < target_sec` | 续接休息倒计时 |
| `SHORT_BREAK` / `LONG_BREAK` | 已超 `target_sec` | 记完成休息（长休归零 `cycle_index`），2 小时内落入 `BREAK_DONE`，超时落入 `IDLE` |
| `OVERLEARNING` | 离线未超期 / 已超期 | 与 `FOCUSING` 一致；关联任务的 `tasks.done = 1` 已在进入复盘时独立落盘，重启恢复无需重复改写任务表 |
| `PAUSED` / `IDLE` / `BREAK_DONE` | 任意 | 原样恢复状态与上次可见表面 |

> **时间显示约定**：`focus_sessions.started_at / ended_at` 与 `runtime_state.started_at_ms` 均存储 UTC Unix 毫秒；前端展示起止时刻（如 `09:10–09:35`）时按当前操作系统本地时区格式化，避免跨时区存储冗余字符串。设置页提供「打开数据目录」按钮方便用户查看或手动备份数据库，正式版不包含「一键重置演示数据」按钮。
