import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 100, radius: 1, monochrome: 1 } as const;

export default defineEffectProperties("edge", "エッジ抽出", "キー・輪郭", defaults, {
  amount: { type: "number", label: "強さ", default: defaults.amount, path: ["params", "amount"], suffix: "%" },
  radius: { type: "number", label: "幅", default: defaults.radius, path: ["params", "radius"], suffix: "px" },
  monochrome: {
    type: "boolean",
    label: "モノクロ",
    default: defaults.monochrome,
    path: ["params", "monochrome"],
    trueValue: 1,
    falseValue: 0,
  },
});
