import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 100 } as const;

export default defineEffectProperties("gamma", "ガンマ", "色・光", defaults, {
  amount: {
    type: "number",
    label: "ガンマ",
    default: defaults.amount,
    path: ["params", "amount"],
    min: 10,
    max: 300,
    control: "slider",
    suffix: "%",
  },
});
