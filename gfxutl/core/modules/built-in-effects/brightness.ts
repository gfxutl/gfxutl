import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 0 } as const;

export default defineEffectProperties("brightness", "明るさ", "色・光", defaults, {
  amount: {
    type: "number",
    label: "明るさ",
    default: defaults.amount,
    path: ["params", "amount"],
    min: -100,
    max: 100,
    control: "slider",
  },
});
