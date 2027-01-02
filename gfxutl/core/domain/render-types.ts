import type { ModulePropertyValues } from "../modules/module-properties";
import type { ModuleReference } from "../modules/module-types";
import type { EffectKind, CatalogEffect } from "./effect-catalog";

import type { FontVariationSettings } from "../fonts/font-variation";

export interface ExportSettings {
  format: "mp4" | "mov" | "cmaf" | "webm";
  videoCodec: "avc" | "hevc" | "vp8" | "vp9" | "av1";
  audioCodec: "aac" | "opus" | "vorbis" | "none";
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  audioBitrate: number;
  filename: string;
  startTime: number;
  endTime: number;
}

export type GeometryKind =
  | "module"
  | "box"
  | "capsule"
  | "circle"
  | "cone"
  | "cylinder"
  | "dodecahedron"
  | "icosahedron"
  | "octahedron"
  | "plane"
  | "ring"
  | "sphere"
  | "tetrahedron"
  | "torus"
  | "torusKnot"
  | "lathe"
  | "shape"
  | "extrude"
  | "tube"
  | "polyhedron"
  | "instancedBuffer"
  | "edges"
  | "wireframe"
  | "buffer"
  | "text"
  | "text2d";

export type MaterialKind = "basic" | "lambert" | "phong" | "standard" | "physical" | "toon" | "normal";
export type BlendMode = "normal" | "add" | "multiply" | "subtract" | "none";
export type ToneMappingKind = "none" | "linear" | "reinhard" | "cineon" | "aces" | "agx" | "neutral";
export type LightKind = "ambient" | "hemisphere" | "directional" | "point" | "spot" | "rectArea";
export type TextAlignment = "left" | "center" | "right";

export interface GeometrySpec {
  id: string;
  kind: GeometryKind;
  module?: ModuleReference;
  params?: Record<string, number>;
  values?: ModulePropertyValues;
  args?: number[];
  points2D?: Array<[number, number]>;
  holes?: Array<Array<[number, number]>>;
  points3D?: Array<[number, number, number]>;
  vertices?: number[];
  indices?: number[];
  normals?: number[];
  uvs?: number[];
  uv1s?: number[];
  colors?: number[];
  tangents?: number[];
  customAttributes?: Record<string, { itemSize: number; values: number[] }>;
  groups?: Array<{ start: number; count: number; materialIndex: number }>;
  drawRange?: { start: number; count: number };
  text?: string;
  fontId?: string;
  fontFamily?: string;
  fontVariations?: FontVariationSettings;
  size?: number;
  /** Additional distance between glyphs, as a percentage of size. */
  letterSpacing?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  textAlign?: TextAlignment;
  depth?: number;
  color?: number;
  outlineColor?: number;
  /** 2D Text outline width in output pixels. */
  outlineWidth?: number;
  /** Raster density used by Canvas-backed geometry, measured in output pixels per world unit. */
  rasterPixelsPerUnit?: number;
  curveSegments?: number;
  bevelEnabled?: boolean;
  bevelThickness?: number;
  bevelSize?: number;
  bevelSegments?: number;
  /** Seconds between adjacent glyph animation phases in GfxTextGeometry. */
  glyphStagger?: number;
  source?: Omit<GeometrySpec, "id">;
}

export interface SceneMaterialSpec {
  kind?: MaterialKind;
  color?: number;
  emissive?: number;
  emissiveIntensity?: number;
  roughness?: number;
  metalness?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  transmission?: number;
  thickness?: number;
  ior?: number;
  sheen?: number;
  shininess?: number;
  wireframe?: boolean;
  flatShading?: boolean;
  opacity?: number;
  side?: "front" | "back" | "double";
  depthTest?: boolean;
  depthWrite?: boolean;
  transparent?: boolean;
  blending?: BlendMode;
  alphaTest?: number;
  mapAssetId?: string;
  normalMapAssetId?: string;
  roughnessMapAssetId?: string;
  metalnessMapAssetId?: string;
  emissiveMapAssetId?: string;
  alphaMapAssetId?: string;
  aoMapAssetId?: string;
  effects?: ClipEffect[];
  masks?: ClipMask[];
  pointSize?: number;
  sizeAttenuation?: boolean;
  outlineColor?: number;
  outlineWidth?: number;
}

export interface SceneObjectSpec {
  id: string;
  geometry: GeometrySpec;
  material?: SceneMaterialSpec;
  transform?: {
    position?: [number, number, number];
    rotation?: [number, number, number];
    quaternion?: [number, number, number, number];
    scale?: [number, number, number];
  };
  renderOrder?: number;
  visible?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  layer?: number;
  parentId?: string;
  instances?: Array<{
    position: [number, number, number];
    rotation?: [number, number, number];
    scale?: [number, number, number];
  }>;
  primitive?: "mesh" | "points" | "line" | "sprite";
}

export type ClipEffectKind = EffectKind | "module";

export interface FilterRegion {
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  aspect: number;
}

export type ClipEffect<K extends ClipEffectKind = ClipEffectKind> = (K extends EffectKind
  ? CatalogEffect<K>
  : {
      id: string;
      kind: "module";
      name: string;
      enabled: boolean;
      module: ModuleReference;
      params: Record<string, number>;
      values?: ModulePropertyValues;
    }) & {
  /** Worker-evaluated screen-space bounds when this effect comes from a filter object. */
  filterRegion?: FilterRegion;
};

/** Non-destructive, per-video color correction evaluated before the effect stack. */
export interface ColorGradingSpec {
  enabled: boolean;
  exposure: number;
  temperature: number;
  tint: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  saturation: number;
  vibrance: number;
  hue: number;
  fade: number;
  liftRed: number;
  liftGreen: number;
  liftBlue: number;
  gammaRed: number;
  gammaGreen: number;
  gammaBlue: number;
  gainRed: number;
  gainGreen: number;
  gainBlue: number;
}

export interface AudioProcessingSpec {
  enabled: boolean;
  fadeIn: number;
  fadeOut: number;
  lowCutHz: number;
  highCutHz: number;
  lowShelfDb: number;
  midPeakDb: number;
  midFrequencyHz: number;
  highShelfDb: number;
  compressorThresholdDb: number;
  compressorRatio: number;
  compressorAttack: number;
  compressorRelease: number;
  reverbMix: number;
  reverbDecay: number;
  delayMix: number;
  delayTime: number;
  delayFeedback: number;
}

export interface ClipMask {
  id: string;
  name: string;
  enabled: boolean;
  shape: "rectangle" | "ellipse" | "roundedRectangle" | "diamond" | "star";
  mode: "add" | "subtract" | "intersect";
  inverted: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  feather: number;
  opacity: number;
  rotation?: number;
  roundness?: number;
  sourceAssetId?: string;
  sourceChannel?: "alpha" | "luminance";
}

export type KeyframeProperty =
  | "positionX"
  | "positionY"
  | "positionZ"
  | "scale"
  | "scaleX"
  | "scaleY"
  | "rotation"
  | "rotationX"
  | "rotationY"
  | "opacity"
  | "cropLeft"
  | "cropRight"
  | "cropTop"
  | "cropBottom"
  | "volume"
  | "pan"
  | "speed"
  | "fontSize"
  | "letterSpacing"
  | "textDepth"
  | "textOutlineWidth"
  | "instanceCount"
  | "instanceSpacing"
  | `material.${"color" | "emissive" | "emissiveIntensity" | "roughness" | "metalness" | "clearcoat" | "clearcoatRoughness" | "transmission" | "thickness" | "ior" | "sheen" | "shininess" | "opacity" | "alphaTest" | "pointSize"}`
  | `particleSystem.${"count" | "size" | "spread" | "speed" | "color"}`
  | `animation.${string}.${"weight" | "timeScale" | "offset"}`
  | `bone.${string}.${"position" | "rotation" | "scale"}.${0 | 1 | 2}`
  | `colorGrading.${Exclude<keyof ColorGradingSpec, "enabled">}`
  | `mask.${string}.${"x" | "y" | "width" | "height" | "feather" | "opacity" | "rotation" | "roundness"}`
  | `effect.${string}.${string}`;
export interface ClipKeyframe {
  id: string;
  property: KeyframeProperty | "";
  time: number;
  value: number;
  interpolation: "step" | "linear" | "smooth" | "bezier";
  easing?: { x1: number; y1: number; x2: number; y2: number };
}

export interface SceneKeyframe {
  id: string;
  property: string;
  time: number;
  value: number;
  interpolation: ClipKeyframe["interpolation"];
  easing?: ClipKeyframe["easing"];
}

export interface ParticleSystemSpec {
  count: number;
  size: number;
  spread: number;
  speed: number;
  color: number;
}

export interface ModelAnimationLayerSpec {
  id: string;
  animation: string;
  enabled: boolean;
  weight: number;
  timeScale: number;
  offset: number;
  loop: "once" | "repeat" | "pingpong";
  additive: boolean;
}

export interface ModelBonePoseSpec {
  /** Local-space translation added after animation evaluation. */
  position: [number, number, number];
  /** Local-space Euler rotation offset in degrees. */
  rotation: [number, number, number];
  /** Local-space scale multiplier. */
  scale: [number, number, number];
}

export interface CameraSettings {
  id: string;
  name: string;
  projection: "orthographic" | "perspective";
  position: [number, number, number];
  target: [number, number, number];
  near: number;
  far: number;
  fov: number;
  zoom: number;
  orthographicHeight: number;
}

export type PreviewView = "camera" | "inspector";
export type TransformHandleKind = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "rotation";
export type CameraHandleKind = "translate-x" | "translate-y" | "translate-z" | "rotate-x" | "rotate-y" | "rotate-z";
export interface CameraHandleTransform {
  position: [number, number, number];
  target: [number, number, number];
}
/** Screen coordinates normalized to the preview canvas, with a top-left origin. */
export interface PreviewScreenBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface PreviewTextCaretLocation {
  clipId: string;
  offset: number;
  position?: { x: number; y: number };
}
export interface PreviewPickResult {
  clipId?: string;
  handle?: TransformHandleKind;
  camera?: boolean;
  cameraHandle?: CameraHandleKind;
  textBounds?: PreviewScreenBounds;
  textCaretOffset?: number;
}

export interface RendererSettings {
  occlusionCulling?: boolean;
  adaptivePreview?: boolean;
  previewScale: number;
  toneMapping: ToneMappingKind;
  exposure: number;
  outputBuffer: "uint8" | "float16";
  antialias: boolean;
  samples: number;
  shadows: boolean;
  shadowType: "basic" | "pcf" | "pcfSoft" | "vsm";
  transparentBackground: boolean;
  postProcessing: boolean;
  fxaa: boolean;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  gtaoEnabled?: boolean;
  gtaoRadius?: number;
  gtaoThickness?: number;
  gtaoScale?: number;
  gtaoSamples?: number;
  depthOfFieldEnabled?: boolean;
  depthOfFieldFocusDistance?: number;
  depthOfFieldFocalLength?: number;
  depthOfFieldBokehScale?: number;
  motionBlurEnabled?: boolean;
  motionBlurSamples?: number;
}

export interface BackgroundSettings {
  color: number;
  alpha: number;
  fogEnabled: boolean;
  fogColor: number;
  fogNear: number;
  fogFar: number;
  backgroundAssetId?: string;
  environmentAssetId?: string;
  environmentIntensity: number;
  environmentRotation: number;
  backgroundBlurriness: number;
}

export interface LightSpec {
  id: string;
  kind: LightKind;
  color: number;
  groundColor?: number;
  intensity: number;
  position: [number, number, number];
  target?: [number, number, number];
  distance?: number;
  decay?: number;
  angle?: number;
  penumbra?: number;
  width?: number;
  height?: number;
  castShadow?: boolean;
}

export interface SceneSettings {
  background: BackgroundSettings;
  /** Currently edited camera; retained for backwards-compatible projects. */
  camera: CameraSettings;
  cameras?: CameraSettings[];
  cameraCuts?: Array<{ id: string; time: number; cameraId: string }>;
  renderer: RendererSettings;
  lights: LightSpec[];
  keyframes?: SceneKeyframe[];
}

/** Value-level delta used for the high-frequency UI -> renderer path. */
export interface SceneSettingsPatch {
  background?: Partial<BackgroundSettings>;
  camera?: Partial<CameraSettings>;
  cameras?: CameraSettings[];
  cameraCuts?: Array<{ id: string; time: number; cameraId: string }> | null;
  renderer?: Partial<RendererSettings>;
  lights?: LightSpec[];
  /** null removes all scene keyframes; omission leaves them unchanged. */
  keyframes?: SceneKeyframe[] | null;
}

export interface RendererStats {
  calls: number;
  triangles: number;
  lines: number;
  points: number;
  geometries: number;
  textures: number;
  /** CPU submission time; excludes GPU completion. */
  frameMs: number;
  preview?: {
    samples: number;
    p95Ms: number;
    queueMs: number;
    sceneMs: number;
    decodeMs: number;
    pluginMs: number;
    submitMs: number;
    cacheHitRate: number;
    skippedFrames: number;
    lastFrame: number;
    scale: number;
    gpuMs?: number;
  };
}

export interface RenderClip {
  id: string;
  assetId?: string;
  start: number;
  duration: number;
  offset: number;
  positionX: number;
  positionY: number;
  positionZ: number;
  scale: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  rotationX: number;
  rotationY: number;
  visible: boolean;
  layer: number;
  parentId?: string;
  opacity: number;
  transitionIn: number;
  transitionOut: number;
  volume: number;
  pan: number;
  speed: number;
  audioProcessing?: AudioProcessingSpec;
  cropLeft: number;
  cropRight: number;
  cropTop: number;
  cropBottom: number;
  effects: ClipEffect[];
  colorGrading: ColorGradingSpec;
  /** User-defined inspector stack order. Pixel operations are evaluated in this order. */
  propertyActionOrder?: Array<
    "transform" | "sceneGraph" | "keyframes" | "crop" | "colorGrading" | "effects" | "masks" | "audio" | "speed"
  >;
  /** Timeline filters at or in front of this clip, ordered by increasing Z. */
  filterStack: RenderFilter[];
  masks: ClipMask[];
  keyframes: ClipKeyframe[];
  particleSystem?: ParticleSystemSpec;
  modelAnimation?: string;
  modelAnimationLayers?: ModelAnimationLayerSpec[];
  modelBonePoses?: Record<string, ModelBonePoseSpec>;
  instanceCount: number;
  instanceSpacing: number;
  sceneObject?: SceneObjectSpec;
  renderOrder: number;
}

export interface RenderFilter {
  id: string;
  start: number;
  duration: number;
  enabled: boolean;
  positionX: number;
  positionY: number;
  positionZ: number;
  scale: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  opacity: number;
  compositionAspect: number;
  effects: ClipEffect[];
  keyframes: ClipKeyframe[];
}

export interface TimelinePatch {
  revision: number;
  upserts: RenderClip[];
  removes: string[];
}

export interface TimelineSnapshot {
  revision: number;
  clips: RenderClip[];
}

export interface MediaFileSource {
  name: string;
  type: string;
  size: number;
  lastModified: number;
}

export interface SourceIoProfile {
  backend: "media-buffer" | "blob-source";
  bytesRead: number;
  readOperations: number;
  largestRead: number;
}

export interface MediaReadGraphNode {
  assetId: string;
  size: number;
  active: boolean;
  priority: number;
  occurrences: number;
}

export interface MediaReadGraphEdge {
  fromAssetId: string;
  toAssetId: string;
  timelineTime: number;
}

export interface SvgMeshSpec {
  positions: number[];
  indices?: number[];
  color: number;
  opacity: number;
  renderOrder: number;
}

export interface SvgAssetSpec {
  width: number;
  height: number;
  meshes: SvgMeshSpec[];
}

/** Timeline-derived file-use graph consumed by the renderer's media buffer. */
export interface MediaReadGraph {
  revision: number;
  roots: string[];
  nodes: MediaReadGraphNode[];
  edges: MediaReadGraphEdge[];
}
