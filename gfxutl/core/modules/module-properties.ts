import type { ModuleContributionInfo, ModuleParameter } from "./module-types";

export type ModulePropertyValue =
  null | boolean | number | string | ModulePropertyValue[] | { [key: string]: ModulePropertyValue };
export type ModulePropertyValues = Record<string, ModulePropertyValue>;
export type ModulePropertyPath = readonly (string | number)[];
export interface ModuleProperty {
  type: "number" | "boolean" | "string" | "select" | "color" | "json" | "points2d" | "font" | "asset";
  label: string;
  default: ModulePropertyValue;
  /** Omit to store this property in the contribution's values dictionary. */
  path?: ModulePropertyPath;
  group?: string;
  ariaLabel?: string;
  control?: "slider" | "button";
  icon?: "bold" | "italic" | "underline" | "align-left" | "align-center" | "align-right";
  suffix?: string;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  multiline?: boolean;
  /** Rename the object from the first line when this text field is edited. */
  nameFromText?: boolean;
  options?: readonly { value: string | number; label: string }[];
  /** A color may bind three numeric channels, for existing RGB parameter stacks. */
  channels?: readonly [ModulePropertyPath, ModulePropertyPath, ModulePropertyPath];
  channelScale?: number;
  /** Numeric backing values also support legacy 0/1 switches. */
  trueValue?: boolean | number;
  falseValue?: boolean | number;
  visibleWhen?: readonly { path: ModulePropertyPath; equals: ModulePropertyValue }[];
}
export type ModuleProperties = Readonly<Record<string, ModuleProperty>>;

const unsafeKeys = new Set(["__proto__", "constructor", "prototype"]);
export function validatePropertyValue(value: unknown): asserts value is ModulePropertyValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (Array.isArray(value)) {
    for (const child of value) validatePropertyValue(child);
    return;
  }
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    for (const [key, child] of Object.entries(value)) {
      if (unsafeKeys.has(key)) throw new Error(`Invalid property key: ${key}`);
      validatePropertyValue(child);
    }
    return;
  }
  throw new Error("Module property values must be finite, serializable data");
}
function validatePath(path: unknown, write = true) {
  if (
    !Array.isArray(path) ||
    !path.length ||
    path.length > 12 ||
    path.some((part) =>
      typeof part === "string"
        ? !part || unsafeKeys.has(part)
        : typeof part !== "number" || !Number.isSafeInteger(part) || part < 0 || part > 4096,
    )
  )
    throw new Error("Invalid module property path");
  if (
    write &&
    ([
      "id",
      "kind",
      "module",
      "effects",
      "masks",
      "keyframes",
      "groupId",
      "parentId",
      "start",
      "duration",
      "offset",
    ].includes(String(path[0])) ||
      (path[0] === "geometry" && ["id", "kind", "module"].includes(String(path[1]))))
  )
    throw new Error("Module properties cannot replace object identity or timeline state");
}
export function validateModuleProperties(value: unknown): asserts value is ModuleProperties | undefined {
  if (value === undefined) return;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid module properties");
  for (const [key, raw] of Object.entries(value)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(key) || !raw || typeof raw !== "object" || Array.isArray(raw))
      throw new Error(`Invalid module property: ${key}`);
    const property = raw as ModuleProperty;
    if (
      !["number", "boolean", "string", "select", "color", "json", "points2d", "font", "asset"].includes(
        property.type,
      ) ||
      typeof property.label !== "string" ||
      !property.label.trim()
    )
      throw new Error(`Invalid module property type or label: ${key}`);
    validatePropertyValue(property.default);
    if (property.path !== undefined) {
      validatePath(property.path);
      if (property.path.at(-2) === "params" && typeof property.default !== "number")
        throw new Error("Numeric parameter bindings require numeric backing values");
    }
    for (const field of ["group", "ariaLabel", "suffix"] as const)
      if (property[field] !== undefined && typeof property[field] !== "string")
        throw new Error(`Invalid property ${field}`);
    if (property.control !== undefined && !["slider", "button"].includes(property.control))
      throw new Error("Invalid property control");
    for (const field of ["integer", "multiline", "nameFromText"] as const)
      if (property[field] !== undefined && typeof property[field] !== "boolean")
        throw new Error(`Invalid property ${field}`);
    for (const field of ["min", "max", "step", "channelScale"] as const)
      if (property[field] !== undefined && (typeof property[field] !== "number" || !Number.isFinite(property[field])))
        throw new Error(`Invalid property ${field}`);
    if (
      (property.min !== undefined && property.max !== undefined && property.min > property.max) ||
      (property.step !== undefined && property.step <= 0) ||
      (property.channelScale !== undefined && property.channelScale <= 0)
    )
      throw new Error("Invalid module property range");
    if (property.channels !== undefined) {
      if (!Array.isArray(property.channels) || property.channels.length !== 3 || property.type !== "color")
        throw new Error("Invalid color channels");
      property.channels.forEach((path) => validatePath(path));
    }
    if (property.visibleWhen !== undefined) {
      if (!Array.isArray(property.visibleWhen)) throw new Error("Invalid property condition");
      for (const condition of property.visibleWhen) {
        if (!condition || typeof condition !== "object") throw new Error("Invalid property condition");
        validatePath(condition.path, false);
        validatePropertyValue(condition.equals);
      }
    }
    if (property.type === "select") {
      if (
        !Array.isArray(property.options) ||
        !property.options.length ||
        property.options.some(
          (option) =>
            !option || typeof option.label !== "string" || !["string", "number"].includes(typeof option.value),
        )
      )
        throw new Error("Invalid property options");
      for (const option of property.options) validatePropertyValue(option.value);
      if (new Set(property.options.map((option) => String(option.value))).size !== property.options.length)
        throw new Error("Duplicate property options");
    }
    if (
      property.icon !== undefined &&
      !["bold", "italic", "underline", "align-left", "align-center", "align-right"].includes(property.icon)
    )
      throw new Error("Invalid property icon");
    if (
      property.control === "slider" &&
      (property.type !== "number" || property.min === undefined || property.max === undefined)
    )
      throw new Error("A slider must define its numeric range");
    if (property.control === "button" && property.type !== "boolean" && property.type !== "select")
      throw new Error("Invalid button property");
    for (const flag of [property.trueValue, property.falseValue])
      if (flag !== undefined && typeof flag !== "boolean" && !(typeof flag === "number" && Number.isFinite(flag)))
        throw new Error("Invalid checkbox backing value");
    normalizeModuleProperty(property, property.default);
  }
}

/** The host interprets this schema; it never infers controls from stored values. */
export function contributionProperties(info: ModuleContributionInfo, scope: "object" | "effect"): ModuleProperties {
  const base = scope === "object" ? ["geometry"] : [];
  if (info.properties)
    return Object.fromEntries(
      Object.entries(info.properties).map(([key, property]) => [
        key,
        { ...property, path: property.path ?? [...base, "values", key] },
      ]),
    );
  return Object.fromEntries(
    Object.entries(info.parameters ?? {}).map(([key, parameter]) => [
      key,
      {
        type: "number",
        label: parameter.label ?? key,
        default: parameter.default,
        min: parameter.min,
        max: parameter.max,
        step: parameter.step,
        path: [...base, "params", key],
      } satisfies ModuleProperty,
    ]),
  );
}
/** Numeric bindings use the module's declarations, including legacy RGB channels. */
export function numericPropertyParameters(info: ModuleContributionInfo): Record<string, ModuleParameter> {
  const parameters = { ...info.parameters };
  for (const property of Object.values(info.properties ?? {})) {
    if (property.channels) {
      property.channels.forEach((path, index) => {
        const key = path.at(-1);
        if (path.at(-2) === "params" && typeof key === "string")
          parameters[key] = {
            default: (((Number(property.default) >> (16 - index * 8)) & 255) * (property.channelScale ?? 100)) / 255,
          };
      });
    } else if (
      property.path?.at(-2) === "params" &&
      typeof property.path.at(-1) === "string" &&
      typeof property.default === "number"
    ) {
      parameters[String(property.path.at(-1))] = {
        default: property.default,
        label: property.label,
        min: property.min,
        max: property.max,
        step: property.step,
      };
    }
  }
  return parameters;
}
export function normalizeModuleProperty(property: ModuleProperty, value: unknown): ModulePropertyValue {
  validatePropertyValue(value);
  if (property.type === "number" || property.type === "color") {
    if (
      typeof value !== "number" ||
      (property.integer && !Number.isInteger(value)) ||
      (property.min !== undefined && value < property.min) ||
      (property.max !== undefined && value > property.max) ||
      (property.type === "color" && (!Number.isInteger(value) || value < 0 || value > 0xffffff))
    )
      throw new Error(`Invalid ${property.label}`);
  } else if (property.type === "boolean") {
    if (value !== (property.trueValue ?? true) && value !== (property.falseValue ?? false))
      throw new Error(`Invalid ${property.label}`);
  } else if (property.type === "string" || property.type === "font" || property.type === "asset") {
    if (typeof value !== "string") throw new Error(`Invalid ${property.label}`);
  } else if (property.type === "select") {
    if (!property.options?.some((option) => option.value === value)) throw new Error(`Invalid ${property.label}`);
  } else if (
    property.type === "points2d" &&
    (!Array.isArray(value) ||
      value.some(
        (point) =>
          !Array.isArray(point) || point.length !== 2 || point.some((coordinate) => typeof coordinate !== "number"),
      ))
  )
    throw new Error(`Invalid ${property.label}`);
  return structuredClone(value);
}
export function modulePropertyValues(
  info: ModuleContributionInfo,
  values: Record<string, unknown> = {},
): ModulePropertyValues {
  const properties = Object.fromEntries(
    Object.entries(info.properties ?? {}).filter(([, property]) => !property.path && !property.channels),
  );
  const result: ModulePropertyValues = Object.fromEntries(
    Object.entries(properties).map(([key, property]) => [key, structuredClone(property.default)]),
  );
  for (const [key, value] of Object.entries(values)) {
    if (!Object.hasOwn(properties, key)) throw new Error(`Unknown module property: ${key}`);
    result[key] = normalizeModuleProperty(properties[key], value);
  }
  return result;
}
export function propertyAt(data: unknown, path: ModulePropertyPath): unknown {
  let value = data;
  for (const part of path) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, part)) return undefined;
    value = (value as Record<string | number, unknown>)[part];
  }
  return value;
}
function setProperty<T>(data: T, path: ModulePropertyPath, value: ModulePropertyValue): T {
  const write = (current: unknown, index: number): unknown => {
    if (index === path.length) return structuredClone(value);
    const part = path[index];
    const copy: any = Array.isArray(current)
      ? [...current]
      : current && typeof current === "object"
        ? { ...current }
        : typeof part === "number"
          ? []
          : {};
    copy[part] = write(copy[part], index + 1);
    return copy;
  };
  return write(data, 0) as T;
}
export function readModuleProperty(data: unknown, property: ModuleProperty): ModulePropertyValue {
  if (property.channels) {
    const scale = property.channelScale ?? 100;
    const color = Number(property.default);
    return property.channels.reduce((value, path, index) => {
      const raw = propertyAt(data, path);
      const channel =
        typeof raw === "number"
          ? Math.round((Math.max(0, Math.min(scale, raw)) * 255) / scale)
          : (color >> (16 - index * 8)) & 255;
      return (value << 8) | channel;
    }, 0);
  }
  const value = propertyAt(data, property.path ?? []) ?? property.default;
  try {
    return normalizeModuleProperty(property, value);
  } catch {
    return structuredClone(property.default);
  }
}
export function updateModuleProperty<T>(data: T, property: ModuleProperty, value: unknown): T {
  const normalized = normalizeModuleProperty(property, value);
  let result = data;
  if (property.channels)
    property.channels.forEach((path, index) => {
      result = setProperty(
        result,
        path,
        (((Number(normalized) >> (16 - index * 8)) & 255) * (property.channelScale ?? 100)) / 255,
      );
    });
  else {
    if (!property.path) throw new Error("Module property has no storage path");
    result = setProperty(result, property.path, normalized);
  }
  if (property.nameFromText && typeof normalized === "string")
    result = setProperty(result, ["name"], normalized.split("\n")[0].slice(0, 36) || "Text");
  return result;
}
export function applyModulePropertyDefaults<T>(data: T, properties: ModuleProperties): T {
  let result = data;
  for (const property of Object.values(properties)) {
    if (property.visibleWhen?.some((condition) => propertyAt(result, condition.path) !== condition.equals)) continue;
    if (property.path && propertyAt(result, property.path) === undefined && !property.channels)
      result = updateModuleProperty(result, property, property.default);
  }
  return result;
}
