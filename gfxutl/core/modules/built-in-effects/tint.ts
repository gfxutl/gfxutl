import { defineEffectProperties } from "./effect-properties";

const defaults = { red: 100, green: 100, blue: 100 } as const;

export default defineEffectProperties("tint", "色調", "色・光", defaults, {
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
