import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 4, angle: 0 } as const;

export default defineEffectProperties("colorShift", "色ずれ", "色・光", defaults, {
  amount: { type: "number", label: "ずれ量", default: defaults.amount, path: ["params", "amount"], suffix: "%" },
  angle: { type: "number", label: "方向", default: defaults.angle, path: ["params", "angle"], suffix: "°" },
});
