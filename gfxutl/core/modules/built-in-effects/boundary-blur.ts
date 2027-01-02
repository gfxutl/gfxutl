import { defineEffectProperties } from "./effect-properties";

const defaults = { radius: 4, amount: 100 } as const;

export default defineEffectProperties("boundaryBlur", "境界ぼかし", "ぼかし・変形", defaults, {
  radius: { type: "number", label: "半径", default: defaults.radius, path: ["params", "radius"], suffix: "px" },
  amount: { type: "number", label: "量", default: defaults.amount, path: ["params", "amount"], suffix: "%" },
});
