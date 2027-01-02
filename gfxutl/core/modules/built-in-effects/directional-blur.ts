import { defineEffectProperties } from "./effect-properties";

const defaults = { radius: 8, angle: 0 } as const;

export default defineEffectProperties("directionalBlur", "方向ブラー", "ぼかし・変形", defaults, {
  radius: { type: "number", label: "半径", default: defaults.radius, path: ["params", "radius"], suffix: "px" },
  angle: { type: "number", label: "方向", default: defaults.angle, path: ["params", "angle"], suffix: "°" },
});
