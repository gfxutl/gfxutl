import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 15, scale: 120, seed: 0, monochrome: 1 } as const;

export default defineEffectProperties("noise", "ノイズ", "色・光", defaults, {
  amount: { type: "number", label: "量", default: defaults.amount, path: ["params", "amount"], suffix: "%" },
  scale: { type: "number", label: "細かさ", default: defaults.scale, path: ["params", "scale"] },
  seed: { type: "number", label: "シード", default: defaults.seed, path: ["params", "seed"] },
  monochrome: {
    type: "boolean",
    label: "モノクロ",
    default: defaults.monochrome,
    path: ["params", "monochrome"],
    trueValue: 1,
    falseValue: 0,
  },
});
