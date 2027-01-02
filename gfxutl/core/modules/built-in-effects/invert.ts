import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 100, alpha: 0 } as const;

export default defineEffectProperties("invert", "反転", "色・光", defaults, {
  amount: {
    type: "number",
    label: "量",
    default: defaults.amount,
    path: ["params", "amount"],
    suffix: "%",
    min: 0,
    max: 100,
  },
  alpha: {
    type: "boolean",
    label: "アルファも反転",
    default: defaults.alpha,
    path: ["params", "alpha"],
    trueValue: 1,
    falseValue: 0,
  },
});
