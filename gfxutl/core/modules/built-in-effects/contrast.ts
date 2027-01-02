import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 0 } as const;

export default defineEffectProperties("contrast", "コントラスト", "色・光", defaults, {
  amount: {
    type: "number",
    label: "コントラスト",
    default: defaults.amount,
    path: ["params", "amount"],
    min: -100,
    max: 200,
    control: "slider",
  },
});
