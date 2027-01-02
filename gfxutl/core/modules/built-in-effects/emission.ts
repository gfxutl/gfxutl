import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 100, radius: 3, threshold: 55, red: 100, green: 100, blue: 100 } as const;

export default defineEffectProperties("emission", "発光", "色・光", defaults, {
  amount: { type: "number", label: "強さ", default: defaults.amount, path: ["params", "amount"], suffix: "%" },
  radius: { type: "number", label: "半径", default: defaults.radius, path: ["params", "radius"], suffix: "px" },
  threshold: {
    type: "number",
    label: "しきい値",
    default: defaults.threshold,
    path: ["params", "threshold"],
    suffix: "%",
  },
  color: {
    type: "color",
    label: "色",
    default: 16777215,
    channels: [
      ["params", "red"],
      ["params", "green"],
      ["params", "blue"],
    ],
  },
});
