import React, { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  AudioLines,
  Eye,
  EyeOff,
  Layers,
  LayoutGrid,
  Monitor,
  Move,
  Palette,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Volume2,
  Waves,
} from "lucide-react";
import {
  AppConfig,
  AudioDeviceInfo,
  EffectType,
  MonitorInfo,
} from "../types/config";
import { COLOR_PRESETS, DEFAULT_CONFIG } from "../themes/presets";

type TabKey = "effects" | "layout" | "colors" | "audio" | "system";

const EFFECT_OPTIONS: Array<{
  id: EffectType;
  name: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    id: "bars",
    name: "经典频谱柱状条",
    desc: "高饱和度彩色柱体沿边缘律动，清晰跟拍",
    icon: <AudioLines className="w-5 h-5" />,
  },
  {
    id: "glow",
    name: "霓虹流光边灯",
    desc: "柔和极光氛围晕染，随低音节奏呼吸扩散",
    icon: <Sparkles className="w-5 h-5" />,
  },
  {
    id: "wave",
    name: "平滑声波曲线",
    desc: "多层半透明丝带波浪，流动顺滑柔和",
    icon: <Waves className="w-5 h-5" />,
  },
  {
    id: "led",
    name: "赛博分段 LED",
    desc: "复古像素灯格配重力峰值掉落小帽",
    icon: <Activity className="w-5 h-5" />,
  },
  {
    id: "particles",
    name: "粒子律动特效",
    desc: "随音浪高能节点四散飞溅的发光微粒",
    icon: <Sparkles className="w-5 h-5" />,
  },
];

interface SliderRowProps {
  label: string;
  valueText: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (val: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  valueText,
  value,
  min,
  max,
  step = 1,
  onChange,
}) => (
  <div className="space-y-1.5">
    <div className="flex items-center justify-between text-xs">
      <span className="text-slate-300">{label}</span>
      <span className="font-mono text-cyan-300">{valueText}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="w-full h-1.5 bg-slate-800 rounded-lg cursor-pointer"
    />
  </div>
);

interface ToggleRowProps {
  label: string;
  desc?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

const ToggleRow: React.FC<ToggleRowProps> = ({ label, desc, checked, onChange }) => (
  <div className="flex items-center justify-between gap-4 py-2">
    <div>
      <div className="text-sm font-medium text-slate-200">{label}</div>
      {desc && <div className="text-xs text-slate-400 mt-0.5">{desc}</div>}
    </div>
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className={`relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
        checked ? "bg-cyan-500" : "bg-slate-700"
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
          checked ? "translate-x-5" : "translate-x-0"
        }`}
      />
    </button>
  </div>
);

export const SettingsApp: React.FC = () => {
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [activeTab, setActiveTab] = useState<TabKey>("effects");
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [audioDevices, setAudioDevices] = useState<AudioDeviceInfo[]>([]);
  const [editMode, setEditMode] = useState(false);

  const loadHardwareInfo = useCallback(async () => {
    try {
      const [mons, devs] = await Promise.all([
        invoke<MonitorInfo[]>("get_monitors"),
        invoke<AudioDeviceInfo[]>("get_audio_devices"),
      ]);
      setMonitors(mons);
      setAudioDevices(devs);
    } catch (e) {
      console.error("Failed loading hardware info:", e);
    }
  }, []);

  useEffect(() => {
    let unlistenCfg: (() => void) | undefined;
    let unlistenEdit: (() => void) | undefined;

    const bootstrap = async () => {
      try {
        const [cfg, editing] = await Promise.all([
          invoke<AppConfig>("get_config"),
          invoke<boolean>("get_edit_mode"),
        ]);
        setConfig(cfg);
        setEditMode(editing);
      } catch (e) {
        console.error("Failed to fetch initial config:", e);
      }
      await loadHardwareInfo();

      unlistenCfg = await listen<AppConfig>("config-updated", (e) => {
        setConfig(e.payload);
      });
      unlistenEdit = await listen<boolean>("edit-mode-changed", (e) => {
        setEditMode(e.payload);
      });
    };

    bootstrap();
    return () => {
      unlistenCfg?.();
      unlistenEdit?.();
    };
  }, [loadHardwareInfo]);

  const applyConfig = useCallback((updater: (prev: AppConfig) => AppConfig) => {
    setConfig((prev) => {
      const next = updater(prev);
      void invoke("update_config", { newConfig: next });
      return next;
    });
  }, []);

  const toggleEditMode = async () => {
    const next = !editMode;
    if (next && config.layout.mode !== "free_placement") {
      applyConfig((c) => ({
        ...c,
        layout: { ...c.layout, mode: "free_placement" },
      }));
    }
    setEditMode(next);
    await invoke("set_edit_mode", { enabled: next });
  };

  const resetDefaults = () => {
    applyConfig(() => structuredClone(DEFAULT_CONFIG));
  };

  const navItems: Array<{ key: TabKey; label: string; icon: React.ReactNode }> = [
    { key: "effects", label: "视觉特效", icon: <Sparkles className="w-4 h-4" /> },
    { key: "layout", label: "位置与布局", icon: <LayoutGrid className="w-4 h-4" /> },
    { key: "colors", label: "配色与光效", icon: <Palette className="w-4 h-4" /> },
    { key: "audio", label: "音频响应", icon: <Volume2 className="w-4 h-4" /> },
    { key: "system", label: "层级与系统", icon: <Layers className="w-4 h-4" /> },
  ];

  const gradientCss = `linear-gradient(90deg, ${config.appearance.gradientStops.join(", ")})`;

  return (
    <div className="h-screen w-screen flex flex-col select-none">
      {/* Top Bar */}
      <header className="h-14 px-5 flex items-center justify-between border-b border-white/10 bg-slate-950/70 backdrop-blur-md shrink-0">
        <div className="flex items-center gap-3">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center shadow-lg"
            style={{ background: gradientCss }}
          >
            <AudioLines className="w-4 h-4 text-slate-950 stroke-[2.5]" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-wide text-white leading-tight">
              EdgePulse
            </h1>
            <p className="text-[11px] text-slate-400">
              屏幕边缘音乐彩色频谱特效控制台
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() =>
              applyConfig((c) => ({
                ...c,
                audio: { ...c.audio, demoMode: !c.audio.demoMode },
              }))
            }
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer flex items-center gap-1.5 ${
              config.audio.demoMode
                ? "bg-violet-500/20 border-violet-400/60 text-violet-200"
                : "bg-slate-900/80 border-white/10 text-slate-300 hover:border-white/25"
            }`}
            title="没有播放音乐时可开启模拟节奏预览视觉效果"
          >
            <Activity className="w-3.5 h-3.5" />
            {config.audio.demoMode ? "演示律动：开" : "演示律动"}
          </button>

          <button
            type="button"
            onClick={() =>
              applyConfig((c) => ({
                ...c,
                window: {
                  ...c.window,
                  layerMode:
                    c.window.layerMode === "topmost_overlay"
                      ? "desktop_wallpaper"
                      : "topmost_overlay",
                },
              }))
            }
            className="px-3 py-1.5 rounded-lg text-xs font-medium border border-white/10 bg-slate-900/80 text-slate-200 hover:border-cyan-400/50 transition cursor-pointer flex items-center gap-1.5"
          >
            <Layers className="w-3.5 h-3.5 text-cyan-400" />
            {config.window.layerMode === "topmost_overlay" ? "全局置顶层" : "桌面壁纸层"}
          </button>

          <button
            type="button"
            onClick={() =>
              applyConfig((c) => ({
                ...c,
                window: { ...c.window, visible: !c.window.visible },
              }))
            }
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
              config.window.visible
                ? "bg-cyan-500 text-slate-950 hover:bg-cyan-400"
                : "bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            {config.window.visible ? (
              <>
                <Eye className="w-3.5 h-3.5" /> 特效已开启
              </>
            ) : (
              <>
                <EyeOff className="w-3.5 h-3.5" /> 特效已隐藏
              </>
            )}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 flex min-h-0">
        {/* Sidebar */}
        <aside className="w-48 p-3 border-r border-white/10 bg-slate-950/40 flex flex-col justify-between shrink-0">
          <nav className="space-y-1">
            {navItems.map((item) => {
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition cursor-pointer ${
                    active
                      ? "bg-cyan-500/15 text-cyan-300 border border-cyan-400/30"
                      : "text-slate-400 hover:text-slate-100 hover:bg-white/5 border border-transparent"
                  }`}
                >
                  {item.icon}
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="p-3 rounded-xl bg-slate-900/70 border border-white/5 text-[11px] text-slate-400 space-y-1.5">
            <div className="flex items-center gap-1.5 text-slate-300 font-medium">
              <Sliders className="w-3.5 h-3.5 text-cyan-400" />
              运行提示
            </div>
            <p className="leading-relaxed">
              关闭本窗口会最小化到右下角系统托盘，频谱将继续在后台流畅运行。
            </p>
          </div>
        </aside>

        {/* Tab Body */}
        <main className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* TAB 1: EFFECTS */}
          {activeTab === "effects" && (
            <div className="space-y-6 max-w-3xl">
              <div>
                <h2 className="text-base font-semibold text-white">视觉特效风格</h2>
                <p className="text-xs text-slate-400 mt-1">
                  所有风格均支持实时无缝切换，并自动适配当前边缘或自由拖拽布局。
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {EFFECT_OPTIONS.map((opt) => {
                  const selected = config.appearance.effectType === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        applyConfig((c) => ({
                          ...c,
                          appearance: { ...c.appearance, effectType: opt.id },
                        }))
                      }
                      className={`text-left p-3.5 rounded-2xl border transition cursor-pointer ${
                        selected
                          ? "bg-cyan-500/12 border-cyan-400/70 shadow-lg shadow-cyan-500/10"
                          : "bg-slate-900/60 border-white/10 hover:border-white/25"
                      }`}
                    >
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center mb-2.5 ${
                          selected
                            ? "bg-cyan-500/20 text-cyan-300"
                            : "bg-slate-800 text-slate-400"
                        }`}
                      >
                        {opt.icon}
                      </div>
                      <div className="text-sm font-semibold text-white">{opt.name}</div>
                      <div className="text-[11px] text-slate-400 mt-1 leading-snug">
                        {opt.desc}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="p-4 rounded-2xl bg-slate-900/60 border border-white/10 space-y-4">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  特效细节微调
                </div>

                <ToggleRow
                  label="叠加星火粒子层"
                  desc="在频谱柱、流光或波浪之上额外叠加随节奏飞散的发光微粒"
                  checked={config.appearance.enableParticlesOverlay}
                  onChange={(v) =>
                    applyConfig((c) => ({
                      ...c,
                      appearance: { ...c.appearance, enableParticlesOverlay: v },
                    }))
                  }
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                  <SliderRow
                    label="整体不透明度"
                    valueText={`${Math.round(config.appearance.opacity * 100)}%`}
                    value={config.appearance.opacity}
                    min={0.1}
                    max={1}
                    step={0.02}
                    onChange={(v) =>
                      applyConfig((c) => ({
                        ...c,
                        appearance: { ...c.appearance, opacity: v },
                      }))
                    }
                  />
                  <SliderRow
                    label="霓虹发光强度 (Glow)"
                    valueText={`${Math.round(config.appearance.glowIntensity * 100)}%`}
                    value={config.appearance.glowIntensity}
                    min={0}
                    max={1.2}
                    step={0.05}
                    onChange={(v) =>
                      applyConfig((c) => ({
                        ...c,
                        appearance: { ...c.appearance, glowIntensity: v },
                      }))
                    }
                  />
                  <SliderRow
                    label="柱体间隙"
                    valueText={`${config.appearance.barGapPx} px`}
                    value={config.appearance.barGapPx}
                    min={0}
                    max={10}
                    step={0.5}
                    onChange={(v) =>
                      applyConfig((c) => ({
                        ...c,
                        appearance: { ...c.appearance, barGapPx: v },
                      }))
                    }
                  />
                  <SliderRow
                    label="柱体圆角"
                    valueText={`${config.appearance.barRadiusPx} px`}
                    value={config.appearance.barRadiusPx}
                    min={0}
                    max={12}
                    step={0.5}
                    onChange={(v) =>
                      applyConfig((c) => ({
                        ...c,
                        appearance: { ...c.appearance, barRadiusPx: v },
                      }))
                    }
                  />
                  <SliderRow
                    label="LED 分段高度"
                    valueText={`${config.appearance.ledSegmentHeightPx} px`}
                    value={config.appearance.ledSegmentHeightPx}
                    min={3}
                    max={14}
                    step={1}
                    onChange={(v) =>
                      applyConfig((c) => ({
                        ...c,
                        appearance: { ...c.appearance, ledSegmentHeightPx: v },
                      }))
                    }
                  />
                  <SliderRow
                    label="峰值小帽下落速度"
                    valueText={`${config.appearance.peakFallSpeed.toFixed(2)}`}
                    value={config.appearance.peakFallSpeed}
                    min={0.1}
                    max={1.0}
                    step={0.05}
                    onChange={(v) =>
                      applyConfig((c) => ({
                        ...c,
                        appearance: { ...c.appearance, peakFallSpeed: v },
                      }))
                    }
                  />
                  <SliderRow
                    label="声波叠加层数"
                    valueText={`${config.appearance.waveLayers} 层`}
                    value={config.appearance.waveLayers}
                    min={1}
                    max={4}
                    step={1}
                    onChange={(v) =>
                      applyConfig((c) => ({
                        ...c,
                        appearance: { ...c.appearance, waveLayers: Math.round(v) },
                      }))
                    }
                  />
                  <SliderRow
                    label="粒子发射密度"
                    valueText={`${Math.round(config.appearance.particleDensity * 100)}%`}
                    value={config.appearance.particleDensity}
                    min={0.1}
                    max={1.2}
                    step={0.05}
                    onChange={(v) =>
                      applyConfig((c) => ({
                        ...c,
                        appearance: { ...c.appearance, particleDensity: v },
                      }))
                    }
                  />
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: LAYOUT & POSITION */}
          {activeTab === "layout" && (
            <div className="space-y-6 max-w-3xl">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-white">位置与屏幕边缘布局</h2>
                  <p className="text-xs text-slate-400 mt-1">
                    可自由勾选围绕屏幕的任意边缘，或切换至自由拖拽模式摆放到桌面任意位置。
                  </p>
                </div>
                <div className="inline-flex rounded-xl bg-slate-900 p-1 border border-white/10">
                  <button
                    type="button"
                    onClick={() => {
                      if (editMode) void invoke("set_edit_mode", { enabled: false });
                      applyConfig((c) => ({
                        ...c,
                        layout: { ...c.layout, mode: "edge_docked" },
                      }));
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
                      config.layout.mode === "edge_docked"
                        ? "bg-cyan-500 text-slate-950"
                        : "text-slate-300 hover:text-white"
                    }`}
                  >
                    屏幕边缘环绕
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      applyConfig((c) => ({
                        ...c,
                        layout: { ...c.layout, mode: "free_placement" },
                      }))
                    }
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
                      config.layout.mode === "free_placement"
                        ? "bg-cyan-500 text-slate-950"
                        : "text-slate-300 hover:text-white"
                    }`}
                  >
                    自由拖拽位置
                  </button>
                </div>
              </div>

              {config.layout.mode === "edge_docked" ? (
                <>
                  {/* Visual Interactive Monitor Edge Picker */}
                  <div className="p-5 rounded-2xl bg-slate-900/60 border border-white/10 space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-300">
                        点击下方屏幕预览的四条边，自由启用/关闭任意边缘：
                      </span>
                      <div className="flex gap-1.5">
                        {[
                          { label: "四边环绕", edges: { top: true, bottom: true, left: true, right: true } },
                          { label: "仅底部", edges: { top: false, bottom: true, left: false, right: false } },
                          { label: "仅左右", edges: { top: false, bottom: false, left: true, right: true } },
                          { label: "上下对称", edges: { top: true, bottom: true, left: false, right: false } },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              applyConfig((c) => ({
                                ...c,
                                layout: { ...c.layout, edges: preset.edges },
                              }))
                            }
                            className="px-2.5 py-1 rounded-lg text-[11px] bg-slate-800 hover:bg-slate-700 text-slate-200 border border-white/10 cursor-pointer"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex justify-center py-2">
                      <div className="relative w-80 h-48 rounded-xl bg-slate-950 border border-slate-700/80 shadow-inner flex items-center justify-center">
                        {/* Top Edge Button */}
                        <button
                          type="button"
                          onClick={() =>
                            applyConfig((c) => ({
                              ...c,
                              layout: {
                                ...c.layout,
                                edges: { ...c.layout.edges, top: !c.layout.edges.top },
                              },
                            }))
                          }
                          className={`absolute top-1.5 left-6 right-6 h-5 rounded-md text-[11px] font-medium transition cursor-pointer ${
                            config.layout.edges.top
                              ? "text-slate-950 font-bold shadow-md"
                              : "bg-slate-800/80 text-slate-400 hover:bg-slate-700"
                          }`}
                          style={config.layout.edges.top ? { background: gradientCss } : undefined}
                        >
                          顶部边缘
                        </button>

                        {/* Bottom Edge Button */}
                        <button
                          type="button"
                          onClick={() =>
                            applyConfig((c) => ({
                              ...c,
                              layout: {
                                ...c.layout,
                                edges: { ...c.layout.edges, bottom: !c.layout.edges.bottom },
                              },
                            }))
                          }
                          className={`absolute bottom-1.5 left-6 right-6 h-5 rounded-md text-[11px] font-medium transition cursor-pointer ${
                            config.layout.edges.bottom
                              ? "text-slate-950 font-bold shadow-md"
                              : "bg-slate-800/80 text-slate-400 hover:bg-slate-700"
                          }`}
                          style={config.layout.edges.bottom ? { background: gradientCss } : undefined}
                        >
                          底部边缘
                        </button>

                        {/* Left Edge Button */}
                        <button
                          type="button"
                          onClick={() =>
                            applyConfig((c) => ({
                              ...c,
                              layout: {
                                ...c.layout,
                                edges: { ...c.layout.edges, left: !c.layout.edges.left },
                              },
                            }))
                          }
                          className={`absolute left-1.5 top-8 bottom-8 w-6 rounded-md text-[11px] font-medium transition cursor-pointer flex items-center justify-center ${
                            config.layout.edges.left
                              ? "text-slate-950 font-bold shadow-md"
                              : "bg-slate-800/80 text-slate-400 hover:bg-slate-700"
                          }`}
                          style={
                            config.layout.edges.left
                              ? { background: gradientCss, writingMode: "vertical-rl" }
                              : { writingMode: "vertical-rl" }
                          }
                        >
                          左边
                        </button>

                        {/* Right Edge Button */}
                        <button
                          type="button"
                          onClick={() =>
                            applyConfig((c) => ({
                              ...c,
                              layout: {
                                ...c.layout,
                                edges: { ...c.layout.edges, right: !c.layout.edges.right },
                              },
                            }))
                          }
                          className={`absolute right-1.5 top-8 bottom-8 w-6 rounded-md text-[11px] font-medium transition cursor-pointer flex items-center justify-center ${
                            config.layout.edges.right
                              ? "text-slate-950 font-bold shadow-md"
                              : "bg-slate-800/80 text-slate-400 hover:bg-slate-700"
                          }`}
                          style={
                            config.layout.edges.right
                              ? { background: gradientCss, writingMode: "vertical-rl" }
                              : { writingMode: "vertical-rl" }
                          }
                        >
                          右边
                        </button>

                        <div className="text-center pointer-events-none">
                          <Monitor className="w-6 h-6 text-slate-600 mx-auto mb-1" />
                          <div className="text-[11px] text-slate-500">屏幕可视区域</div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Edge Geometry Sliders */}
                  <div className="p-4 rounded-2xl bg-slate-900/60 border border-white/10 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <SliderRow
                        label="频谱最大厚度 / 伸展高度"
                        valueText={`${config.layout.thicknessPx} px`}
                        value={config.layout.thicknessPx}
                        min={16}
                        max={260}
                        step={2}
                        onChange={(v) =>
                          applyConfig((c) => ({
                            ...c,
                            layout: { ...c.layout, thicknessPx: v },
                          }))
                        }
                      />
                      <SliderRow
                        label="沿边覆盖长度比例"
                        valueText={`${Math.round(config.layout.lengthRatio * 100)}%`}
                        value={config.layout.lengthRatio}
                        min={0.2}
                        max={1.0}
                        step={0.05}
                        onChange={(v) =>
                          applyConfig((c) => ({
                            ...c,
                            layout: { ...c.layout, lengthRatio: v },
                          }))
                        }
                      />
                      <SliderRow
                        label="边缘内缩偏移 (Margin)"
                        valueText={`${config.layout.marginPx} px`}
                        value={config.layout.marginPx}
                        min={0}
                        max={120}
                        step={2}
                        onChange={(v) =>
                          applyConfig((c) => ({
                            ...c,
                            layout: { ...c.layout, marginPx: v },
                          }))
                        }
                      />

                      <div className="space-y-1.5">
                        <div className="text-xs text-slate-300">沿边对齐方式</div>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(
                            [
                              ["start", "靠起点"],
                              ["center", "居中"],
                              ["end", "靠终点"],
                            ] as const
                          ).map(([val, label]) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() =>
                                applyConfig((c) => ({
                                  ...c,
                                  layout: { ...c.layout, alignment: val },
                                }))
                              }
                              className={`py-1.5 rounded-lg text-xs border cursor-pointer transition ${
                                config.layout.alignment === val
                                  ? "bg-cyan-500/20 border-cyan-400/60 text-cyan-200"
                                  : "bg-slate-800/80 border-white/10 text-slate-300"
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-white/10 space-y-1">
                      <ToggleRow
                        label="自动避让 Windows 任务栏"
                        desc="底部频谱自动贴合在任务栏上方，不遮挡系统图标"
                        checked={config.layout.avoidTaskbar}
                        onChange={(v) =>
                          applyConfig((c) => ({
                            ...c,
                            layout: { ...c.layout, avoidTaskbar: v },
                          }))
                        }
                      />
                      <ToggleRow
                        label="中心对称镜像分布"
                        desc="低音鼓点居中爆发，中高音向两边对称延展，视觉更均衡"
                        checked={config.layout.mirror}
                        onChange={(v) =>
                          applyConfig((c) => ({
                            ...c,
                            layout: { ...c.layout, mirror: v },
                          }))
                        }
                      />
                    </div>
                  </div>
                </>
              ) : (
                <div className="p-5 rounded-2xl bg-slate-900/60 border border-white/10 space-y-5">
                  <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-cyan-500/10 border border-cyan-400/30">
                    <div>
                      <div className="text-sm font-semibold text-cyan-200">
                        可视化桌面拖拽编辑
                      </div>
                      <div className="text-xs text-slate-300 mt-1">
                        点击右侧按钮后，覆盖层将临时取消鼠标穿透并显示青色定位框，可直接拖动、拉伸与旋转。
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={toggleEditMode}
                      className={`px-4 py-2.5 rounded-xl text-xs font-semibold transition cursor-pointer shrink-0 flex items-center gap-1.5 ${
                        editMode
                          ? "bg-amber-400 text-slate-950 hover:bg-amber-300"
                          : "bg-cyan-500 text-slate-950 hover:bg-cyan-400"
                      }`}
                    >
                      <Move className="w-4 h-4" />
                      {editMode ? "锁定位置并恢复穿透" : "进入屏幕拖拽编辑"}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                    {(
                      [
                        ["x", "X 坐标 (px)"],
                        ["y", "Y 坐标 (px)"],
                        ["width", "宽度 (px)"],
                        ["height", "高度 (px)"],
                        ["rotationDeg", "旋转角度 (°)"],
                      ] as const
                    ).map(([field, label]) => (
                      <div key={field} className="space-y-1">
                        <label className="text-xs text-slate-400">{label}</label>
                        <input
                          type="number"
                          value={Math.round(config.layout.freeRect[field])}
                          onChange={(e) => {
                            const val = Number(e.target.value) || 0;
                            applyConfig((c) => ({
                              ...c,
                              layout: {
                                ...c.layout,
                                freeRect: { ...c.layout.freeRect, [field]: val },
                              },
                            }));
                          }}
                          className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-white/10 text-sm font-mono text-white focus:outline-none focus:border-cyan-400"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: COLORS */}
          {activeTab === "colors" && (
            <div className="space-y-6 max-w-3xl">
              <div>
                <h2 className="text-base font-semibold text-white">配色方案与动态流光</h2>
                <p className="text-xs text-slate-400 mt-1">
                  内置多套高颜值彩色频谱主题，并支持色相自动流转与自定义三段渐变。
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {COLOR_PRESETS.map((preset) => {
                  const selected = config.appearance.colorPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        applyConfig((c) => ({
                          ...c,
                          appearance: {
                            ...c.appearance,
                            colorPreset: preset.id,
                            gradientStops: [...preset.stops],
                            hueShiftSpeed: preset.recommendedHueSpeed,
                          },
                        }))
                      }
                      className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                        selected
                          ? "bg-white/10 border-cyan-400"
                          : "bg-slate-900/60 border-white/10 hover:border-white/25"
                      }`}
                    >
                      <div
                        className="h-7 w-full rounded-lg mb-2.5 shadow-inner"
                        style={{
                          background: `linear-gradient(90deg, ${preset.stops.join(", ")})`,
                        }}
                      />
                      <div className="text-xs font-medium text-slate-100">{preset.name}</div>
                    </button>
                  );
                })}
              </div>

              <div className="p-4 rounded-2xl bg-slate-900/60 border border-white/10 space-y-5">
                <SliderRow
                  label="彩虹色相自动流转速度（0 为静态渐变）"
                  valueText={`${config.appearance.hueShiftSpeed}° / 秒`}
                  value={config.appearance.hueShiftSpeed}
                  min={0}
                  max={120}
                  step={2}
                  onChange={(v) =>
                    applyConfig((c) => ({
                      ...c,
                      appearance: { ...c.appearance, hueShiftSpeed: v },
                    }))
                  }
                />

                <div className="space-y-2.5">
                  <div className="text-xs text-slate-300">自定义渐变节点颜色</div>
                  <div className="flex flex-wrap items-center gap-3">
                    {config.appearance.gradientStops.map((hex, idx) => (
                      <label
                        key={idx}
                        className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-950 border border-white/10 cursor-pointer"
                      >
                        <input
                          type="color"
                          value={hex}
                          onChange={(e) => {
                            const nextStops = [...config.appearance.gradientStops];
                            nextStops[idx] = e.target.value;
                            applyConfig((c) => ({
                              ...c,
                              appearance: {
                                ...c.appearance,
                                colorPreset: "custom",
                                gradientStops: nextStops,
                              },
                            }));
                          }}
                          className="w-6 h-6 rounded cursor-pointer bg-transparent border-0"
                        />
                        <span className="text-xs font-mono text-slate-300 uppercase">{hex}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: AUDIO */}
          {activeTab === "audio" && (
            <div className="space-y-6 max-w-3xl">
              <div>
                <h2 className="text-base font-semibold text-white">音频捕获与频谱响应</h2>
                <p className="text-xs text-slate-400 mt-1">
                  通过 Windows WASAPI Loopback 直接捕获系统声音，无需虚拟声卡，支持耳机/音箱热切换。
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-slate-900/60 border border-white/10 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs text-slate-300 font-medium">捕获音频输出设备</label>
                  <button
                    type="button"
                    onClick={loadHardwareInfo}
                    className="text-xs text-cyan-400 hover:text-cyan-300 flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> 刷新设备列表
                  </button>
                </div>
                <select
                  value={config.audio.deviceId}
                  onChange={(e) =>
                    applyConfig((c) => ({
                      ...c,
                      audio: { ...c.audio, deviceId: e.target.value },
                    }))
                  }
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-white/10 text-sm text-slate-100 focus:outline-none focus:border-cyan-400"
                >
                  {audioDevices.map((dev) => (
                    <option key={dev.id} value={dev.id}>
                      {dev.name}
                    </option>
                  ))}
                </select>

                <ToggleRow
                  label="演示律动模式（无声预览）"
                  desc="使用内置合成音乐节奏驱动频谱，方便在静音时调试外观效果"
                  checked={config.audio.demoMode}
                  onChange={(v) =>
                    applyConfig((c) => ({
                      ...c,
                      audio: { ...c.audio, demoMode: v },
                    }))
                  }
                />

                <ToggleRow
                  label="自动动态音量均衡 (AGC)"
                  desc="自动适应不同歌曲/视频的音量大小，轻音乐和电音都能饱满律动"
                  checked={config.audio.autoGain}
                  onChange={(v) =>
                    applyConfig((c) => ({
                      ...c,
                      audio: { ...c.audio, autoGain: v },
                    }))
                  }
                />
              </div>

              <div className="p-4 rounded-2xl bg-slate-900/60 border border-white/10 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <div className="text-xs text-slate-300">频段柱体数量</div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {[32, 48, 64, 96, 128].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() =>
                            applyConfig((c) => ({
                              ...c,
                              audio: { ...c.audio, bandCount: n },
                            }))
                          }
                          className={`py-1.5 rounded-lg text-xs font-mono border cursor-pointer ${
                            config.audio.bandCount === n
                              ? "bg-cyan-500/20 border-cyan-400 text-cyan-200"
                              : "bg-slate-800 border-white/10 text-slate-300"
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>

                  <SliderRow
                    label="灵敏度 / 增益 (Gain)"
                    valueText={`${config.audio.gain.toFixed(2)}×`}
                    value={config.audio.gain}
                    min={0.4}
                    max={3.0}
                    step={0.05}
                    onChange={(v) =>
                      applyConfig((c) => ({
                        ...c,
                        audio: { ...c.audio, gain: v },
                      }))
                    }
                  />

                  <SliderRow
                    label="上升响应速度 (Attack)"
                    valueText={`${Math.round(config.audio.attack * 100)}%`}
                    value={config.audio.attack}
                    min={0.15}
                    max={0.98}
                    step={0.02}
                    onChange={(v) =>
                      applyConfig((c) => ({
                        ...c,
                        audio: { ...c.audio, attack: v },
                      }))
                    }
                  />

                  <SliderRow
                    label="回落平滑速度 (Decay)"
                    valueText={`${Math.round(config.audio.decay * 100)}%`}
                    value={config.audio.decay}
                    min={0.04}
                    max={0.65}
                    step={0.02}
                    onChange={(v) =>
                      applyConfig((c) => ({
                        ...c,
                        audio: { ...c.audio, decay: v },
                      }))
                    }
                  />

                  <SliderRow
                    label="静音休眠延迟（防空拍消失）"
                    valueText={`${config.audio.silenceTimeoutSec.toFixed(1)} 秒`}
                    value={config.audio.silenceTimeoutSec}
                    min={1.5}
                    max={15.0}
                    step={0.5}
                    onChange={(v) =>
                      applyConfig((c) => ({
                        ...c,
                        audio: { ...c.audio, silenceTimeoutSec: v },
                      }))
                    }
                  />
                </div>

                <div className="pt-2 border-t border-white/10 space-y-2">
                  <div className="text-xs text-slate-300">无声待机行为</div>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        ["fade_out", "平滑淡出隐藏"],
                        ["ambient_breath", "微弱呼吸底光"],
                        ["static_baseline", "保持静态微光"],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() =>
                          applyConfig((c) => ({
                            ...c,
                            audio: { ...c.audio, silenceBehavior: val },
                          }))
                        }
                        className={`py-2 rounded-xl text-xs border cursor-pointer transition ${
                          config.audio.silenceBehavior === val
                            ? "bg-cyan-500/20 border-cyan-400 text-cyan-200"
                            : "bg-slate-800/80 border-white/10 text-slate-300"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: SYSTEM & LAYER */}
          {activeTab === "system" && (
            <div className="space-y-6 max-w-3xl">
              <div>
                <h2 className="text-base font-semibold text-white">窗口层级、多屏与系统设置</h2>
                <p className="text-xs text-slate-400 mt-1">
                  自由切换全局置顶穿透层或桌面壁纸层，并配置多显示器与防打扰策略。
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() =>
                    applyConfig((c) => ({
                      ...c,
                      window: { ...c.window, layerMode: "topmost_overlay" },
                    }))
                  }
                  className={`p-4 rounded-2xl border text-left cursor-pointer transition ${
                    config.window.layerMode === "topmost_overlay"
                      ? "bg-cyan-500/12 border-cyan-400"
                      : "bg-slate-900/60 border-white/10 hover:border-white/25"
                  }`}
                >
                  <div className="text-sm font-semibold text-white">全局置顶悬浮层</div>
                  <div className="text-xs text-slate-400 mt-1 leading-relaxed">
                    显示在所有普通窗口之上，100% 鼠标穿透，边办公/刷网页边享受屏幕边缘音乐律动。
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    applyConfig((c) => ({
                      ...c,
                      window: { ...c.window, layerMode: "desktop_wallpaper" },
                    }))
                  }
                  className={`p-4 rounded-2xl border text-left cursor-pointer transition ${
                    config.window.layerMode === "desktop_wallpaper"
                      ? "bg-cyan-500/12 border-cyan-400"
                      : "bg-slate-900/60 border-white/10 hover:border-white/25"
                  }`}
                >
                  <div className="text-sm font-semibold text-white">桌面壁纸层（WorkerW）</div>
                  <div className="text-xs text-slate-400 mt-1 leading-relaxed">
                    嵌入在桌面图标下方、系统静态壁纸上方（适配 Win10 & Win11 24H2+），沉浸不挡窗。
                  </div>
                </button>
              </div>

              <div className="p-4 rounded-2xl bg-slate-900/60 border border-white/10 space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs text-slate-300 font-medium">目标显示器</label>
                    <button
                      type="button"
                      onClick={loadHardwareInfo}
                      className="text-xs text-cyan-400 hover:text-cyan-300 flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> 重新检测显示器
                    </button>
                  </div>
                  <select
                    value={config.window.monitorIndex}
                    onChange={(e) =>
                      applyConfig((c) => ({
                        ...c,
                        window: { ...c.window, monitorIndex: Number(e.target.value) },
                      }))
                    }
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-white/10 text-sm text-slate-100 focus:outline-none focus:border-cyan-400"
                  >
                    {monitors.map((m) => (
                      <option key={m.index} value={m.index}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs text-slate-300">音频频谱推送帧率上限</div>
                  <div className="grid grid-cols-3 gap-2">
                    {[30, 60, 120].map((fps) => (
                      <button
                        key={fps}
                        type="button"
                        onClick={() =>
                          applyConfig((c) => ({
                            ...c,
                            window: { ...c.window, targetFps: fps },
                          }))
                        }
                        className={`py-2 rounded-xl text-xs font-mono border cursor-pointer ${
                          config.window.targetFps === fps
                            ? "bg-cyan-500/20 border-cyan-400 text-cyan-200"
                            : "bg-slate-800 border-white/10 text-slate-300"
                        }`}
                      >
                        {fps} FPS
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-2 border-t border-white/10 space-y-1">
                  <ToggleRow
                    label="全屏游戏 / 视频自动隐藏"
                    desc="检测到全屏独占应用或全屏演示时自动隐藏置顶频谱，退出后自动恢复"
                    checked={config.window.fullscreenAutoHide}
                    onChange={(v) =>
                      applyConfig((c) => ({
                        ...c,
                        window: { ...c.window, fullscreenAutoHide: v },
                      }))
                    }
                  />
                  <ToggleRow
                    label="录屏与共享屏幕时隐藏"
                    desc="启用 Windows 显示亲和性排除捕获，录屏/会议共享画面中不可见"
                    checked={config.window.excludeFromCapture}
                    onChange={(v) =>
                      applyConfig((c) => ({
                        ...c,
                        window: { ...c.window, excludeFromCapture: v },
                      }))
                    }
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={resetDefaults}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium bg-slate-900 border border-white/10 text-slate-300 hover:text-white hover:border-rose-400/50 transition cursor-pointer flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> 恢复全部默认设置
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
