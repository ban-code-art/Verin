# Windows 透明窗口首次重绘闪屏复盘

2026-12-29 · Verin 1.0.0 · AMD Radeon 780M，D3D11 31.0.22060.6004，2560 × 1600，120 Hz，150% 缩放，工作区 2560 × 1528。

## 结论与证据边界

在本机，两个场景都能触发同一个故障。透明 WebView2 的 DirectComposition 呈现路径在静止后的首次局部重绘时会短暂露出下层桌面。普通窗口只影响自身区域，引导窗口覆盖整个工作区，于是连遮罩也一起消失。修改本进程 WebView2 启动参数，切换为 GPU 加速的 D3D11 Blit 呈现后，两处均通过原生桌面复测。现有证据能定位到呈现路径，无法再区分 Edge 运行时、显卡驱动和 Windows 合成器内部的具体责任。

录屏 PixPin_2026-12-29_19-29-23.mp4 共 515 帧，24 fps。使用本地 FFmpeg 和 OpenCV 逐帧检查。第 62 帧（从 0 计，2.583 秒）是托盘唤出，没有录到创建进程的过程。主界面首段未捕获和引导同等明显的整层丢失，故另测新进程。第 259 帧进入引导。第 365、366、367 帧（15.208、15.250、15.292 秒），远离按钮的 160 × 160 背景块 Y 均值为 164.36 → 230.96 → 164.35。中间一帧遮罩、卡片、主窗口同时消失。不能用一帧的时间间隔反推真实闪屏持续时间。

## 历史修复为何没有覆盖

当前 Git 分支没有提交记录。下表依据 docs/WINDOW_REPAIR.md、暂存内容、工作树和原有测试还原，不能确认每次历史修改的独立效果。原文的历史验收结果只代表当时的测试范围。

|历史改动|对原问题的作用及局限|
|---|---|
|src/main.ts、commands/mod.rs 固定子页外框，拖动阈值 4px、捕获指针、原生操作切到 UI 线程|针对路由高度与拖动竞争。本轮闪屏的采样窗口中没有原生位移，也不需要按下鼠标。|
|motion/morph.ts、commands/mod.rs、window/win32.rs 去掉画布每边 28 逻辑像素扩张，按视口和绘制信号交接，时钟与轮廓共用进度|历史记录的 150% 下 42 物理像素反跳在两组 129 帧复测中未再出现。这里的静止首次重绘没有触发表面切换。|
|任务名保留、收缩与展开用同一位置曲线，暂停态去除独立投影|针对任务消失、阴影突变和局部空白，不负责静止时 WebView2 如何向桌面呈现。|
|引导桥改 32 位 DIB 与预乘透明，DwmFlush 交接，裁剪不主动重绘，兜底 600ms，屏蔽任务栏抢占；controller.ts 与 tour.css 原位挂载、延后观察与 180ms 淡入|之前检查集中在进入和退出。本次故障在进入结束约 4 秒后，桥已撤下，遮罩过渡已完成。未发现这些历史修复引入本次故障的证据。|

## 因果链

1. src-tauri/src/main.rs 的 main 在创建 WebView2 前设置进程级浏览器参数。旧版本沿用默认的 DirectComposition 路径。src-tauri/tauri.conf.json 的透明无边框主窗口，既承载普通窗口，也承载引导。
2. src-tauri/src/commands/mod.rs 的 enter_tour_stage 将同一个 HWND 放大到工作区。src/tour/controller.ts 的 start 放好主界面、遮罩与说明卡。第一步处于 IDLE，sandbox.ts 的计时器不会发活动计时更新。
3. 鼠标进入首页开始或引导下一步按钮，src/styles/base.css 的 .btn.primary:hover 触发背景色与 transform 过渡。以 real1 为例，首页进入按钮后 18ms 采到下层背景，约 18ms 后恢复；引导在进入按钮后 12ms 采到下层背景，约 28ms 后恢复。以上均为采样间隔。
4. 同步看 GetWindowRect、IsWindowVisible、DOM 变更、ResizeObserver、resize、过渡事件。首页矩形始终 (998,443,564,645)，引导始终 (0,0,2560,1528)，可见性均为真。闪屏点无对应 DOM 重建或尺寸反馈。相同画面靠一次绘制就可触发，无需输入或反复校正。
5. 独立运行的 Chromium trace 在长间隔后的第一组帧出现 SkiaOutputDeviceDComp::BeginOverlayAccess、DXGISwapChainImageBacking::Present、DCompPresenter::Present 和 DCLayerTree 提交。切换参数后看到 SkiaOutputDeviceDawnD3D11BltMode::Present1。SystemInfo.getInfo 确认 directComposition 由 true 变 false，gpu_compositing 仍为 enabled。
6. 两组对照均使用同一份修前 Release 测试程序、同样的原有三个 WebView 参数和单独测试目录，按默认、关闭、默认、关闭顺序执行。两轮默认都捕获到异常，两轮关闭均未捕获。另一次保持鼠标不动，仅把首页时钟或引导标题文字颜色改一次，也在默认路径捕获到整层背景露出，切换后没有。排除特定 hover 样式、点击、拖动、动画参数为必要条件。

## 改动和验收

生产代码只动 src-tauri/src/main.rs。创建 WebView 前追加一次 --disable-direct-composition，兼容外部已有参数，未设置全局环境变量，未禁用 GPU。未新增常驻计时器、刷新循环、强制重绘、动画补帧或额外 HWND。

新增 scripts/test-native-repaint.mjs 和 scripts/sample-verin-frame.py。Windows 下使用 py 启动 Python 3 标准库，Playwright 通过临时本地调试端口操作隔离 WebView。运行前正常退出同一应用标识的实例，桌面应保持解锁且不要遮挡待测窗口。

~~~powershell
pnpm build
.\scripts\run-cargo.ps1 build --release --locked
.\scripts\copy-webview2-dll.ps1 -Profile release
node scripts/test-native-repaint.mjs
~~~

脚本用临时用户数据和独立 WebView 目录，记录物理窗口坐标与远离按钮的稳定区域。每次悬停后检查 450ms，统计绿色通道差超过 5 的像素占比，超过或等于 25% 判失败。该测试对与应用背景极接近的桌面可能不够敏感。采样有间隙，0 表示没有捕获到超过阈值的像素变化。

|实测场景|结果|
|---|---|
|修前实机测试|首页 54 次采样中最大变化 47.76%，引导 53 次中最大 47.56%，两个场景矩形数均为 1，断言失败|
|修后独立标识 Release 与安装目录正式 exe 分别复测|两轮均为首页 54 次、引导 54 次，最大变化均为 0，矩形数均为 1|
|引导停留 119.33 秒，含一次 65 秒静置，12 次悬停|14,279 次桌面采样，遮罩参考区均值稳定，未发现丢层。最大采样间隙 57ms|
|隐藏后唤出、设置、引导、收展后再停留|分别采样 54、54、55、52 次，固定条带均为 0。10 轮展开收起后 DOM 外框一致|
|Windows 任务栏脚本|拖动到底边、显隐、闪念、休息往返、重启、置顶切换均通过|
|其余回归|Rust 40、Vitest 35、Chromium 38 全部通过。Clippy、前端构建、Release 构建通过。第一次并跑 Vite 时项目内测试 WebView 配置目录被锁，Vite 退出。已把新脚本的配置目录移到系统临时目录，重跑整套通过|

原始本机记录在 .build/jitter-proof 下。real1 到 real4 为交替对照，paint 与 paintdc 为仅重绘对照，trace1 和 trace2 为 Chromium 事件，stable 为静置记录，red.log、green.log、installed.log 和 more.log 为原生回归结果。目录不入 Git。

## 残余风险

- 测试机上的默认居中位置另有一次性差异。首次原生高度 684 调整为 645 发生在首次捕获应用像素之前。空白测试配置下隐藏再显示，Y 从 443 到 463，来自默认高度 456 和实测 430 的居中差，未发生反复跳变。这和 15.25 秒的整层消失可以分开复现。本次未改定位逻辑。
- 呈现路径切换可能影响首次可见时间、功耗和大面积动画成本。没有在其他显卡、刷新率、多屏混合 DPI 上验证，也不把两分钟测试当作多日稳定性保证。后续升级 WebView2 时应重新核验实际呈现路径和桌面像素。
- 已将正式 Release 同步到 D:\test\Verin，校验 SHA256，正常启动后检查 WebView2 子进程实际包含新参数，恢复原隐藏空闲状态。升级前程序与数据库备份在 %LOCALAPPDATA%\FloatTodo\upgrade-backups\20261229-repaint。
