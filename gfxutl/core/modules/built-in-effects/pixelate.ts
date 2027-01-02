import { defineEffectProperties } from "./effect-properties";

const defaults = { size: 8 } as const;

export default defineEffectProperties("pixelate", "ピクセル化", "基本", defaults, {
  size: { type: "number", label: "セル数", default: defaults.size, path: ["params", "size"], min: 1 },
});
