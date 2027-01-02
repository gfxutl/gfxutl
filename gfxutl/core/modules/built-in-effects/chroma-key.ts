import { defineEffectProperties } from "./effect-properties";

const defaults = { red: 0, green: 100, blue: 0, threshold: 20, softness: 10 } as const;

export default defineEffectProperties("chromaKey", "クロマキー", "キー・輪郭", defaults, {
  color: {
    type: "color",
    label: "色",
    default: 65280,
    channels: [
      ["params", "red"],
      ["params", "green"],
      ["params", "blue"],
    ],
  },
  threshold: {
    type: "number",
    label: "しきい値",
    default: defaults.threshold,
    path: ["params", "threshold"],
    suffix: "%",
  },
  softness: { type: "number", label: "ぼかし", default: defaults.softness, path: ["params", "softness"], suffix: "%" },
});
