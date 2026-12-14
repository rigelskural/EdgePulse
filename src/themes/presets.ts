import { AppConfig } from "../types/config";

export interface ColorPreset {
  id: string;
  name: string;
  stops: string[];
  recommendedHueSpeed: number;
}

export const COLOR_PRESETS: ColorPreset[] = [
  {
    id: "cyber_neon",
    name: "赛博霓虹",
    stops: ["#00F5FF", "#7B2FFF", "#FF2A85"],
    recommendedHueSpeed: 18,
  },
  {
    id: "classic_rainbow",
    name: "经典彩虹频谱",
    stops: ["#FF3B5C", "#FF9F1C", "#FDE047", "#22C55E", "#06B6D4", "#8B5CF6"],
    recommendedHueSpeed: 32,
  },
  {
    id: "aurora_mint",
    name: "极光青绿",
    stops: ["#00FFA3", "#00D4FF", "#6366F1"],
    recommendedHueSpeed: 12,
  },
  {
    id: "sunset_glow",
    name: "落日暖橙",
    stops: ["#FF416C", "#FF7B00", "#FFD166"],
    recommendedHueSpeed: 8,
  },
  {
    id: "ice_tech",
    name: "冰蓝科技",
    stops: ["#E0F2FE", "#38BDF8", "#2563EB"],
    recommendedHueSpeed: 6,
  },
  {
    id: "lava_gold",
    name: "烈焰红金",
    stops: ["#FF004C", "#FF5500", "#FFE600"],
    recommendedHueSpeed: 10,
  },
  {
    id: "midnight_violet",
    name: "暗夜紫罗兰",
    stops: ["#3B82F6", "#A855F7", "#EC4899"],
    recommendedHueSpeed: 15,
  },
  {
    id: "pure_crystal",
    name: "极简流光白",
    stops: ["#FFFFFF", "#BAE6FD", "#E2E8F0"],
    recommendedHueSpeed: 0,
  },
];

export const DEFAULT_CONFIG: AppConfig = {
  version: 1,
  audio: {
    deviceId: "default",
    bandCount: 64,
    minFreqHz: 24,
    maxFreqHz: 16000,
    gain: 1.35,
    autoGain: true,
    attack: 0.78,
    decay: 0.14,
    silenceTimeoutSec: 6,
    silenceBehavior: "ambient_breath",
    demoMode: false,
  },
  window: {
    visible: true,
    layerMode: "topmost_overlay",
    monitorIndex: 0,
    targetFps: 60,
    fullscreenAutoHide: true,
    excludeFromCapture: false,
  },
  layout: {
    mode: "edge_docked",
    edges: {
      top: true,
      bottom: true,
      left: true,
      right: true,
    },
    avoidTaskbar: true,
    thicknessPx: 72,
    marginPx: 0,
    lengthRatio: 1.0,
    alignment: "center",
    direction: "inward",
    cornerRadiusPx: 12,
    mirror: true,
    freeRect: {
      x: 240,
      y: 680,
      width: 800,
      height: 180,
      rotationDeg: 0,
    },
  },
  appearance: {
    effectType: "bars",
    enableParticlesOverlay: false,
    opacity: 0.92,
    glowIntensity: 0.72,
    colorPreset: "cyber_neon",
    gradientStops: ["#00F5FF", "#7B2FFF", "#FF2A85"],
    hueShiftSpeed: 18,
    barGapPx: 3,
    barRadiusPx: 4,
    ledSegmentHeightPx: 6,
    peakFallSpeed: 0.35,
    waveLayers: 2,
    particleDensity: 0.55,
  },
};

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h *= 60;
  }
  return [h, s * 100, l * 100];
}

export function shiftHexColor(hex: string, hueShiftDeg: number, alpha = 1): string {
  const [r, g, b] = hexToRgb(hex);
  const [h, s, l] = rgbToHsl(r, g, b);
  const nextH = ((h + hueShiftDeg) % 360 + 360) % 360;
  return `hsla(${nextH.toFixed(1)}, ${s.toFixed(1)}%, ${l.toFixed(1)}%, ${alpha})`;
}

export function sampleGradientColor(
  stops: string[],
  t: number,
  hueShiftDeg: number,
  alpha = 1
): string {
  const list = stops.length > 0 ? stops : ["#00F5FF", "#7B2FFF", "#FF2A85"];
  if (list.length === 1) {
    return shiftHexColor(list[0], hueShiftDeg, alpha);
  }
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (list.length - 1);
  const idx = Math.min(list.length - 2, Math.floor(scaled));
  const localT = scaled - idx;

  const [r1, g1, b1] = hexToRgb(list[idx]);
  const [r2, g2, b2] = hexToRgb(list[idx + 1]);
  const r = r1 + (r2 - r1) * localT;
  const g = g1 + (g2 - g1) * localT;
  const b = b1 + (b2 - b1) * localT;
  const [h, s, l] = rgbToHsl(r, g, b);
  const nextH = ((h + hueShiftDeg) % 360 + 360) % 360;
  return `hsla(${nextH.toFixed(1)}, ${s.toFixed(1)}%, ${l.toFixed(1)}%, ${alpha})`;
}
