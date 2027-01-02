import { defineEffectProperties } from "./effect-properties";

const defaults = { amount: 10, mapOffsetX: 0, mapOffsetY: 0 } as const;

export default defineEffectProperties("displacement", "ディスプレイスメントマップ", "ぼかし・変形", defaults, {
  amount: { type: "number", label: "変形量", default: defaults.amount, path: ["params", "amount"], suffix: "%" },
  mapOffsetX: {
    type: "number",
    label: "マップ X",
    default: defaults.mapOffsetX,
    path: ["params", "mapOffsetX"],
    suffix: "%",
  },
  mapOffsetY: {
    type: "number",
    label: "マップ Y",
    default: defaults.mapOffsetY,
    path: ["params", "mapOffsetY"],
    suffix: "%",
  },
});
