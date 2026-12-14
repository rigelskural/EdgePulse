# 屏幕边缘音乐频谱视觉特效应用 — 技术与竞品调研报告

> 文档版本：v1.0  
> 编写日期：2026-12-11  
> 目标平台：Windows 10 / Windows 11（含 24H2+）  
> 调研目的：围绕“实时捕获电脑播放声音、沿屏幕边缘/自定义位置渲染彩色音乐频谱特效、支持置顶与桌面壁纸双层切换”的需求，评估同类方案、底层关键技术及 Tauri v2 工程可行性。

---

## 1. 竞品与开源项目调研

通过对 Windows 桌面音频可视化与屏幕边缘灯效生态的调研，现有主流参考方案可分为三类：

| 项目/产品 | 技术栈 | 音频源方式 | 显示形态 | 亮点特性 | 不足 / 可改进空间 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **SpectrumCpp** (`diqezit/SpectrumCpp`) | C++ / Direct3D 11 / ImGui | WASAPI Loopback | 透明无边框置顶穿透层 | 低延迟、多种基础频谱模式（柱状、波形、LED、瀑布流等） | 偏技术工具风，缺乏现代美观的 UI、不支持壁纸层与精细边缘环绕编排 |
| **BeSpec** | Rust / egui / cpal / realfft | WASAPI Loopback (`cpal`) | 桌面窗口 / 贴边锚定 | 支持四边任意方向锚定（底/顶/左/右），Rust 音频处理轻量高效 | 缺少霓虹氛围边灯与粒子光效、不支持多模式自由拖拽与壁纸层切换 |
| **Sound-Wave-Visualizer** | C++ / SFML / KissFFT / GLSL | WASAPI Loopback | 透明悬浮窗口 | 对数频率映射、无声自动淡出、极光渐变美学 | 形态偏中心圆形/局部悬浮，非全屏幕边缘环绕 |
| **Wallpaper Engine / Lively Wallpaper** | C++ / C# / WebView2 / DirectX | 系统音频响应 | 桌面壁纸层（`WorkerW`） | 桌面图标下方无缝融合、支持 Web/Shader 视觉效果 | 无法全局置顶覆盖在普通窗口之上；生态较重，不够专注“边缘频谱” |
| **Rainmeter + Monstercat / Fountain of Colors** | C++ 插件 + INI 脚本 | WASAPI 插件 | 桌面小组件 | 位置可拖拽、高度可定制 | 配置繁琐（手改 INI）、无 GPU Shader 级霓虹光晕、多屏与高刷体验弱 |
| **桌面 Ambilight / 边缘光效工具** | C# / WinUI / Direct2D | 屏幕采样或音频响应 | 四边透明覆盖层 | 边缘柔光氛围感强、系统托盘常驻、支持全屏防打扰 | 多数仅做屏幕取色，音乐频谱样式单一 |

### 竞品总结与差异化定位
现有工具大多**只覆盖单一维度**（要么只是壁纸层、要么只是硬核频谱窗口、要么只是单一贴边），缺少一款**颜值现代、开箱即用、兼具“屏幕四边环绕 + 自由拖拽定位 + 多特效自由切换 + 置顶/壁纸双层级 + 低资源占用”**的 Windows 原生体验桌面应用。

---

## 2. 核心技术调研

### 2.1 Windows 系统音频实时捕获（WASAPI Loopback）

在 Windows 上捕获电脑正在播放的所有声音（音乐播放器、浏览器、游戏、视频等），无需安装任何虚拟声卡，最优方案是 **Windows Core Audio API — WASAPI Loopback 模式**：

- **原理**：以捕获模式打开当前默认渲染设备（Render Endpoint）并启用 `AUDCLNT_STREAMFLAGS_LOOPBACK` 标志，直接读取系统混音器输出的 PCM 音频流。
- **关键工程细节**：
  1. **设备热切换监听**：用户插拔耳机、切换蓝牙音箱/显示器音频时，需监听 `IMMNotificationClient::OnDefaultDeviceChanged`，自动无缝重连音频流，避免频谱卡死。
  2. **静默状态处理**：WASAPI Loopback 在系统完全无声时不会推送回调数据包，需要独立定时驱动渲染帧率并平滑衰减至 0（或切换至微弱呼吸待机灯效）。
  3. **采样格式兼容**：自动兼容 44.1kHz / 48kHz / 96kHz、16-bit int / 32-bit float、立体声/多声道，统一混成单声道（或保留左右声道用于镜像/分边特效）。
  4. **Rust 生态选型**：
     - 方案 A：`windows` crate 直接封装 WASAPI（最可控，支持设备热切换与精确事件驱动）；
     - 方案 B：`cpal` / `wasapi` crate（封装简洁，开发快，必要时结合 `windows` crate 监听默认设备变更）。

### 2.2 音频信号处理（DSP / FFT）管线

为了使彩色音乐频谱看起来“跟拍、饱满、不抽搐”，原始 PCM 不能直接画图，必须在 Rust 后端完成以下 DSP 处理：

```mermaid
flowchart LR
    A[WASAPI Loopback PCM] --> B[环形缓冲区 RingBuffer<br/>2048/4096 采样点]
    B --> C[加窗函数<br/>Hann Window]
    C --> D[实数 FFT<br/>realfft / rustfft]
    D --> E[对数频率分桶<br/>20Hz~18kHz -> N 频段]
    E --> F[A计权/高低频均衡<br/>+ dB 对数幅值映射]
    F --> G[动态增益 AGC<br/>+ 灵敏度缩放]
    G --> H[时间平滑滤波<br/>快起慢落 Attack/Decay]
    H --> I[频谱数据帧<br/>+ 峰值/低音能量节拍]
```

- **为什么必须用对数分桶（Logarithmic Frequency Binning）**：人耳对音高的感知是对数的，线性 FFT 中 90% 的频点集中在高频区，直接绘制会导致左侧拥挤、右侧死寂；对数映射（20Hz–16/18kHz 映射到 32–128 个频段）才能让低音鼓点、人声中频、镲片高频分布均衡。
- **为什么需要动态增益（AGC）与平滑**：不同歌曲/视频音量差异很大；快起慢落（Attack 快、Decay 慢）可兼顾鼓点爆发力与视觉顺滑度。
- **低音节拍检测（Bass / Beat Energy）**：额外计算低频段（20Hz–150Hz）瞬时能量，专门驱动霓虹氛围边灯的呼吸脉冲与粒子爆发特效。

### 2.3 透明鼠标穿透与双窗口层级（置顶悬浮 + 桌面壁纸层）

#### A. 全局置顶穿透模式（Always-on-Top Overlay）
基于 Win32 扩展窗口样式实现：
- `WS_EX_LAYERED`：支持 Per-Pixel Alpha 透明混合；
- `WS_EX_TRANSPARENT`：鼠标点击/滚动/拖拽 100% 穿透到底层应用；
- `WS_EX_TOPMOST`：保持在常规窗口之上；
- `WS_EX_TOOLWINDOW`：不在任务栏及 `Alt+Tab` 切换列表中出现。
- **编辑布局模式的切换**：正常运行时保持 `WS_EX_TRANSPARENT` 全穿透（零误触）；当用户开启“调整位置/自由拖拽模式”时，临时移除 `WS_EX_TRANSPARENT` 并显示可视化拖拽边界与锚点，编辑完成后恢复穿透。这样避免了高频轮询切换样式导致的 Windows DWM 黑屏竞态问题。

#### B. 桌面壁纸层模式（Desktop Wallpaper Layer — 含 Windows 11 24H2 适配）
调研发现 **Windows 11 24H2 对桌面合成架构进行了重大重构**，传统仅挂载到顶层 `WorkerW` 的老方法在 24H2 上会失效或被壁纸切换覆盖：

- **Windows 10 / Windows 11 23H2 及之前**：向 `Progman` 发送 `0x052C` 消息生成独立的顶层 `WorkerW`，将渲染窗口 `SetParent` 到位于 `SHELLDLL_DefView` 后方的 `WorkerW`。
- **Windows 11 24H2 及之后**：`Progman` 采用 `WS_EX_NOREDIRECTIONBITMAP`，`SHELLDLL_DefView`（桌面图标层）与 `WorkerW`（静态壁纸层）均为 `Progman` 的子窗口。正确做法是：
  1. 向 `Progman` 发送 `0x052C` 唤醒桌面层级；
  2. 查找 `Progman` 及其子窗口 `SHELLDLL_DefView` 和 `WorkerW`；
  3. 将应用渲染窗口设为 `Progman` 的 `WS_EX_LAYERED` 子窗口，并通过 `SetWindowPos` 精确插入到 **`SHELLDLL_DefView`（桌面图标）下方、`WorkerW`（系统壁纸）上方**。
- **模式切换恢复机制**：从“壁纸层”切回“置顶悬浮层”时，需调用 `SetParent(hwnd, NULL)` 解除父子关系、恢复顶层窗口样式并刷新位置，确保用户随时一键无感切换。

### 2.4 技术栈选型评估与 Tauri v2 架构可行性

经检测，当前开发环境已安装 `Rust (rustc/cargo)`、`Node.js (node/npm)`、`Python` 与 `.NET`。对比各主流技术栈：

| 维度 | **Tauri v2（Rust + WebGL/Canvas）** | 纯 Rust（wgpu + egui） | C# / .NET（WPF / WinUI） | Electron |
| :--- | :---: | :---: | :---: | :---: |
| **安装包体积** | 极小（~5–10 MB，复用系统 WebView2） | 极小（~5 MB） | 中（~20–60 MB） | 很大（~100 MB+） |
| **内存占用** | 低–中（约 50–100 MB） | 极低（约 15–30 MB） | 中（约 60–120 MB） | 高（180–300 MB+） |
| **UI 颜值与迭代效率** | **极高**（现代前端生态，毛玻璃/渐变/可视化编辑器极快） | 中（egui 偏工程工具风） | 高（原生 Fluent UI） | 极高 |
| **多特效 Shader 渲染** | **强**（Canvas 2D + WebGL2/GLSL 硬件加速） | 极强（原生 wgpu） | 强（Direct2D / SkiaSharp） | 强 |
| **WASAPI & Win32 底层控制** | **极强**（Rust 原生直调 Win32 API，无额外胶水成本） | 极强 | 强（P/Invoke / NAudio） | 弱（需原生 C++ N-API 插件） |

**结论**：用户已确认采用 **Tauri v2（Rust 后端 + TypeScript/React + Canvas 2D / WebGL2 前端）**，兼顾了“Rust 底层音频与 Win32 窗口控制能力”和“高颜值现代交互设置面板 + 丰富的 Shader 视觉表现力”。

### 2.5 Tauri v2 高频实时渲染的性能优化策略

在 Tauri v2 中做 60fps+ 的音频频谱，最容易踩的坑是 **IPC 序列化瓶颈** 与 **全屏透明 WebView 过度重绘**：

1. **计算前置在 Rust**：WASAPI 捕获、FFT、对数分桶、平滑滤波全部在 Rust 后台线程完成，最终每帧仅产出紧凑的频段数组（如 64–128 个 `u8` 或 `f32` 值 + 低音能量 + 静音标记），总数据量不足 512 字节/帧。
2. **高效数据通道**：
   - 使用 **Tauri v2 `Channel`（二进制 `Vec<u8>` / 紧凑数组）** 按目标帧率（30 / 60 / 120 FPS 可配置）限频推送，避免使用高开销的 `invoke` 轮询或未节流的原始音频回调广播。
3. **无声降频休眠**：当检测到系统静音超过设定时长（如 3 秒）且未开启常亮呼吸灯时，暂停前端 `requestAnimationFrame` 渲染循环，GPU 占用降至接近 0%。
4. **GPU 硬件加速渲染**：边缘发光（Bloom/Glow）、流光渐变、粒子系统优先采用 **WebGL2 / Fragment Shader**（或离屏 Canvas 缓存渐变纹理），避免每帧在 CPU 侧频繁触发高开销的 `ctx.shadowBlur` 导致掉帧。
5. **多窗口职责分离**：
   - **渲染覆盖窗口（Overlay Window）**：每个启用特效的显示器一个透明渲染窗口（无 UI 框架冗余节点，纯 Canvas/WebGL）；
   - **设置控制面板（Settings Window）**：按需打开，关闭后可销毁或隐藏以释放内存；
   - **系统托盘（System Tray）**：常驻托盘，支持右键快速切换特效、主题、开关、层级模式。

---

## 3. 主要技术风险与应对策略

| 风险项 | 表现与影响 | 应对方案 |
| :--- | :--- | :--- |
| **Win11 24H2 壁纸层兼容性** | 老式 `WorkerW` 注入导致特效被壁纸遮挡或黑屏 | 启动时检测 Windows Build 版本号，24H2+ 使用 `Progman` 子窗口 Z-Order 精确插层方案，并提供异常回退提示 |
| **高 DPI 与多屏缩放错位** | 多显示器不同缩放比（如主屏 150%、副屏 100%）导致边缘未贴齐或溢出 | 统一使用 Win32 物理像素坐标系（`PerMonitorV2` DPI Awareness）定位窗口，前端按 `devicePixelRatio` 适配 Canvas 分辨率 |
| **独占全屏游戏/视频遮挡与干扰** | 置顶层覆盖在游戏/视频上分散注意力，或与全屏独占模式冲突 | 提供“全屏应用自动暂停/隐藏”检测（`SHQueryUserNotificationState` / 前台窗口全屏判定），支持白名单/黑名单配置 |
| **Canvas 2D `shadowBlur` 性能瓶颈** | 4K 屏幕上大面积模糊发光导致 GPU/CPU 飙升 | 发光与流光特效使用 WebGL2 Shader 或降分辨率离屏模糊层实现，并开放帧率上限与画质档位调节 |
| **透明窗口录屏/截屏变黑** | OBS/截图工具截取透明叠加层可能异常 | 正确配置 WebView2 透明背景与 DWM 合成属性，提供“录屏时隐藏（`WDA_EXCLUDEFROMCAPTURE`）”可选项 |
