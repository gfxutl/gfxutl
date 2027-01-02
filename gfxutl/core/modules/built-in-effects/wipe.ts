import { defineEffectProperties } from "./effect-properties";

const defaults = { progress: 50, angle: 0, softness: 2 } as const;

export default defineEffectProperties("wipe", "ワイプ", "基本", defaults, {
  progress: { type: "number", label: "進行", default: defaults.progress, path: ["params", "progress"], suffix: "%" },
  angle: { type: "number", label: "方向", default: defaults.angle, path: ["params", "angle"], suffix: "°" },
  softness: { type: "number", label: "ぼかし", default: defaults.softness, path: ["params", "softness"], suffix: "%" },
});
