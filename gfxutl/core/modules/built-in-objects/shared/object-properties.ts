import type { GeometryKind } from "../../../domain/render-types";
import type { ModuleProperties } from "../../module-properties";

export interface BuiltInObjectProperties {
  id: Exclude<GeometryKind, "module">;
  name: string;
  properties: ModuleProperties;
}

/** Shared material support is composed by object modules, not chosen by the inspector. */
export function defineObjectProperties(
  id: BuiltInObjectProperties["id"],
  name: string,
  properties: ModuleProperties,
): BuiltInObjectProperties {
  return { id, name, properties: { ...properties, ...materialProperties(id === "shape") } };
}
function materialProperties(flat: boolean): ModuleProperties {
  const object = [{ path: ["kind"], equals: "object" }] as const;
  const physical = [...object, { path: ["material", "kind"], equals: "physical" }] as const;
  const fields = {
    primitive: {
      type: "select",
      label: "描画方式",
      default: "mesh",
      path: ["primitive"],
      options: ["mesh", "points", "line", "sprite"].map((value, i) => ({
        value,
        label: ["Mesh", "Points", "LineSegments", "Sprite"][i],
      })),
    },
    materialKind: {
      type: "select",
      label: "材質",
      ariaLabel: "マテリアル種類",
      default: flat ? "basic" : "standard",
      path: ["material", "kind"],
      options: ["basic", "lambert", "phong", "standard", "physical", "toon", "normal"].map((value) => ({
        value,
        label: value,
      })),
    },
    color: { type: "color", label: "色", ariaLabel: "オブジェクト色", default: 0x3d73a0, path: ["material", "color"] },
    emissive: { type: "color", label: "発光", default: 0, path: ["material", "emissive"] },
    emissiveIntensity: { type: "number", label: "発光強度", default: 1, path: ["material", "emissiveIntensity"] },
    roughness: { type: "number", label: "粗さ", default: 0.55, path: ["material", "roughness"] },
    metalness: { type: "number", label: "金属度", default: 0.08, path: ["material", "metalness"] },
    pointSize: {
      type: "number",
      label: "点サイズ",
      default: 0.08,
      min: 0.001,
      path: ["material", "pointSize"],
      visibleWhen: [...object, { path: ["primitive"], equals: "points" }],
    },
    sizeAttenuation: {
      type: "boolean",
      label: "距離減衰",
      default: true,
      path: ["material", "sizeAttenuation"],
      visibleWhen: [...object, { path: ["primitive"], equals: "points" }],
    },
    shininess: {
      type: "number",
      label: "光沢",
      default: 30,
      path: ["material", "shininess"],
      visibleWhen: [...object, { path: ["material", "kind"], equals: "phong" }],
    },
    clearcoat: {
      type: "number",
      label: "クリアコート",
      default: 0,
      path: ["material", "clearcoat"],
      visibleWhen: physical,
    },
    transmission: {
      type: "number",
      label: "透過",
      default: 0,
      path: ["material", "transmission"],
      visibleWhen: physical,
    },
    ior: { type: "number", label: "IOR", default: 1.5, path: ["material", "ior"], visibleWhen: physical },
    thickness: { type: "number", label: "厚み", default: 0, path: ["material", "thickness"], visibleWhen: physical },
    castShadow: { type: "boolean", label: "影を落とす", default: !flat, path: ["castShadow"] },
    receiveShadow: { type: "boolean", label: "影を受ける", default: !flat, path: ["receiveShadow"] },
    side: {
      type: "select",
      label: "面",
      default: "double",
      path: ["material", "side"],
      options: ["front", "back", "double"].map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) })),
    },
    blending: {
      type: "select",
      label: "ブレンド",
      default: "normal",
      path: ["material", "blending"],
      options: ["normal", "add", "multiply", "subtract", "none"].map((value) => ({
        value,
        label: value[0].toUpperCase() + value.slice(1),
      })),
    },
    wireframe: { type: "boolean", label: "Wireframe", default: false, path: ["material", "wireframe"] },
    flatShading: { type: "boolean", label: "Flat", default: false, path: ["material", "flatShading"] },
    depthTest: { type: "boolean", label: "Depth test", default: true, path: ["material", "depthTest"] },
    depthWrite: { type: "boolean", label: "Depth write", default: true, path: ["material", "depthWrite"] },
    alphaTest: { type: "number", label: "Alpha test", default: 0, path: ["material", "alphaTest"] },
    instanceCount: {
      type: "number",
      label: "個数",
      default: 1,
      min: 1,
      max: 1000,
      integer: true,
      path: ["instanceCount"],
      group: "インスタンス",
    },
    instanceSpacing: { type: "number", label: "間隔", default: 2.5, path: ["instanceSpacing"], group: "インスタンス" },
  } satisfies ModuleProperties;
  const result: Record<string, ModuleProperties[string]> = Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, { group: "材質", visibleWhen: object, ...value }]),
  );
  for (const [field, label] of [
    ["mapAssetId", "Base Color"],
    ["normalMapAssetId", "Normal"],
    ["roughnessMapAssetId", "Roughness"],
    ["metalnessMapAssetId", "Metalness"],
    ["emissiveMapAssetId", "Emissive"],
    ["alphaMapAssetId", "Alpha"],
    ["aoMapAssetId", "AO"],
  ])
    result[field] = {
      type: "asset",
      label,
      default: "",
      path: ["material", field],
      group: "PBRテクスチャ",
      visibleWhen: object,
    };
  return result;
}
