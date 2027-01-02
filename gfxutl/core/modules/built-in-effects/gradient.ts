import { defineEffectProperties } from "./effect-properties";

const defaults = {
  startred: 0,
  startgreen: 0,
  startblue: 0,
  endred: 100,
  endgreen: 100,
  endblue: 100,
  amount: 100,
  angle: 0,
  offset: 0,
} as const;

export default defineEffectProperties("gradient", "グラデーション", "色・光", defaults, {
  startcolor: {
    type: "color",
    label: "開始色",
    default: 0,
    channels: [
      ["params", "startred"],
      ["params", "startgreen"],
      ["params", "startblue"],
    ],
  },
  endcolor: {
    type: "color",
    label: "終了色",
    default: 16777215,
    channels: [
      ["params", "endred"],
      ["params", "endgreen"],
      ["params", "endblue"],
    ],
  },
  amount: { type: "number", label: "量", default: defaults.amount, path: ["params", "amount"], suffix: "%" },
  angle: { type: "number", label: "角度", default: defaults.angle, path: ["params", "angle"], suffix: "°" },
  offset: { type: "number", label: "位置", default: defaults.offset, path: ["params", "offset"], suffix: "%" },
});
