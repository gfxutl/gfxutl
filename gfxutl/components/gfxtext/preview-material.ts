import * as THREE from "three";
import type { GfxTextDocument } from "../../core/domain/gfxtext-document";

export type GfxTextPreviewMaterial =
  THREE.MeshBasicMaterial | THREE.MeshPhongMaterial | THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;

export function createGfxTextPreviewMaterial(
  document: GfxTextDocument,
  texture: THREE.Texture | undefined,
): GfxTextPreviewMaterial {
  const common = {
    color: document.textColor,
    map: texture ?? null,
    opacity: document.material.opacity,
    transparent: document.material.opacity < 1,
    wireframe: document.material.wireframe,
    depthTest: true,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  };
  switch (document.material.type) {
    case "basic":
      return new THREE.MeshBasicMaterial(common);
    case "phong":
      return new THREE.MeshPhongMaterial({
        ...common,
        emissive: document.material.emissive,
        emissiveIntensity: document.material.emissiveIntensity,
        flatShading: document.material.flatShading,
        shininess: document.material.shininess,
      });
    case "physical":
      return new THREE.MeshPhysicalMaterial({
        ...common,
        clearcoat: document.material.clearcoat,
        clearcoatRoughness: document.material.clearcoatRoughness,
        emissive: document.material.emissive,
        emissiveIntensity: document.material.emissiveIntensity,
        flatShading: document.material.flatShading,
        metalness: document.material.metalness,
        roughness: document.material.roughness,
      });
    default:
      return new THREE.MeshStandardMaterial({
        ...common,
        emissive: document.material.emissive,
        emissiveIntensity: document.material.emissiveIntensity,
        flatShading: document.material.flatShading,
        metalness: document.material.metalness,
        roughness: document.material.roughness,
      });
  }
}

/** Color and material edits reuse the existing mesh, geometry, and shader program. */
export function updateGfxTextPreviewMaterial(
  current: GfxTextPreviewMaterial,
  document: GfxTextDocument,
  texture: THREE.Texture | undefined,
): GfxTextPreviewMaterial {
  const expectedType = {
    basic: "MeshBasicMaterial",
    phong: "MeshPhongMaterial",
    standard: "MeshStandardMaterial",
    physical: "MeshPhysicalMaterial",
  }[document.material.type];
  if (current.type !== expectedType) {
    const replacement = createGfxTextPreviewMaterial(document, texture);
    current.dispose();
    return replacement;
  }
  const transparent = document.material.opacity < 1;
  const map = texture ?? null;
  let needsUpdate =
    current.transparent !== transparent ||
    Boolean(current.map) !== Boolean(map) ||
    current.wireframe !== document.material.wireframe;
  current.color.set(document.textColor);
  current.map = map;
  current.opacity = document.material.opacity;
  current.transparent = transparent;
  current.wireframe = document.material.wireframe;
  if ("emissive" in current) {
    current.emissive.set(document.material.emissive);
    current.emissiveIntensity = document.material.emissiveIntensity;
    needsUpdate ||= current.flatShading !== document.material.flatShading;
    current.flatShading = document.material.flatShading;
  }
  if ("shininess" in current) current.shininess = document.material.shininess;
  if ("roughness" in current) {
    current.roughness = document.material.roughness;
    current.metalness = document.material.metalness;
  }
  if ("clearcoat" in current) {
    needsUpdate ||= current.clearcoat > 0 !== document.material.clearcoat > 0;
    current.clearcoat = document.material.clearcoat;
    current.clearcoatRoughness = document.material.clearcoatRoughness;
  }
  if (needsUpdate) current.needsUpdate = true;
  return current;
}
