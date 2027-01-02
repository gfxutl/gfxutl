import { defineEffectProperties } from "./effect-properties";

const defaults = { width: 2, opacity: 100, red: 0, green: 0, blue: 0 } as const;

export default defineEffectProperties("outline", "縁取り", "キー・輪郭", defaults, {
  width: { type: "number", label: "幅", default: defaults.width, path: ["params", "width"], suffix: "px" },
  opacity: { type: "number", label: "不透明度", default: defaults.opacity, path: ["params", "opacity"], suffix: "%" },
  color: {
    type: "color",
    label: "色",
    default: 0,
    channels: [
      ["params", "red"],
      ["params", "green"],
      ["params", "blue"],
    ],
  },
});
