import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 35, size: 65 } as const;

export default defineEffectProperties("vignette", "ビネット", "色・光", defaults, {
  amount: { type: "number", label: "量", default: defaults.amount, path: ["params", "amount"], suffix: "%" },
  size: { type: "number", label: "サイズ", default: defaults.size, path: ["params", "size"], suffix: "%" },
});
