import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 100, red: 100, green: 100, blue: 100 } as const;

export default defineEffectProperties("monochrome", "単色化", "色・光", defaults, {
  amount: {
    type: "number",
    label: "量",
    default: defaults.amount,
    path: ["params", "amount"],
    suffix: "%",
    min: 0,
    max: 100,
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
