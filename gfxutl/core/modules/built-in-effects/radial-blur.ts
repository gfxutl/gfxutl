import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 12, centerX: 50, centerY: 50 } as const;

export default defineEffectProperties("radialBlur", "放射ブラー", "ぼかし・変形", defaults, {
  amount: { type: "number", label: "量", default: defaults.amount, path: ["params", "amount"], suffix: "%" },
  centerX: { type: "number", label: "中心 X", default: defaults.centerX, path: ["params", "centerX"], suffix: "%" },
  centerY: { type: "number", label: "中心 Y", default: defaults.centerY, path: ["params", "centerY"], suffix: "%" },
});
