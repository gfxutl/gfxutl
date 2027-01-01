export const EFFECT_DEFINITIONS = {
  transform: { labelKey: "変形", group: "基本", defaults: { x: 0, y: 0, scale: 100, rotation: 0 } },
  meshDeform: { labelKey: "メッシュ変形", group: "基本", defaults: { amount: 25, frequency: 2, angle: 0, phase: 0 } },
  brightness: { labelKey: "明るさ", group: "色・光", defaults: { amount: 0 } },
  tint: { labelKey: "色調", group: "色・光", defaults: { red: 100, green: 100, blue: 100 } },
  opacity: { labelKey: "透明度", group: "基本", defaults: { amount: 100 } },
  contrast: { labelKey: "コントラスト", group: "色・光", defaults: { amount: 0 } },
  saturation: { labelKey: "彩度", group: "色・光", defaults: { amount: 100 } },
  gamma: { labelKey: "ガンマ", group: "色・光", defaults: { amount: 100 } },
  hue: { labelKey: "色相", group: "色・光", defaults: { angle: 0 } },
  chromaKey: {
    labelKey: "クロマキー",
    group: "キー・輪郭",
    defaults: { red: 0, green: 100, blue: 0, threshold: 20, softness: 10 },
  },
  vignette: { labelKey: "ビネット", group: "色・光", defaults: { amount: 35, size: 65 } },
  pixelate: { labelKey: "ピクセル化", group: "基本", defaults: { size: 8 } },
  monochrome: { labelKey: "単色化", group: "色・光", defaults: { amount: 100, red: 100, green: 100, blue: 100 } },
  invert: { labelKey: "反転", group: "色・光", defaults: { amount: 100, alpha: 0 } },
  colorKey: {
    labelKey: "カラーキー",
    group: "キー・輪郭",
    defaults: { red: 0, green: 100, blue: 0, threshold: 20, softness: 10 },
  },
  luminanceKey: {
    labelKey: "ルミナンスキー",
    group: "キー・輪郭",
    defaults: { threshold: 50, softness: 10, invert: 0 },
  },
  colorRange: {
    labelKey: "特定色域変換",
    group: "色・光",
    defaults: {
      sourcered: 100,
      sourcegreen: 0,
      sourceblue: 0,
      targetred: 0,
      targetgreen: 0,
      targetblue: 100,
      tolerance: 20,
      softness: 10,
    },
  },
  colorShift: { labelKey: "色ずれ", group: "色・光", defaults: { amount: 4, angle: 0 } },
  gradient: {
    labelKey: "グラデーション",
    group: "色・光",
    defaults: {
      startred: 0,
      startgreen: 0,
      startblue: 0,
      endred: 100,
      endgreen: 100,
      endblue: 100,
      amount: 100,
      angle: 0,
      offset: 0,
    },
  },
  noise: { labelKey: "ノイズ", group: "色・光", defaults: { amount: 15, scale: 120, seed: 0, monochrome: 1 } },
  edge: { labelKey: "エッジ抽出", group: "キー・輪郭", defaults: { amount: 100, radius: 1, monochrome: 1 } },
  sharpen: { labelKey: "シャープ", group: "キー・輪郭", defaults: { amount: 50, radius: 1 } },
  blur: { labelKey: "ぼかし", group: "ぼかし・変形", defaults: { radius: 4, amount: 100 } },
  boundaryBlur: { labelKey: "境界ぼかし", group: "ぼかし・変形", defaults: { radius: 4, amount: 100 } },
  radialBlur: { labelKey: "放射ブラー", group: "ぼかし・変形", defaults: { amount: 12, centerX: 50, centerY: 50 } },
  directionalBlur: { labelKey: "方向ブラー", group: "ぼかし・変形", defaults: { radius: 8, angle: 0 } },
  lensBlur: { labelKey: "レンズブラー", group: "ぼかし・変形", defaults: { radius: 6 } },
  emission: {
    labelKey: "発光",
    group: "色・光",
    defaults: { amount: 100, radius: 3, threshold: 55, red: 100, green: 100, blue: 100 },
  },
  glow: {
    labelKey: "グロー",
    group: "色・光",
    defaults: { amount: 100, radius: 8, threshold: 55, red: 100, green: 100, blue: 100 },
  },
  outline: { labelKey: "縁取り", group: "キー・輪郭", defaults: { width: 2, opacity: 100, red: 0, green: 0, blue: 0 } },
  shadow: {
    labelKey: "シャドー",
    group: "キー・輪郭",
    defaults: { distance: 8, angle: 45, blur: 3, opacity: 60, red: 0, green: 0, blue: 0 },
  },
  wipe: { labelKey: "ワイプ", group: "基本", defaults: { progress: 50, angle: 0, softness: 2 } },
  displacement: {
    labelKey: "ディスプレイスメントマップ",
    group: "ぼかし・変形",
    defaults: { amount: 10, mapOffsetX: 0, mapOffsetY: 0 },
  },
} as const;
export type EffectKind = keyof typeof EFFECT_DEFINITIONS;
export type EffectParameters<K extends EffectKind> = K extends EffectKind
  ? { [P in keyof (typeof EFFECT_DEFINITIONS)[K]["defaults"]]: number }
  : never;
export type CatalogEffect<K extends EffectKind = EffectKind> = K extends EffectKind
  ? { id: string; kind: K; name: string; enabled: boolean; params: EffectParameters<K> & Record<string, number> }
  : never;
export const EFFECT_KINDS = Object.keys(EFFECT_DEFINITIONS) as EffectKind[];
export function isEffectKind(value: unknown): value is EffectKind {
  return typeof value === "string" && Object.hasOwn(EFFECT_DEFINITIONS, value);
}
export function effectDefaults<K extends EffectKind>(kind: K): EffectParameters<K> {
  return { ...EFFECT_DEFINITIONS[kind].defaults } as EffectParameters<K>;
}
export function createEffect<K extends EffectKind>(
  kind: K,
  translate: (key: string) => string,
  id = crypto.randomUUID(),
): CatalogEffect<K> {
  return {
    id,
    kind,
    name: translate(EFFECT_DEFINITIONS[kind].labelKey),
    enabled: true,
    params: effectDefaults(kind),
  } as CatalogEffect<K>;
}

/** Validate and complete parameters at import and edit boundaries. */
export function normalizeEffectParameters(kind: EffectKind, value: Record<string, unknown>) {
  const defaults = EFFECT_DEFINITIONS[kind].defaults;
  const params: Record<string, number> = { ...defaults };
  for (const [key, raw] of Object.entries(value)) {
    if (!Object.hasOwn(defaults, key) || typeof raw !== "number" || !Number.isFinite(raw))
      throw new Error(`Invalid ${kind} effect parameter: ${key}`);
    params[key] = raw;
  }
  return params;
}

export interface EffectParameterControl {
  labelKey: string;
  suffix?: string;
  min?: number;
  max?: number;
  step?: number;
}
const EFFECT_PARAMETER_CONTROLS: Partial<Record<EffectKind, Record<string, EffectParameterControl>>> = {
  transform: {
    x: {
      labelKey: "位置 X",
    },
    y: {
      labelKey: "Y",
    },
    scale: {
      labelKey: "拡大率",
      suffix: "%",
    },
    rotation: {
      labelKey: "回転",
      suffix: "°",
    },
  },
  meshDeform: {
    amount: {
      min: -200,
      max: 200,
      labelKey: "amount",
    },
    frequency: {
      labelKey: "周波数",
    },
    angle: {
      labelKey: "方向",
      suffix: "°",
    },
    phase: {
      labelKey: "位相",
      suffix: "°",
    },
  },
  brightness: {
    amount: {
      min: -100,
      max: 100,
      labelKey: "amount",
    },
  },
  contrast: {
    amount: {
      min: -100,
      max: 200,
      labelKey: "amount",
    },
  },
  saturation: {
    amount: {
      min: 0,
      max: 300,
      labelKey: "amount",
    },
  },
  gamma: {
    amount: {
      min: 10,
      max: 300,
      labelKey: "amount",
    },
  },
  hue: {
    angle: {
      min: -180,
      max: 180,
      labelKey: "angle",
    },
  },
  opacity: {
    amount: {
      min: 0,
      max: 100,
      labelKey: "amount",
    },
  },
  chromaKey: {
    threshold: {
      labelKey: "しきい値",
      suffix: "%",
    },
    softness: {
      labelKey: "ぼかし",
      suffix: "%",
    },
  },
  vignette: {
    amount: {
      labelKey: "量",
      suffix: "%",
    },
    size: {
      labelKey: "サイズ",
      suffix: "%",
    },
  },
  pixelate: {
    size: {
      labelKey: "セル数",
    },
  },
  monochrome: {
    amount: {
      labelKey: "量",
      suffix: "%",
    },
  },
  invert: {
    amount: {
      labelKey: "量",
      suffix: "%",
    },
  },
  colorKey: {
    threshold: {
      labelKey: "しきい値",
      suffix: "%",
    },
    softness: {
      labelKey: "ぼかし",
      suffix: "%",
    },
  },
  luminanceKey: {
    threshold: {
      labelKey: "しきい値",
      suffix: "%",
    },
    softness: {
      labelKey: "ぼかし",
      suffix: "%",
    },
  },
  colorRange: {
    tolerance: {
      labelKey: "許容範囲",
      suffix: "%",
    },
    softness: {
      labelKey: "ぼかし",
      suffix: "%",
    },
  },
  colorShift: {
    amount: {
      labelKey: "ずれ量",
      suffix: "%",
    },
    angle: {
      labelKey: "方向",
      suffix: "°",
    },
  },
  gradient: {
    amount: {
      labelKey: "量",
      suffix: "%",
    },
    angle: {
      labelKey: "角度",
      suffix: "°",
    },
    offset: {
      labelKey: "位置",
      suffix: "%",
    },
  },
  noise: {
    amount: {
      labelKey: "量",
      suffix: "%",
    },
    scale: {
      labelKey: "細かさ",
    },
    seed: {
      labelKey: "シード",
    },
  },
  edge: {
    amount: {
      labelKey: "強さ",
      suffix: "%",
    },
    radius: {
      labelKey: "幅",
      suffix: "px",
    },
  },
  sharpen: {
    amount: {
      labelKey: "強さ",
      suffix: "%",
    },
    radius: {
      labelKey: "半径",
      suffix: "px",
    },
  },
  blur: {
    radius: {
      labelKey: "半径",
      suffix: "px",
    },
    amount: {
      labelKey: "量",
      suffix: "%",
    },
  },
  boundaryBlur: {
    radius: {
      labelKey: "半径",
      suffix: "px",
    },
    amount: {
      labelKey: "量",
      suffix: "%",
    },
  },
  radialBlur: {
    amount: {
      labelKey: "量",
      suffix: "%",
    },
    centerX: {
      labelKey: "中心 X",
      suffix: "%",
    },
    centerY: {
      labelKey: "中心 Y",
      suffix: "%",
    },
  },
  directionalBlur: {
    radius: {
      labelKey: "半径",
      suffix: "px",
    },
    angle: {
      labelKey: "方向",
      suffix: "°",
    },
  },
  lensBlur: {
    radius: {
      labelKey: "半径",
      suffix: "px",
    },
  },
  emission: {
    amount: {
      labelKey: "強さ",
      suffix: "%",
    },
    radius: {
      labelKey: "半径",
      suffix: "px",
    },
    threshold: {
      labelKey: "しきい値",
      suffix: "%",
    },
  },
  glow: {
    amount: {
      labelKey: "強さ",
      suffix: "%",
    },
    radius: {
      labelKey: "半径",
      suffix: "px",
    },
    threshold: {
      labelKey: "しきい値",
      suffix: "%",
    },
  },
  outline: {
    width: {
      labelKey: "幅",
      suffix: "px",
    },
    opacity: {
      labelKey: "不透明度",
      suffix: "%",
    },
  },
  shadow: {
    distance: {
      labelKey: "距離",
      suffix: "px",
    },
    angle: {
      labelKey: "方向",
      suffix: "°",
    },
    blur: {
      labelKey: "ぼかし",
      suffix: "px",
    },
    opacity: {
      labelKey: "不透明度",
      suffix: "%",
    },
  },
  wipe: {
    progress: {
      labelKey: "進行",
      suffix: "%",
    },
    angle: {
      labelKey: "方向",
      suffix: "°",
    },
    softness: {
      labelKey: "ぼかし",
      suffix: "%",
    },
  },
  displacement: {
    amount: {
      labelKey: "変形量",
      suffix: "%",
    },
    mapOffsetX: {
      labelKey: "マップ X",
      suffix: "%",
    },
    mapOffsetY: {
      labelKey: "マップ Y",
      suffix: "%",
    },
  },
};
export function effectParameterControl(kind: EffectKind, key: string): EffectParameterControl {
  return EFFECT_PARAMETER_CONTROLS[kind]?.[key] ?? { labelKey: key };
}
