# 原型验收记录

日期：2026-12-28。基准：只读 `prototype-v3/`、PRD、设计规范与测试计划。

当前结论：已补齐本次核查发现的主要实现缺口，自动回归通过；完整发布签收仍需多屏、睡眠与长期性能验证。

## 本次补齐

| 项目 | 实现与证据 |
| --- | --- |
| 胶囊与休息形变 | 940ms 展开、580ms 收缩、隐藏态前缀与收尾、共享时钟/圆点、圆环渐绘；一次扩展原生画布，结束恢复精确窗口尺寸；掉帧按实际经过时间推进；支持 reduced motion |
| 辅助提示 | 胶囊按钮使用 `data-tip`，340ms 延迟、避边；Win32 复用无焦点、点击穿透分层窗口；胶囊 Toast 使用辅助窗 |
| 闪念条 | 根据完整屏幕空间选择向上或向下展开，临时扩窗 48 DIP，关闭恢复；保存不会暂停计时 |
| 托盘 | 增加跳过休息与置顶；开始/暂停、跳过和置顶直接在 Rust 执行，隐藏时不依赖 WebView 按钮事件 |
| 字体与布局 | 离线 Noto Serif SC 400/600 子集及 OFL；子页最大高度 468px；首页与原型宽高一致，包括刻度尺下边距 |
| 状态同步 | 形变期间保持最新快照，结束统一渲染；隐藏状态同步；隐藏主页完成后恢复到隐藏胶囊；显示器/DPI 变化取消临时画布 |
| 工程门禁 | 修复 Rustfmt、Clippy 问题；增加 Playwright 回归、几何边界与掉帧进度测试；补充 favicon |

## 实际验证

| 检查 | 结果 |
| --- | --- |
| `pnpm test` | 3 个文件、14 项测试通过 |
| `pnpm test:e2e` | 8 项通过：双主题尺寸、形变中间帧与返回、延迟提示、底边闪念、隐藏恢复、reduced motion/字体、任务步骤与记录；所有受测页面无 JS 异常或 HTTP 4xx/5xx |
| `pnpm build` | TypeScript 与 Vite 生产构建通过 |
| Rust 核心测试 | 12 项通过，包含隐藏主页完成后自然休息结束的恢复规则，以及四方向任务栏、100%/125%/150%/200% DPI、负坐标屏幕的胶囊拖动与恢复 |
| `cargo clippy --workspace --offline -- -D warnings` | 通过 |
| 原生桌面运行 | 独立数据目录启动 Release；暂停、继续、闪念保存通过；150% DPI 下右下角向上展开后恢复 52 DIP；形变中间帧与最终 376×344/320×52 DIP、局部坐标 (0,0) 均通过，无 JS 异常；辅助窗属性包含 NOACTIVATE、TRANSPARENT、LAYERED、TOOLWINDOW，截图已查看 |
| Release / NSIS | `pnpm exec tauri build --bundles nsis --ci` 通过；生成 `src-tauri/target/release/floattodo.exe` 和 `src-tauri/target/release/bundle/nsis/FloatTodo_1.0.0_x64-setup.exe`（2.48 MiB） |

当前安装包 SHA-256：`6EB994B365348EFA52EE31513D21D7D80588C0C3D4033A45B9B9C01D14C3F66C`。

浏览器业务测试使用 Mock IPC，并临时推进浏览器时钟触发完成。原生形变检查通过独立测试数据与真实 IPC 进入提前休息，不能替代 60 分钟计时精度或多显示器验收。

原生检查产物保存在 `.build/audit/`，Playwright HTML 报告保存在 `playwright-report/`。这些目录已被 Git 忽略。

## 任务栏覆盖修复（2026-12-28）

按用户确认的新要求，胶囊允许覆盖任务栏并拖到屏幕最底部。原先全部使用 `rcWork` 的约定已同步改为：胶囊拖动、恢复、闪念扩窗与形变画布使用完整显示器 `rcMonitor`，主界面和休息终态继续使用 `rcWork`。置顶拖动重新设置 `HWND_TOPMOST`，取消置顶时保留普通窗口层级。

同一条真实 Win32 / Tauri IPC 回归在旧版失败、新版通过：旧版窗口底边停在 `1528px` 工作区底边，新版可到达 `1600px` 屏幕底边。在本机 `2560×1600`、150% DPI 下，胶囊物理矩形为 `(1040, 1522, 480, 78)`；截图及 `WindowFromPoint` 根窗口检查确认胶囊显示在任务栏之上。

`pnpm test:native:taskbar` 验证了真实拖动、隐藏唤回、屏幕底部向上扩展 48 DIP 的闪念条、休息往返、重启恢复和置顶偏好。闪念关闭及休息返回后均精确恢复原胶囊矩形；休息终态为 `(998, 1012, 564, 516)`，底边保持在 `1528px` 工作区内。唤回前后外部前台窗口一致；受测页面无 JS 异常。原生报告与截图分别为 `.build/audit/taskbar-overlay.json`、`.build/audit/native-taskbar.png`，旧版失败报告保留为 `.build/audit/taskbar-overlay-before.json`。

本轮重新通过 `pnpm test`（14 项）、`pnpm test:e2e`（8 项）、`pnpm build`、Rust 工作区测试（12 项）、Rustfmt、Clippy 和 Release / NSIS 构建。新安装包为 `src-tauri/target/release/bundle/nsis/FloatTodo_1.0.0_x64-setup.exe`，大小 `2,601,059` 字节。其他任务栏方向的几何测试通过，实机视觉与多屏验收仍属于下列待签收项。

## 尚需签收

- 混合 DPI 多显示器、负坐标副屏、任务栏四边和外接屏拔插的实机视觉/点击验证。
- 真实睡眠/唤醒、热键冲突降级、隐藏 30 分钟后的提示音和 24 小时稳定性。
- 冷启动 600ms、空闲/隐藏 CPU、60 分钟漂移、60/120fps 等性能指标；当前没有测量证据。
- 纯净 Windows 安装、卸载、升级与发布签名；核心覆盖率 85% 未测量。

以上为尚未完成的验收，不能用单元测试或本机截图推定通过。
