import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 25, frequency: 2, angle: 0, phase: 0 } as const;

export default defineEffectProperties("meshDeform", "メッシュ変形", "基本", defaults, {
  amount: {
    type: "number",
    label: "メッシュ変形",
    default: defaults.amount,
    path: ["params", "amount"],
    min: -200,
    max: 200,
    control: "slider",
    suffix: "%",
  },
  frequency: { type: "number", label: "周波数", default: defaults.frequency, path: ["params", "frequency"], min: 0 },
  angle: { type: "number", label: "方向", default: defaults.angle, path: ["params", "angle"], suffix: "°" },
  phase: { type: "number", label: "位相", default: defaults.phase, path: ["params", "phase"], suffix: "°" },
});
