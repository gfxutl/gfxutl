import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { fontVariationWeight } from "../../../fonts/font-variation";
import { text2DOutlinePixels, textLetterSpacingDistance } from "../../../domain/text-spacing";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";
import { textCaretLayout, textLineLayout } from "../../../engine/text-caret-layout";

const FONT_PIXELS = 128;
const LINE_HEIGHT = 1.2;
const MAX_CANVAS_SIDE = 4_096;

type CanvasSurface = HTMLCanvasElement | OffscreenCanvas;
type CanvasContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function createCanvas(width: number, height: number): CanvasSurface {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function contextFor(canvas: CanvasSurface) {
  const context = canvas.getContext("2d", { willReadFrequently: true }) as CanvasContext | null;
  if (!context) throw new Error("Canvas 2D is unavailable for 2D Text");
  return context;
}

function canvasFont(fontPixels: number, spec: GeometrySpec) {
  const family = (spec.fontId ? `GfxUtl Canvas ${spec.fontId}` : spec.fontFamily || "sans-serif").replace(/["\\]/g, "");
  const baseWeight = fontVariationWeight(spec.fontVariations);
  const weight = spec.bold ? Math.max(700, baseWeight ?? 400) : (baseWeight ?? "normal");
  return `${spec.italic ? "italic" : "normal"} ${weight} ${fontPixels}px "${family}", sans-serif`;
}

function drawLine(
  context: CanvasContext,
  line: string,
  left: number,
  y: number,
  letterSpacingPixels: number,
  outlinePixels: number,
  fontPixels: number,
  underline: boolean,
) {
  context.save();
  context.textAlign = "left";
  if (Math.abs(letterSpacingPixels) < 0.001) {
    if (outlinePixels > 0) context.strokeText(line, left, y);
    context.fillText(line, left, y);
  } else {
    let prefix = "";
    [...line].forEach((character, index) => {
      const x = left + context.measureText(prefix).width + index * letterSpacingPixels;
      if (outlinePixels > 0) context.strokeText(character, x, y);
      context.fillText(character, x, y);
      prefix += character;
    });
  }
  if (underline && line.length) {
    const width = Math.max(
      0,
      context.measureText(line).width + Math.max(0, [...line].length - 1) * letterSpacingPixels,
    );
    const top = y + fontPixels * 0.4;
    const thickness = Math.max(1, fontPixels / 16);
    if (outlinePixels > 0) context.strokeRect(left, top, width, thickness);
    context.fillRect(left, top, width, thickness);
  }
  context.restore();
}

/**
 * Rasterizes text with Canvas 2D and maps that transparent bitmap onto a plane.
 * The texture lives with the cached geometry so identical 2D titles share it.
 */
function createCanvasTextGeometry(spec: GeometrySpec) {
  const text = spec.text ?? "Text";
  const size = Math.max(0.001, spec.size ?? 1.2);
  const fontPixels = Math.max(
    16,
    Math.ceil(spec.rasterPixelsPerUnit === undefined ? FONT_PIXELS : size * spec.rasterPixelsPerUnit),
  );
  const idealLetterSpacingPixels = textLetterSpacingDistance(fontPixels, spec.letterSpacing);
  const idealOutlinePixels = text2DOutlinePixels(spec.outlineWidth);
  const idealPadding = Math.max(2, Math.ceil(idealOutlinePixels + fontPixels * (spec.italic ? 0.25 : 0.08)));
  const probe = createCanvas(1, 1);
  const probeContext = contextFor(probe);
  probeContext.font = canvasFont(fontPixels, spec);
  const lines = textLineLayout(
    text,
    (line) => probeContext.measureText(line).width,
    idealLetterSpacingPixels,
    spec.textAlign,
  );
  const contentWidth = Math.max(1, ...lines.map((line) => line.width));
  const idealLinePixels = fontPixels * LINE_HEIGHT;
  const idealWidth = contentWidth + idealPadding * 2;
  const idealHeight = lines.length * idealLinePixels + idealPadding * 2;
  const rasterScale = Math.min(1, MAX_CANVAS_SIDE / idealWidth, MAX_CANVAS_SIDE / idealHeight);
  const outlinePixels = idealOutlinePixels * rasterScale;
  const letterSpacingPixels = idealLetterSpacingPixels * rasterScale;
  const padding = idealPadding * rasterScale;
  const linePixels = idealLinePixels * rasterScale;
  const width = Math.max(1, Math.ceil(idealWidth * rasterScale));
  const height = Math.max(1, Math.ceil(idealHeight * rasterScale));
  const canvas = createCanvas(width, height);
  const context = contextFor(canvas);
  context.clearRect(0, 0, width, height);
  context.font = canvasFont(fontPixels * rasterScale, spec);
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineJoin = "round";
  context.miterLimit = 2;
  // Green stores fill coverage and red stores outline coverage. The palette is
  // applied by GPU uniforms, so choosing a color never rasterizes text again.
  context.fillStyle = "#00ff00";
  context.strokeStyle = "#ff0000";
  context.lineWidth = outlinePixels * 2;
  lines.forEach((line, index) => {
    const left = width / 2 + line.left * rasterScale;
    const y = padding + linePixels * (index + 0.5);
    drawLine(
      context,
      line.text,
      left,
      y,
      letterSpacingPixels,
      outlinePixels,
      fontPixels * rasterScale,
      spec.underline ?? false,
    );
  });

  const texture = new THREE.CanvasTexture(canvas as HTMLCanvasElement);
  texture.colorSpace = THREE.NoColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;

  const geometry = new THREE.PlaneGeometry((idealWidth / fontPixels) * size, (idealHeight / fontPixels) * size, 32, 16);
  Object.defineProperty(geometry, "type", { value: "GfxCanvasTextGeometry", configurable: true });
  const caretPositions = textCaretLayout(
    text,
    size,
    LINE_HEIGHT,
    (value) => (probeContext.measureText(value).width / fontPixels) * size,
    textLetterSpacingDistance(size, spec.letterSpacing),
    spec.textAlign,
  );
  geometry.userData.gfxCanvasText = {
    text,
    width,
    height,
    lineCount: lines.length,
    rasterScale,
    fontPixels,
    letterSpacing: spec.letterSpacing ?? 0,
    rasterPixelsPerUnit: spec.rasterPixelsPerUnit,
    fontFamily: spec.fontFamily ?? "sans-serif",
    caretPositions,
    caretHeight: size * LINE_HEIGHT,
    caretColor: spec.color ?? 0x202020,
  };
  geometry.userData.gfxCanvasTextTexture = texture;
  geometry.addEventListener("dispose", () => texture.dispose());
  return geometry;
}

export class Text2DObject extends BuiltInObject {
  static readonly objectKind = "text2d" as const;
  static createGeometry(spec: GeometrySpec) {
    return createCanvasTextGeometry(spec);
  }

  constructor(geometry: THREE.BufferGeometry, material?: THREE.Material | THREE.Material[]) {
    super(geometry, material);
    const texture = geometry.userData.gfxCanvasTextTexture as THREE.Texture | undefined;
    for (const item of Array.isArray(this.material) ? this.material : [this.material]) {
      item.userData.gfxObjectMap = texture;
      item.userData.gfxTextColorMask = true;
      if ("map" in item) (item as THREE.Material & { map: THREE.Texture | null }).map = texture ?? null;
      item.needsUpdate = true;
    }
    this.userData.gfxTextMode = "2d";
  }
}

export default defineBuiltInObjectModule(Text2DObject, properties);
