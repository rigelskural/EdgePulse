import { AppConfig, MonitorInfo, SpectrumData } from "../types/config";
import { sampleGradientColor, shiftHexColor } from "../themes/presets";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
}

interface EdgeState {
  peaks: Float32Array;
  peakHold: Float32Array;
  particles: Particle[];
}

export class EdgeSpectrumRenderer {
  private states: Map<string, EdgeState> = new Map();
  private silenceFade = 1.0;
  private hueOffset = 0;
  private lastTime = performance.now();

  private getEdgeState(key: string, count: number): EdgeState {
    let st = this.states.get(key);
    if (!st) {
      st = {
        peaks: new Float32Array(count),
        peakHold: new Float32Array(count),
        particles: [],
      };
      this.states.set(key, st);
    } else if (st.peaks.length !== count) {
      st.peaks = new Float32Array(count);
      st.peakHold = new Float32Array(count);
    }
    return st;
  }

  public render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    config: AppConfig,
    spectrum: SpectrumData,
    monitor: MonitorInfo | null
  ) {
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    ctx.clearRect(0, 0, width, height);

    if (!config.window.visible) {
      return;
    }

    // Update hue shift
    this.hueOffset = (this.hueOffset + config.appearance.hueShiftSpeed * dt) % 360;

    // Asymmetric smooth fade: quick graceful wake-up, very slow silky fade-out to prevent flashing
    const targetFade = spectrum.isSilent
      ? config.audio.silenceBehavior === "fade_out"
        ? 0.0
        : config.audio.silenceBehavior === "ambient_breath"
          ? 0.36 + 0.16 * Math.sin(now * 0.0022)
          : 0.28
      : 1.0;

    const fadeRate = targetFade > this.silenceFade ? 5.5 : 1.1;
    this.silenceFade += (targetFade - this.silenceFade) * Math.min(1, dt * fadeRate);
    if (this.silenceFade < 0.005) {
      return;
    }

    const masterAlpha = config.appearance.opacity * this.silenceFade;
    if (masterAlpha <= 0.005) return;

    const rawBands = spectrum.bands;
    const displayBands = this.buildDisplayBands(rawBands, config.layout.mirror, now);

    ctx.save();
    ctx.globalAlpha = masterAlpha;

    if (config.layout.mode === "free_placement") {
      this.renderFreePlacement(ctx, config, displayBands, spectrum.bass, dt);
    } else {
      this.renderEdgeDocked(ctx, width, height, config, displayBands, spectrum.bass, monitor, dt);
    }

    ctx.restore();
  }

  private buildDisplayBands(raw: Float32Array, mirror: boolean, nowMs: number): Float32Array {
    const n = raw.length;
    const out = new Float32Array(n);
    const t = nowMs * 0.0024;

    if (!mirror || n < 4) {
      for (let i = 0; i < n; i++) {
        // Gentle living micro-floor during empty beats so the edge never vanishes or flashes
        const idleFloor = 0.035 + 0.02 * (0.5 + 0.5 * Math.sin(i * 0.32 + t));
        out[i] = Math.max(raw[i], idleFloor);
      }
      return out;
    }

    // Symmetrical center-out distribution: lows at center, highs towards both ends
    const half = Math.floor(n / 2);
    for (let i = 0; i < half; i++) {
      const srcIdx = Math.min(n - 1, Math.floor((i / Math.max(1, half - 1)) * (n - 1)));
      const idleFloor = 0.035 + 0.02 * (0.5 + 0.5 * Math.sin(i * 0.36 + t));
      const val = Math.max(raw[srcIdx], idleFloor);
      out[half - 1 - i] = val;
      out[half + i] = val;
    }
    if (n % 2 === 1) {
      out[n - 1] = Math.max(raw[n - 1], 0.035);
    }
    return out;
  }

  private renderFreePlacement(
    ctx: CanvasRenderingContext2D,
    config: AppConfig,
    bands: Float32Array,
    bass: number,
    dt: number
  ) {
    const r = config.layout.freeRect;
    const cx = r.x + r.width / 2;
    const cy = r.y + r.height / 2;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((r.rotationDeg * Math.PI) / 180);
    // Baseline at bottom of free rect, growing upward (local +y is upward after flip)
    ctx.translate(-r.width / 2, r.height / 2);
    ctx.scale(1, -1);

    this.drawStripEffect(ctx, "free", r.width, r.height, config, bands, bass, dt);
    ctx.restore();
  }

  private renderEdgeDocked(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    config: AppConfig,
    bands: Float32Array,
    bass: number,
    monitor: MonitorInfo | null,
    dt: number
  ) {
    const dpr = window.devicePixelRatio || 1;
    let insetLeft = 0;
    let insetTop = 0;
    let insetRight = 0;
    let insetBottom = 0;

    if (config.layout.avoidTaskbar && monitor) {
      insetLeft = Math.max(0, (monitor.workX - monitor.x) / dpr);
      insetTop = Math.max(0, (monitor.workY - monitor.y) / dpr);
      insetRight = Math.max(
        0,
        (monitor.x + monitor.width - (monitor.workX + monitor.workWidth)) / dpr
      );
      insetBottom = Math.max(
        0,
        (monitor.y + monitor.height - (monitor.workY + monitor.workHeight)) / dpr
      );
    }

    const margin = Math.max(0, config.layout.marginPx);
    const left = insetLeft + margin;
    const top = insetTop + margin;
    const right = width - insetRight - margin;
    const bottom = height - insetBottom - margin;
    const areaW = Math.max(40, right - left);
    const areaH = Math.max(40, bottom - top);

    const ratio = Math.max(0.15, Math.min(1.0, config.layout.lengthRatio));
    const thickness = Math.max(12, Math.min(Math.min(areaW, areaH) * 0.45, config.layout.thicknessPx));

    const computeSpan = (totalLen: number): [number, number] => {
      const len = totalLen * ratio;
      if (config.layout.alignment === "start") return [0, len];
      if (config.layout.alignment === "end") return [totalLen - len, len];
      return [(totalLen - len) * 0.5, len];
    };

    const { edges } = config.layout;

    // Bottom edge: baseline at y = bottom, grows upward
    if (edges.bottom) {
      const [offset, len] = computeSpan(areaW);
      ctx.save();
      ctx.translate(left + offset, bottom);
      ctx.scale(1, -1);
      this.drawStripEffect(ctx, "bottom", len, thickness, config, bands, bass, dt);
      ctx.restore();
    }

    // Top edge: baseline at y = top, grows downward
    if (edges.top) {
      const [offset, len] = computeSpan(areaW);
      ctx.save();
      ctx.translate(left + offset, top);
      this.drawStripEffect(ctx, "top", len, thickness, config, bands, bass, dt);
      ctx.restore();
    }

    // Left edge: baseline at x = left, grows rightward
    if (edges.left) {
      const [offset, len] = computeSpan(areaH);
      ctx.save();
      ctx.translate(left, top + offset + len);
      ctx.rotate(-Math.PI / 2);
      this.drawStripEffect(ctx, "left", len, thickness, config, bands, bass, dt);
      ctx.restore();
    }

    // Right edge: baseline at x = right, grows leftward
    if (edges.right) {
      const [offset, len] = computeSpan(areaH);
      ctx.save();
      ctx.translate(right, top + offset);
      ctx.rotate(Math.PI / 2);
      this.drawStripEffect(ctx, "right", len, thickness, config, bands, bass, dt);
      ctx.restore();
    }
  }

  /**
   * Draws a spectrum strip in normalized local coordinates:
   * x in [0, length], baseline at y = 0, expanding into +y up to [0, thickness].
   */
  private drawStripEffect(
    ctx: CanvasRenderingContext2D,
    edgeKey: string,
    length: number,
    thickness: number,
    config: AppConfig,
    bands: Float32Array,
    bass: number,
    dt: number
  ) {
    const { appearance } = config;
    const state = this.getEdgeState(edgeKey, bands.length);

    // Update peak caps for LED & particles
    const fallRate = Math.max(0.08, appearance.peakFallSpeed) * 1.4;
    for (let i = 0; i < bands.length; i++) {
      const v = bands[i];
      if (v >= state.peaks[i]) {
        state.peaks[i] = v;
        state.peakHold[i] = 0.22;
      } else {
        if (state.peakHold[i] > 0) {
          state.peakHold[i] -= dt;
        } else {
          state.peaks[i] = Math.max(0, state.peaks[i] - fallRate * dt);
        }
      }
    }

    // Build horizontal linear gradient along the strip
    const stops = appearance.gradientStops;
    const grad = ctx.createLinearGradient(0, 0, length, 0);
    if (stops.length <= 1) {
      const c = shiftHexColor(stops[0] ?? "#00F5FF", this.hueOffset, 1);
      grad.addColorStop(0, c);
      grad.addColorStop(1, c);
    } else {
      for (let i = 0; i < stops.length; i++) {
        grad.addColorStop(
          i / (stops.length - 1),
          shiftHexColor(stops[i], this.hueOffset, 1)
        );
      }
    }

    switch (appearance.effectType) {
      case "bars":
        this.drawBars(ctx, length, thickness, bands, bass, grad, config);
        break;
      case "glow":
        this.drawAmbientGlow(ctx, length, thickness, bands, bass, config);
        break;
      case "wave":
        this.drawSmoothWave(ctx, length, thickness, bands, bass, grad, config);
        break;
      case "led":
        this.drawSegmentedLed(ctx, length, thickness, bands, state.peaks, grad, config);
        break;
      case "particles":
        // Draw subtle luminous base rail + dense particles
        this.drawAmbientGlow(ctx, length, thickness * 0.45, bands, bass, config);
        this.updateAndDrawParticles(ctx, state, length, thickness, bands, bass, config, dt, 1.8);
        return;
    }

    if (appearance.enableParticlesOverlay) {
      this.updateAndDrawParticles(ctx, state, length, thickness, bands, bass, config, dt, 0.9);
    }
  }

  private drawBars(
    ctx: CanvasRenderingContext2D,
    length: number,
    thickness: number,
    bands: Float32Array,
    bass: number,
    grad: CanvasGradient,
    config: AppConfig
  ) {
    const n = bands.length;
    const gap = Math.max(0, Math.min(12, config.appearance.barGapPx));
    const slotW = length / n;
    const barW = Math.max(2, slotW - gap);
    const radius = Math.min(config.appearance.barRadiusPx, barW * 0.5);
    const glow = config.appearance.glowIntensity;

    // Soft continuous glowing edge rail behind bars (prevents visual dropouts during rests)
    if (glow > 0.05) {
      ctx.save();
      const baseGlowH = Math.max(6, thickness * (0.16 + bass * 0.24) * glow);
      ctx.fillStyle = grad;
      ctx.globalAlpha *= 0.16 * glow;
      ctx.fillRect(0, 0, length, baseGlowH);
      ctx.globalAlpha = Math.min(1, config.appearance.opacity * this.silenceFade * 0.7);
      ctx.fillRect(0, 0, length, 2.0);
      ctx.restore();
    }

    // Outer halo pass (cheap GPU glow without expensive shadowBlur)
    if (glow > 0.1) {
      ctx.save();
      ctx.fillStyle = grad;
      ctx.globalAlpha *= 0.24 * glow;
      for (let i = 0; i < n; i++) {
        const h = Math.max(4, bands[i] * thickness);
        const x = i * slotW + gap * 0.5 - 1.5;
        this.fillRoundedBar(ctx, x, 0, barW + 3, h + 3, radius + 1.5);
      }
      ctx.restore();
    }

    // Main sharp colored bars
    ctx.fillStyle = grad;
    for (let i = 0; i < n; i++) {
      const val = bands[i];
      const h = Math.max(3.5, val * thickness);
      const x = i * slotW + gap * 0.5;
      this.fillRoundedBar(ctx, x, 0, barW, h, radius);
    }

    // Bright specular cap on tall active bars
    ctx.save();
    ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
    for (let i = 0; i < n; i++) {
      const val = bands[i];
      if (val > 0.14) {
        const h = val * thickness;
        const x = i * slotW + gap * 0.5;
        this.fillRoundedBar(ctx, x, Math.max(0, h - 3), barW, 2.5, Math.min(radius, 1.5));
      }
    }
    ctx.restore();
  }

  private drawAmbientGlow(
    ctx: CanvasRenderingContext2D,
    length: number,
    thickness: number,
    bands: Float32Array,
    bass: number,
    config: AppConfig
  ) {
    const stops = config.appearance.gradientStops;
    const glow = Math.max(0.25, config.appearance.glowIntensity);
    const segments = Math.min(28, bands.length);
    const step = length / segments;

    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    // Draw overlapping radial aura lobes driven by local frequency energy
    for (let i = 0; i <= segments; i++) {
      const bandIdx = Math.min(
        bands.length - 1,
        Math.floor((i / segments) * (bands.length - 1))
      );
      const energy = bands[bandIdx];
      const x = i * step;
      const radiusX = step * 1.85;
      const radiusY = Math.max(
        thickness * 0.22,
        thickness * (0.28 + energy * 0.95 + bass * 0.28) * (0.65 + glow * 0.55)
      );

      const t = i / segments;
      const coreColor = sampleGradientColor(stops, t, this.hueOffset, 0.42 + energy * 0.45);
      const midColor = sampleGradientColor(stops, t, this.hueOffset, 0.14 + energy * 0.22);
      const edgeColor = sampleGradientColor(stops, t, this.hueOffset, 0);

      ctx.save();
      ctx.translate(x, 0);
      ctx.scale(radiusX / Math.max(1, radiusY), 1);
      const radGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, radiusY);
      radGrad.addColorStop(0, coreColor);
      radGrad.addColorStop(0.45, midColor);
      radGrad.addColorStop(1, edgeColor);

      ctx.fillStyle = radGrad;
      ctx.beginPath();
      ctx.arc(0, 0, radiusY, 0, Math.PI);
      ctx.fill();
      ctx.restore();
    }

    // Crisp neon edge core line hugging y = 0..4px
    const railGrad = ctx.createLinearGradient(0, 0, length, 0);
    for (let i = 0; i < stops.length; i++) {
      railGrad.addColorStop(
        stops.length === 1 ? 0 : i / (stops.length - 1),
        shiftHexColor(stops[i], this.hueOffset, 0.95)
      );
    }
    ctx.fillStyle = railGrad;
    ctx.fillRect(0, 0, length, 2.5 + bass * 3.0);

    ctx.restore();
  }

  private drawSmoothWave(
    ctx: CanvasRenderingContext2D,
    length: number,
    thickness: number,
    bands: Float32Array,
    bass: number,
    grad: CanvasGradient,
    config: AppConfig
  ) {
    const layers = Math.max(1, Math.min(4, config.appearance.waveLayers));
    const n = bands.length;
    const glow = config.appearance.glowIntensity;
    const step = length / Math.max(1, n - 1);

    for (let layer = layers - 1; layer >= 0; layer--) {
      const scale = 1.0 - layer * 0.22;
      const phaseOffset = layer * 2;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, 0);

      const pts: Array<[number, number]> = [];
      for (let i = 0; i < n; i++) {
        const idx = (i + phaseOffset) % n;
        const val = bands[idx];
        const x = i * step;
        const y = Math.max(2, val * thickness * scale);
        pts.push([x, y]);
      }

      if (pts.length > 1) {
        ctx.lineTo(pts[0][0], pts[0][1]);
        for (let i = 0; i < pts.length - 1; i++) {
          const xc = (pts[i][0] + pts[i + 1][0]) * 0.5;
          const yc = (pts[i][1] + pts[i + 1][1]) * 0.5;
          ctx.quadraticCurveTo(pts[i][0], pts[i][1], xc, yc);
        }
        const last = pts[pts.length - 1];
        ctx.lineTo(last[0], last[1]);
      }

      ctx.lineTo(length, 0);
      ctx.closePath();

      // Translucent ribbon fill
      ctx.save();
      ctx.fillStyle = grad;
      ctx.globalAlpha *= (0.34 - layer * 0.06) * (0.7 + glow * 0.4);
      ctx.fill();
      ctx.restore();

      // Glowing wave crest stroke
      ctx.strokeStyle = grad;
      if (glow > 0.1) {
        ctx.save();
        ctx.lineWidth = (5.5 - layer) * glow + bass * 2.5;
        ctx.globalAlpha *= 0.3 * glow;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();
        ctx.restore();
      }

      ctx.lineWidth = layer === 0 ? 2.6 : 1.6;
      ctx.globalAlpha *= layer === 0 ? 1.0 : 0.6;
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawSegmentedLed(
    ctx: CanvasRenderingContext2D,
    length: number,
    thickness: number,
    bands: Float32Array,
    peaks: Float32Array,
    grad: CanvasGradient,
    config: AppConfig
  ) {
    const n = bands.length;
    const gap = Math.max(1, config.appearance.barGapPx);
    const slotW = length / n;
    const barW = Math.max(2, slotW - gap);
    const segH = Math.max(3, config.appearance.ledSegmentHeightPx);
    const segGap = Math.max(1.5, segH * 0.35);
    const stepY = segH + segGap;
    const maxSegs = Math.max(2, Math.floor(thickness / stepY));
    const glow = config.appearance.glowIntensity;

    // Optional soft halo
    if (glow > 0.15) {
      ctx.save();
      ctx.fillStyle = grad;
      ctx.globalAlpha *= 0.16 * glow;
      for (let i = 0; i < n; i++) {
        const h = bands[i] * thickness;
        if (h > 2) {
          ctx.fillRect(i * slotW + gap * 0.5 - 1, 0, barW + 2, h + 2);
        }
      }
      ctx.restore();
    }

    // Draw crisp LED bricks (always keep 1 soft resting brick while active to prevent blinking)
    ctx.fillStyle = grad;
    for (let i = 0; i < n; i++) {
      const activeSegs = Math.max(1, Math.round(bands[i] * maxSegs));
      const x = i * slotW + gap * 0.5;
      for (let s = 0; s < activeSegs; s++) {
        const y = s * stepY;
        this.fillRoundedBar(ctx, x, y, barW, segH, 1.5);
      }
    }

    // Draw falling Peak Caps in crisp bright white-tinted glow
    ctx.save();
    ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
    for (let i = 0; i < n; i++) {
      const p = peaks[i];
      if (p > 0.04) {
        const peakSeg = Math.min(maxSegs, Math.floor(p * maxSegs));
        const x = i * slotW + gap * 0.5;
        const y = peakSeg * stepY;
        this.fillRoundedBar(ctx, x, y, barW, Math.max(2.5, segH * 0.72), 1.2);
      }
    }
    ctx.restore();
  }

  private updateAndDrawParticles(
    ctx: CanvasRenderingContext2D,
    state: EdgeState,
    length: number,
    thickness: number,
    bands: Float32Array,
    bass: number,
    config: AppConfig,
    dt: number,
    densityMultiplier: number
  ) {
    const density = config.appearance.particleDensity * densityMultiplier;
    const maxParticles = Math.floor(90 * density);
    const stops = config.appearance.gradientStops;

    // Spawn new sparks along energetic frequency peaks
    const spawnAttempts = Math.ceil(5 * density * (0.4 + bass * 1.4));
    for (let a = 0; a < spawnAttempts; a++) {
      if (state.particles.length >= maxParticles) break;
      const idx = Math.floor(Math.random() * bands.length);
      const energy = bands[idx];
      if (energy > 0.16 && Math.random() < energy * 0.85) {
        const t = idx / Math.max(1, bands.length - 1);
        const x = t * length + (Math.random() - 0.5) * 14;
        const y = energy * thickness * 0.65;
        state.particles.push({
          x,
          y,
          vx: (Math.random() - 0.5) * 42,
          vy: 38 + energy * 125 + bass * 65,
          size: 1.6 + Math.random() * 2.8 * (0.6 + energy * 0.7),
          life: 0,
          maxLife: 0.45 + Math.random() * 0.65,
          color: sampleGradientColor(stops, t, this.hueOffset, 1),
        });
      }
    }

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        state.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy *= 0.96;

      const progress = p.life / p.maxLife;
      const alpha = (1 - progress) * (1 - progress);
      const r = p.size * (1 - progress * 0.4);

      ctx.globalAlpha = alpha * 0.9;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();

      if (config.appearance.glowIntensity > 0.2) {
        ctx.globalAlpha = alpha * 0.25 * config.appearance.glowIntensity;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private fillRoundedBar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ) {
    if (w <= 0 || h <= 0) return;
    const rad = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.closePath();
    ctx.fill();
  }
}
