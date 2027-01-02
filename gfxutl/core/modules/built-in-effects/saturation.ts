import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 100 } as const;

export default defineEffectProperties("saturation", "彩度", "色・光", defaults, {
  amount: {
    type: "number",
    label: "彩度",
    default: defaults.amount,
    path: ["params", "amount"],
    min: 0,
    max: 300,
    control: "slider",
    suffix: "%",
  },
});
