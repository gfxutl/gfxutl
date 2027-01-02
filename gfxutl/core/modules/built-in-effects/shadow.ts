import { defineEffectProperties } from "./effect-properties";

const defaults = { distance: 8, angle: 45, blur: 3, opacity: 60, red: 0, green: 0, blue: 0 } as const;

export default defineEffectProperties("shadow", "シャドー", "キー・輪郭", defaults, {
  distance: { type: "number", label: "距離", default: defaults.distance, path: ["params", "distance"], suffix: "px" },
  angle: { type: "number", label: "方向", default: defaults.angle, path: ["params", "angle"], suffix: "°" },
  blur: { type: "number", label: "ぼかし", default: defaults.blur, path: ["params", "blur"], suffix: "px" },
  opacity: { type: "number", label: "不透明度", default: defaults.opacity, path: ["params", "opacity"], suffix: "%" },
  color: {
    type: "color",
    label: "色",
    default: 0,
    channels: [
      ["params", "red"],
      ["params", "green"],
      ["params", "blue"],
    ],
  },
});
