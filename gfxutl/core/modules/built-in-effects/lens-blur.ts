import { defineEffectProperties } from "./effect-properties";

const defaults = { radius: 6 } as const;

export default defineEffectProperties("lensBlur", "レンズブラー", "ぼかし・変形", defaults, {
  radius: { type: "number", label: "半径", default: defaults.radius, path: ["params", "radius"], suffix: "px" },
});
