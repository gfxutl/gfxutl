import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 100 } as const;

export default defineEffectProperties("opacity", "透明度", "基本", defaults, {
  amount: {
    type: "number",
    label: "透明度",
    default: defaults.amount,
    path: ["params", "amount"],
    min: 0,
    max: 100,
    control: "slider",
    suffix: "%",
  },
});
