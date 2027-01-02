import { defineEffectProperties } from "./effect-properties";

const defaults = { threshold: 50, softness: 10, invert: 0 } as const;

export default defineEffectProperties("luminanceKey", "ルミナンスキー", "キー・輪郭", defaults, {
  threshold: {
    type: "number",
    label: "しきい値",
    default: defaults.threshold,
    path: ["params", "threshold"],
    suffix: "%",
  },
  softness: { type: "number", label: "ぼかし", default: defaults.softness, path: ["params", "softness"], suffix: "%" },
  invert: {
    type: "boolean",
    label: "反転",
    default: defaults.invert,
    path: ["params", "invert"],
    trueValue: 1,
    falseValue: 0,
  },
});
