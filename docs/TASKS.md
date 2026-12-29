# FloatTodo · 正式开发任务拆解与路线图（TASKS）

> 文档版本：v1.0
> 原则：按底层依赖严格排序，先打通「工程骨架 → 桌面窗口 → 权威计时器 → SQLite 持久化」，再无损迁移 `prototype-v3` UI 与动效，最后完成系统级压测与打包发布。

---

## 依赖关系总览

```mermaid
flowchart LR
  P1["阶段一\n工程初始化与基础设施"] --> P2["阶段二\n桌面窗口管理与系统集成"]
  P1 --> P3["阶段三\nSQLite 持久化与断点恢复"]
  P3 --> P4["阶段四\n核心业务逻辑与高精度计时器"]
  P2 --> P4
  P2 --> P5["阶段五\n原型 UI 迁移与交互还原"]
  P4 --> P5
  P3 --> P5
  P5 --> P6["阶段六\n完整测试、性能优化与发布"]
```

> **顺序调整说明**：将「SQLite 持久化与断点恢复」前置为**阶段三**（与阶段二可并行），「核心业务逻辑与高精度计时器」作为**阶段四**——因为番茄状态机与单调时钟引擎强依赖 `focus_sessions` 与 `runtime_state` 事务落盘，先就绪数据库 Repository 可避免二次返工。

---

## 第一阶段：工程初始化与基础设施（Phase 1）

| 任务 ID | 任务名称 | 实现内容 | 前置条件 | 验收标准 |
| :--- | :--- | :--- | :--- | :--- |
| **T1.0** | **本机 MSVC 构建环境门禁** | 安装 Visual Studio 2022 Build Tools（勾选「使用 C++ 的桌面开发」含 MSVC v143），验证 `rustc` 链接最小二进制成功 | 技术方案评审通过 | `rustc main.rs` 编译链接退出码 `0` 且输出 `ok` |
| **T1.1** | 仓库整理与 Git 初始化 | 初始化 Git 与 `.gitignore`；将旧版 C++ 源码归档至 `archive/legacy-cpp/` 并清理根目录旧 `.exe` 与 `.build/`；保持 `prototype-v3/` 与 `docs/` 完整不动 | T1.0 | 工作区目录整洁，Git 不含冗余二进制 |
| **T1.2** | Tauri v2 + Vite + TS 脚手架搭建 | 初始化 `package.json`、`tsconfig.json`、`vite.config.ts`、`src-tauri/`；配置 Windows `PerMonitorV2` manifest、`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` 入口注入、NSIS `downloadBootstrapper` 与 `rusqlite` 依赖 | T1.1 | `pnpm tauri dev` 可启动空白透明无边框窗口；`cargo clippy` 与 `pnpm typecheck` 零报错 |
| **T1.3** | 本地离线字体与静态资源打包 | 将 `Plus Jakarta Sans`、`JetBrains Mono`、`Noto Serif SC` 所需字重 WOFF2 本地化至 `src/assets/fonts/`，配齐应用图标与托盘图标 | T1.2 | 断网状态下字体渲染与 `prototype-v3` 一致，零外网请求 |
| **T1.4** | 日志、错误处理与 Panic 自愈底座 | 搭建 `tracing` 按日轮转日志（`%LOCALAPPDATA%\FloatTodo\logs`）、统一 `AppError`、Rust Panic Hook 与前端错误上报通道；支持 `--data-dir` 启动隔离 | T1.2 | 人工触发测试错误与前端未捕获异常均能准确写入本地日志文件 |

---

## 第二阶段：桌面窗口管理与系统集成（Phase 2）

| 任务 ID | 任务名称 | 实现内容 | 前置条件 | 验收标准 |
| :--- | :--- | :--- | :--- | :--- |
| **T2.1** | Win32 多屏工作区与边界空间引擎 | 用 Rust + `windows` crate 实现 `EnumDisplayMonitors`、`GetMonitorInfoW(rcMonitor/rcWork)`、`GetDpiForWindow`、按表面选择边界、四壁零越界 `clamp_rect`、连续归一化视觉锚点与三层隐藏唤回解析 | T1.2 | 移植 1,000 次随机视口/任务栏/多屏/DPI 单元测试至 `cargo test`，违规数 = 0；胶囊可覆盖任务栏 |
| **T2.2** | **透明精确窗体、Halo 穿透阴影、拖动与超窗浮层 PoC** | 实现「静止态主 HWND = 精确 `VisualRect` + 独立 `WS_EX_LAYERED \| WS_EX_TRANSPARENT` Halo 阴影窗」；实现 Rust `GetCursorPos` 物理坐标无模态拖动与零死区吸边；实现形变期 `prepare_morph_canvas` / `commit_morph_canvas`、原生右键 `popup_menu()`、闪念扩窗与无焦点辅助提示窗 | T2.1 | 实机 PoC 验收通过：阴影完整不裁切、胶囊外缘 100% 点击穿透、0 轮询 CPU、拖动跟手无震荡、右键菜单与微提示不被 `52px` 裁切 |
| **T2.3** | 系统消息动态响应 | 通过 `SetWindowSubclass` 监听 `WM_DISPLAYCHANGE`、`WM_SETTINGCHANGE(SPI_SETWORKAREA)`、`WM_DPICHANGED` 与 `WM_POWERBROADCAST` | T2.1 | 修改任务栏方向、改分辨率、跨混合 DPI 副屏拖动、拔掉副屏时窗口均自动修正不丢失 |
| **T2.4** | 置顶、隐藏与不抢焦点唤回 | 实现真实 `HWND_TOPMOST / HWND_NOTOPMOST` 切换、`SW_HIDE` 与 `SW_SHOWNOACTIVATE` 唤回 | T2.2 | 记事本打字时按热键唤回或到点弹休息，原编辑器焦点不被抢走 |
| **T2.5** | 托盘、全局热键、单实例与开机自启 | 接入系统托盘（单击显隐、实时提示文本、右键菜单）、`Alt+H`（含冲突降级 `Ctrl+Alt+H`）全局热键、单实例唤醒与可选开机自启 | T2.4 | 双击第二个 exe 唤起首实例；托盘与热键在窗口隐藏时 100% 可用 |

---

## 第三阶段：SQLite 持久化、迁移与断点恢复（Phase 3）

| 任务 ID | 任务名称 | 实现内容 | 前置条件 | 验收标准 |
| :--- | :--- | :--- | :--- | :--- |
| **T3.1** | SQLite WAL 初始化与 Schema v1 迁移 | 实现 `db.rs` 与 `migrations.rs`，按 `DATABASE.md` 建齐 7 张表与索引，配置 WAL / 外键 / `busy_timeout` 与 `PRAGMA user_version` 事务迁移 | T1.4 | 启动自动建库并验证全部外键、CHECK 约束与幂等迁移 |
| **T3.2** | 任务、闪念、记录、设置与位置 Repository | 实现全部 CRUD 事务接口与输入校验（如任务名 `1–100` 字、`focusMin ∈ [25, 90]`） | T3.1 | 覆盖所有 CRUD 与边界约束的 `cargo test` 全绿 |
| **T3.3** | 每日热备份与损坏自愈机制 | 实现启动 `PRAGMA quick_check`、每日一次 `VACUUM INTO` 热备份（保留 7 份）与损库自动回退恢复 | T3.1 | 单元测试中人为破坏主库文件，重启可自动改名留证并从最新备份恢复 |
| **T3.4** | 运行时断点快照与恢复算法 | 实现 `runtime_state` 5 秒节流落盘、退出/挂起强落盘，以及覆盖 7 种状态与离线时长的 `recovery.rs` | T3.1 | 单元测试验证断电续接、离线完成补记、超 4 小时清理、长/短休恢复全部准确 |

---

## 第四阶段：核心业务逻辑与高精度计时器（Phase 4）

| 任务 ID | 任务名称 | 实现内容 | 前置条件 | 验收标准 |
| :--- | :--- | :--- | :--- | :--- |
| **T4.1** | 单调 + 挂钟双锚点计时引擎 | 实现抽象 `ClockSource`（生产用 `Instant + SystemTime`，测试可注入虚拟时间）、整秒对齐异步调度、休眠事件校准与隐藏态零前端 tick 推送 | T2.3, T3.4 | 模拟系统休眠 15 分钟、系统改时 ±1 小时均无漂移异常；待机 CPU < 0.1% |
| **T4.2** | 番茄状态机与全部业务规则 | 完整实现 7 状态流转、幂等 `phaseToken/completedToken` 防重、温和/严格模式、学习中 `±5m` 调时（不改默认 `focusMin`）、Rust 权威 5 分钟阈值判定、`OVERLEARNING` 中途结束记 `early_done`、单次休息 60m 上限、长/短休周期计数与删任务回退自由专注 | T3.2, T4.1 | 状态机单测 100% 覆盖 `PRD.md` 第 3.2 节全部规则（含短休不归零、长休归零） |
| **T4.3** | 强类型 IPC Command 与 Event 桥接 | 实现 `ARCHITECTURE.md` 第 7 节全部 Commands（含 `request_finish_focus` / `confirm_finish_focus` / `open_data_dir` 与 `effectiveHotkey` 返回）与 Events，并将前后端 DTO 对齐至 `src/types/` | T2.5, T4.2 | 所有命令往返序列化校验通过，无未处理错误 |

---

## 第五阶段：原型 UI 正式迁移与交互还原（Phase 5）

| 任务 ID | 任务名称 | 实现内容 | 前置条件 | 验收标准 |
| :--- | :--- | :--- | :--- | :--- |
| **T5.1** | 样式系统与前端状态镜像搭建 | 拆分 `prototype-v3/styles.css` 为模块化 CSS；移除模拟桌面、模拟任务栏与默认调试台；搭建前端镜像 Store 与 `src/ipc/client.ts` | T1.3, T4.3 | 晨纸/夜墨全 Token 视觉与 `prototype-v3` 像素级一致 |
| **T5.2** | 胶囊视图与悬停微交互引擎迁移 | 迁移 `.cap-bar` 与零回流 `HoverEngine`（v1 锁定 `dock` 墨匣抽屉）、辅助无焦点微提示框、双击展开、原生右键菜单与局部无闪烁闪念条 `.cap-slip` | T2.2, T5.1 | 60/120fps 悬停丝滑零回流，展开闪念条呼吸灯不重播，右键与提示框不被裁切 |
| **T5.3** | 主界面与机械游标刻度尺迁移 | 迁移 `home` 首页、机械刻度尺 `VernierDial`（速度阻尼、微卡槽、橡胶限位、滚轮/键盘/点击两端快跳）、专注态 `±5m` 调时、子步骤勾选与任务切换抽屉 | T5.1 | 刻度尺手感与物理参数 100% 还原原型，调时实时同步至 Rust 引擎 |
| **T5.4** | 休息视界与胶囊 ↔ 休息弹簧形变迁移 | 迁移 `rest`（`212×212` 圆环零碰撞）与 60/120fps 弹簧形变引擎，对接 Rust `prepare_morph_canvas` / `commit_morph_canvas` 单次扩窗协议；胶囊 ↔ 主界面采用零缩放 `140ms` 切换 | T2.2, T5.2 | 9 点贴边与隐藏唤回展开休息全程 0 闪烁、0 穿墙、0 拉伸抖动 |
| **T5.5** | 二级子页迁移（任务 / 记录统计 / 设置） | 迁移 `tasks`、`task-edit`、`stats`（含动态 7 日星期柱状图）、`manual-log`、`session-detail`、`settings`（含开机自启、自动休息/自动下一轮、音色试听、滚动位置保持） | T5.1 | 全部增删改查实时持久化至 SQLite，重启后数据与位置完整保留 |
| **T5.6** | 声学合成与后台必响验证 | 迁移 `Acoustic`（铜磬/竹叩/晴磬 + 轻触 + 刻度擒纵音），配置 WebView2 自动播放放行，并验证窗口长期隐藏后到点必响（必要时启用 Rust PCM 兜底） | T5.4 | 隐藏窗口 30 分钟后自然结束专注，提示音稳定清晰播报且音量曲线平滑 |

---

## 第六阶段：完整测试、性能优化与发布准备（Phase 6）

| 任务 ID | 任务名称 | 实现内容 | 前置条件 | 验收标准 |
| :--- | :--- | :--- | :--- | :--- |
| **T6.1** | 全量自动化测试落地 | 执行 `TEST_PLAN.md` 全部 Rust 单测、DB 恢复测试、前端逻辑测试与 E2E 回归脚本 | T5.6 | 自动化用例 100% 通过 |
| **T6.2** | 性能与资源占用调优 | 实测冷启动耗时、静止待机 CPU/RAM、隐藏专注 CPU、60/120fps 动画火焰图与 24 小时稳定性浸泡测试 | T6.1 | 全部指标达到 `PRD.md` 第 4 节 NFR 标准 |
| **T6.3** | Windows 多环境真机兼容性验收 | 在 Win10/Win11、多显示器混合 DPI（100%+150%）、四方向任务栏与睡眠唤醒下逐项手工签收 | T6.2 | P0/P1 缺陷清零 |
| **T6.4** | 打包分发与发布交付 | 配置版本号、应用签名/元数据、NSIS 安装包与便携版构建；撰写正式用户 `README.md` 与升级说明 | T6.3 | 双击安装/便携版开箱即用，无需管理员权限 |
