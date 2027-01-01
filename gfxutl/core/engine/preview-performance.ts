export interface PreviewFrameTiming {
  frame: number;
  queueMs: number;
  sceneMs: number;
  decodeMs: number;
  pluginMs: number;
  submitMs: number;
  totalMs: number;
  cacheHit: boolean;
}

/** Fixed window; snapshots are sent with the existing 500 ms renderer statistics. */
export class PreviewPerformance {
  private frames: PreviewFrameTiming[] = [];
  private cursor = 0;
  record(frame: PreviewFrameTiming) {
    this.frames[this.cursor] = frame;
    this.cursor = (this.cursor + 1) % 120;
  }
  snapshot() {
    const values = this.frames.map((frame) => frame.totalMs).sort((a, b) => a - b);
    const mean = (key: "queueMs" | "sceneMs" | "decodeMs" | "pluginMs" | "submitMs") =>
      this.frames.reduce((sum, frame) => sum + frame[key], 0) / Math.max(1, values.length);
    return {
      samples: values.length,
      p95Ms: values[Math.max(0, Math.ceil(values.length * 0.95) - 1)] ?? 0,
      queueMs: mean("queueMs"),
      sceneMs: mean("sceneMs"),
      decodeMs: mean("decodeMs"),
      pluginMs: mean("pluginMs"),
      submitMs: mean("submitMs"),
      cacheHitRate: this.frames.filter((frame) => frame.cacheHit).length / Math.max(1, values.length),
    };
  }
  clear() {
    this.frames.length = 0;
    this.cursor = 0;
  }
}

/** Hysteresis and a dwell period prevent render-target resize oscillation. */
export class AdaptivePreviewQuality {
  scale = 1;
  private slow = 0;
  private fast = 0;
  private lastChange = -Infinity;
  update(enabled: boolean, playing: boolean, frameMs: number, fps: number, now: number) {
    if (!enabled || !playing) {
      this.scale = 1;
      this.slow = this.fast = 0;
      return this.scale;
    }
    const budget = 1000 / Math.max(1, fps);
    this.slow = frameMs > budget * 0.9 ? this.slow + 1 : 0;
    this.fast = frameMs < budget * 0.55 ? this.fast + 1 : 0;
    if (now - this.lastChange >= 2000) {
      if (this.slow >= 8 && this.scale > 0.5) {
        this.scale = Math.max(0.5, this.scale - 0.125);
        this.lastChange = now;
        this.slow = this.fast = 0;
      } else if (this.fast >= 90 && this.scale < 1) {
        this.scale = Math.min(1, this.scale + 0.125);
        this.lastChange = now;
        this.slow = this.fast = 0;
      }
    }
    return this.scale;
  }
}
