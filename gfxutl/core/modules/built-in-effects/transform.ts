import { defineEffectProperties } from "./effect-properties";

const defaults = { x: 0, y: 0, scale: 100, rotation: 0 } as const;

export default defineEffectProperties("transform", "変形", "基本", defaults, {
  x: { type: "number", label: "位置 X", default: defaults.x, path: ["params", "x"] },
  y: { type: "number", label: "Y", default: defaults.y, path: ["params", "y"] },
  scale: { type: "number", label: "拡大率", default: defaults.scale, path: ["params", "scale"], suffix: "%" },
  rotation: { type: "number", label: "回転", default: defaults.rotation, path: ["params", "rotation"], suffix: "°" },
});
