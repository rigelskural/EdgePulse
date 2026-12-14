export interface EdgeFlags {
  top: boolean;
  bottom: boolean;
  left: boolean;
  right: boolean;
}

export interface FreeRect {
  x: number;
  y: number;
  width: number;
  height: number;
  rotationDeg: number;
}

export interface LayoutConfig {
  mode: "edge_docked" | "free_placement";
  edges: EdgeFlags;
  avoidTaskbar: boolean;
  thicknessPx: number;
  marginPx: number;
  lengthRatio: number;
  alignment: "center" | "start" | "end";
  direction: "inward" | "outward" | "both";
  cornerRadiusPx: number;
  mirror: boolean;
  freeRect: FreeRect;
}

export type EffectType = "bars" | "glow" | "wave" | "led" | "particles";

export interface AppearanceConfig {
  effectType: EffectType;
  enableParticlesOverlay: boolean;
  opacity: number;
  glowIntensity: number;
  colorPreset: string;
  gradientStops: string[];
  hueShiftSpeed: number;
  barGapPx: number;
  barRadiusPx: number;
  ledSegmentHeightPx: number;
  peakFallSpeed: number;
  waveLayers: number;
  particleDensity: number;
}

export interface AudioConfig {
  deviceId: string;
  bandCount: number;
  minFreqHz: number;
  maxFreqHz: number;
  gain: number;
  autoGain: boolean;
  attack: number;
  decay: number;
  silenceTimeoutSec: number;
  silenceBehavior: "fade_out" | "ambient_breath" | "static_baseline";
  demoMode: boolean;
}

export interface WindowConfig {
  visible: boolean;
  layerMode: "topmost_overlay" | "desktop_wallpaper";
  monitorIndex: number;
  targetFps: number;
  fullscreenAutoHide: boolean;
  excludeFromCapture: boolean;
}

export interface AppConfig {
  version: number;
  audio: AudioConfig;
  window: WindowConfig;
  layout: LayoutConfig;
  appearance: AppearanceConfig;
}

export interface MonitorInfo {
  index: number;
  name: string;
  isPrimary: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  workX: number;
  workY: number;
  workWidth: number;
  workHeight: number;
}

export interface AudioDeviceInfo {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface SpectrumData {
  bass: number;
  peak: number;
  isSilent: boolean;
  bands: Float32Array;
}
