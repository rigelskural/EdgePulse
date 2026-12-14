import React, { useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AppConfig, FreeRect, MonitorInfo, SpectrumData } from "../types/config";
import { DEFAULT_CONFIG } from "../themes/presets";
import { EdgeSpectrumRenderer } from "./renderer";

type DragAction =
  | null
  | {
      type: "move" | "resize-se" | "resize-nw" | "resize-ne" | "resize-sw";
      startX: number;
      startY: number;
      orig: FreeRect;
    };

export const OverlayApp: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<EdgeSpectrumRenderer>(new EdgeSpectrumRenderer());
  const configRef = useRef<AppConfig>(DEFAULT_CONFIG);
  const monitorRef = useRef<MonitorInfo | null>(null);
  const spectrumRef = useRef<SpectrumData>({
    bass: 0,
    peak: 0,
    isSilent: true,
    bands: new Float32Array(64),
  });

  const [editMode, setEditMode] = useState(false);
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const dragRef = useRef<DragAction>(null);

  useEffect(() => {
    let unlistenConfig: (() => void) | undefined;
    let unlistenMonitor: (() => void) | undefined;
    let unlistenEdit: (() => void) | undefined;
    let rafId = 0;
    let active = true;

    const init = async () => {
      try {
        const [initialCfg, monitors, editing] = await Promise.all([
          invoke<AppConfig>("get_config"),
          invoke<MonitorInfo[]>("get_monitors"),
          invoke<boolean>("get_edit_mode"),
        ]);
        if (!active) return;
        configRef.current = initialCfg;
        setConfig(initialCfg);
        setEditMode(editing);
        monitorRef.current =
          monitors[initialCfg.window.monitorIndex] ?? monitors[0] ?? null;

        // Subscribe to ultra-fast binary spectrum channel from Rust
        const channel = new Channel<ArrayBuffer>();
        channel.onmessage = (buffer: ArrayBuffer) => {
          const bytes = new Uint8Array(buffer);
          if (bytes.length < 4) return;
          const bass = bytes[0] / 255;
          const peak = bytes[1] / 255;
          const isSilent = bytes[2] === 1;
          const count = bytes[3];
          if (spectrumRef.current.bands.length !== count) {
            spectrumRef.current.bands = new Float32Array(count);
          }
          const target = spectrumRef.current.bands;
          const usable = Math.min(count, bytes.length - 4);
          for (let i = 0; i < usable; i++) {
            target[i] = bytes[4 + i] / 255;
          }
          spectrumRef.current.bass = bass;
          spectrumRef.current.peak = peak;
          spectrumRef.current.isSilent = isSilent;
        };
        await invoke("subscribe_spectrum", { onFrame: channel });
        await invoke("sync_overlay_now");
      } catch (err) {
        console.error("Overlay init failed:", err);
      }

      unlistenConfig = await listen<AppConfig>("config-updated", (event) => {
        configRef.current = event.payload;
        setConfig(event.payload);
      });

      unlistenMonitor = await listen<MonitorInfo>("monitor-updated", (event) => {
        monitorRef.current = event.payload;
      });

      unlistenEdit = await listen<boolean>("edit-mode-changed", (event) => {
        setEditMode(event.payload);
      });
    };

    init();

    const resizeCanvas = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = window.devicePixelRatio || 1;
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
    };

    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);

    const frameLoop = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        resizeCanvas();
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const dpr = window.devicePixelRatio || 1;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          rendererRef.current.render(
            ctx,
            window.innerWidth,
            window.innerHeight,
            configRef.current,
            spectrumRef.current,
            monitorRef.current
          );
        }
      }
      rafId = requestAnimationFrame(frameLoop);
    };
    rafId = requestAnimationFrame(frameLoop);

    return () => {
      active = false;
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resizeCanvas);
      unlistenConfig?.();
      unlistenMonitor?.();
      unlistenEdit?.();
    };
  }, []);

  const commitFreeRect = (nextRect: FreeRect) => {
    const updated: AppConfig = {
      ...configRef.current,
      layout: {
        ...configRef.current.layout,
        mode: "free_placement",
        freeRect: nextRect,
      },
    };
    configRef.current = updated;
    setConfig(updated);
    void invoke("update_config", { newConfig: updated });
  };

  const handlePointerDown = (
    type: NonNullable<DragAction>["type"],
    e: React.PointerEvent
  ) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      type,
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...configRef.current.layout.freeRect },
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const next = { ...drag.orig };

    if (drag.type === "move") {
      next.x = Math.round(drag.orig.x + dx);
      next.y = Math.round(drag.orig.y + dy);
      // Gentle magnetic snap to screen edges & center
      const snap = 14;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (Math.abs(next.x) < snap) next.x = 0;
      if (Math.abs(next.y) < snap) next.y = 0;
      if (Math.abs(next.x + next.width - vw) < snap) next.x = vw - next.width;
      if (Math.abs(next.y + next.height - vh) < snap) next.y = vh - next.height;
      if (Math.abs(next.x + next.width / 2 - vw / 2) < snap) {
        next.x = Math.round((vw - next.width) / 2);
      }
    } else if (drag.type === "resize-se") {
      next.width = Math.max(120, Math.round(drag.orig.width + dx));
      next.height = Math.max(40, Math.round(drag.orig.height + dy));
    } else if (drag.type === "resize-nw") {
      const newW = Math.max(120, Math.round(drag.orig.width - dx));
      const newH = Math.max(40, Math.round(drag.orig.height - dy));
      next.x = drag.orig.x + (drag.orig.width - newW);
      next.y = drag.orig.y + (drag.orig.height - newH);
      next.width = newW;
      next.height = newH;
    } else if (drag.type === "resize-ne") {
      const newW = Math.max(120, Math.round(drag.orig.width + dx));
      const newH = Math.max(40, Math.round(drag.orig.height - dy));
      next.y = drag.orig.y + (drag.orig.height - newH);
      next.width = newW;
      next.height = newH;
    } else if (drag.type === "resize-sw") {
      const newW = Math.max(120, Math.round(drag.orig.width - dx));
      const newH = Math.max(40, Math.round(drag.orig.height + dy));
      next.x = drag.orig.x + (drag.orig.width - newW);
      next.width = newW;
      next.height = newH;
    }

    commitFreeRect(next);
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const exitEditMode = () => {
    void invoke("set_edit_mode", { enabled: false });
  };

  const rotateBy = (delta: number) => {
    const r = configRef.current.layout.freeRect;
    commitFreeRect({
      ...r,
      rotationDeg: ((r.rotationDeg + delta) % 360 + 360) % 360,
    });
  };

  const rect = config.layout.freeRect;

  return (
    <div style={{ position: "relative", width: "100vw", height: "100vh", overflow: "hidden" }}>
      <canvas
        ref={canvasRef}
        style={{
          position: "fixed",
          inset: 0,
          width: "100vw",
          height: "100vh",
          pointerEvents: "none",
        }}
      />

      {editMode && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(5, 8, 18, 0.28)",
            border: "2px dashed rgba(34, 211, 238, 0.55)",
            boxSizing: "border-box",
          }}
        >
          {/* Floating Toolbar */}
          <div
            style={{
              position: "fixed",
              top: 24,
              left: "50%",
              transform: "translateX(-50%)",
              display: "flex",
              alignItems: "center",
              gap: 12,
              padding: "10px 18px",
              borderRadius: 14,
              background: "rgba(15, 23, 42, 0.92)",
              border: "1px solid rgba(56, 189, 248, 0.45)",
              color: "#f8fafc",
              fontFamily: "system-ui, -apple-system, sans-serif",
              fontSize: 13,
              boxShadow: "0 12px 32px rgba(0,0,0,0.45)",
              zIndex: 50,
            }}
          >
            <span style={{ color: "#38bdf8", fontWeight: 600 }}>
              布局拖拽编辑模式
            </span>
            <span style={{ color: "#94a3b8" }}>
              拖动青色方框调整位置与尺寸（靠近边缘自动吸附）
            </span>
            <button
              onClick={() => rotateBy(90)}
              style={{
                padding: "5px 10px",
                borderRadius: 8,
                border: "1px solid rgba(148,163,184,0.35)",
                background: "rgba(30,41,59,0.9)",
                color: "#e2e8f0",
                cursor: "pointer",
              }}
            >
              旋转 90° ({rect.rotationDeg}°)
            </button>
            <button
              onClick={exitEditMode}
              style={{
                padding: "6px 14px",
                borderRadius: 8,
                border: "none",
                background: "linear-gradient(90deg, #06b6d4, #6366f1)",
                color: "#ffffff",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              锁定并恢复鼠标穿透
            </button>
          </div>

          {/* Interactive Draggable Box for Free Placement */}
          <div
            onPointerDown={(e) => handlePointerDown("move", e)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            style={{
              position: "fixed",
              left: rect.x,
              top: rect.y,
              width: rect.width,
              height: rect.height,
              border: "2px solid #22d3ee",
              background: "rgba(34, 211, 238, 0.10)",
              borderRadius: 10,
              cursor: "move",
              boxSizing: "border-box",
              boxShadow: "0 0 24px rgba(34, 211, 238, 0.25)",
            }}
          >
            <div
              style={{
                position: "absolute",
                top: 6,
                left: 10,
                fontSize: 12,
                fontFamily: "monospace",
                color: "#e0f2fe",
                background: "rgba(15, 23, 42, 0.78)",
                padding: "2px 8px",
                borderRadius: 6,
                pointerEvents: "none",
              }}
            >
              X:{Math.round(rect.x)} Y:{Math.round(rect.y)} | {Math.round(rect.width)}×
              {Math.round(rect.height)} | {rect.rotationDeg}°
            </div>

            {(
              [
                ["resize-nw", { top: -6, left: -6, cursor: "nwse-resize" }],
                ["resize-ne", { top: -6, right: -6, cursor: "nesw-resize" }],
                ["resize-sw", { bottom: -6, left: -6, cursor: "nesw-resize" }],
                ["resize-se", { bottom: -6, right: -6, cursor: "nwse-resize" }],
              ] as const
            ).map(([handleType, pos]) => (
              <div
                key={handleType}
                onPointerDown={(e) => handlePointerDown(handleType, e)}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                style={{
                  position: "absolute",
                  width: 14,
                  height: 14,
                  borderRadius: 4,
                  background: "#22d3ee",
                  border: "2px solid #0f172a",
                  ...pos,
                }}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
