import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 50, radius: 1 } as const;

export default defineEffectProperties("sharpen", "シャープ", "キー・輪郭", defaults, {
  amount: { type: "number", label: "強さ", default: defaults.amount, path: ["params", "amount"], suffix: "%" },
  radius: { type: "number", label: "半径", default: defaults.radius, path: ["params", "radius"], suffix: "px" },
});
