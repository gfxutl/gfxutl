import { BUILT_IN_EFFECT_PROPERTIES } from "../modules/built-in-effects";

/** Compatibility catalog: property ownership belongs to the individual effect modules. */
export const EFFECT_DEFINITIONS = BUILT_IN_EFFECT_PROPERTIES;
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
export function effectParameterControl(kind: EffectKind, key: string): EffectParameterControl {
  const property = Object.values(EFFECT_DEFINITIONS[kind].properties).find(
    (property) => property.path?.[0] === "params" && property.path?.[1] === key,
  );
  return property
    ? { labelKey: property.label, suffix: property.suffix, min: property.min, max: property.max, step: property.step }
    : { labelKey: key };
}
