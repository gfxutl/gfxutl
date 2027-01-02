import { defineEffectProperties } from "./effect-properties";

const defaults = { angle: 0 } as const;

export default defineEffectProperties("hue", "色相", "色・光", defaults, {
  angle: {
    type: "number",
    label: "angle",
    default: defaults.angle,
    path: ["params", "angle"],
    min: -180,
    max: 180,
    control: "slider",
  },
});
