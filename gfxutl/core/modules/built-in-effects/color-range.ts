import { defineEffectProperties } from "./effect-properties";

const defaults = {
  sourcered: 100,
  sourcegreen: 0,
  sourceblue: 0,
  targetred: 0,
  targetgreen: 0,
  targetblue: 100,
  tolerance: 20,
  softness: 10,
} as const;

export default defineEffectProperties("colorRange", "特定色域変換", "色・光", defaults, {
  sourcecolor: {
    type: "color",
    label: "変換元の色",
    default: 16711680,
    channels: [
      ["params", "sourcered"],
      ["params", "sourcegreen"],
      ["params", "sourceblue"],
    ],
  },
  targetcolor: {
    type: "color",
    label: "変換先の色",
    default: 255,
    channels: [
      ["params", "targetred"],
      ["params", "targetgreen"],
      ["params", "targetblue"],
    ],
  },
  tolerance: {
    type: "number",
    label: "許容範囲",
    default: defaults.tolerance,
    path: ["params", "tolerance"],
    suffix: "%",
  },
  softness: { type: "number", label: "ぼかし", default: defaults.softness, path: ["params", "softness"], suffix: "%" },
});
