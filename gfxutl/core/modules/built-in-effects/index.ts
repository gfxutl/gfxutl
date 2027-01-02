import transform from "./transform";
import meshDeform from "./mesh-deform";
import brightness from "./brightness";
import tint from "./tint";
import opacity from "./opacity";
import contrast from "./contrast";
import saturation from "./saturation";
import gamma from "./gamma";
import hue from "./hue";
import chromaKey from "./chroma-key";
import vignette from "./vignette";
import pixelate from "./pixelate";
import monochrome from "./monochrome";
import invert from "./invert";
import colorKey from "./color-key";
import luminanceKey from "./luminance-key";
import colorRange from "./color-range";
import colorShift from "./color-shift";
import gradient from "./gradient";
import noise from "./noise";
import edge from "./edge";
import sharpen from "./sharpen";
import blur from "./blur";
import boundaryBlur from "./boundary-blur";
import radialBlur from "./radial-blur";
import directionalBlur from "./directional-blur";
import lensBlur from "./lens-blur";
import emission from "./emission";
import glow from "./glow";
import outline from "./outline";
import shadow from "./shadow";
import wipe from "./wipe";
import displacement from "./displacement";

export const BUILT_IN_EFFECT_PROPERTIES = {
  transform,
  meshDeform,
  brightness,
  tint,
  opacity,
  contrast,
  saturation,
  gamma,
  hue,
  chromaKey,
  vignette,
  pixelate,
  monochrome,
  invert,
  colorKey,
  luminanceKey,
  colorRange,
  colorShift,
  gradient,
  noise,
  edge,
  sharpen,
  blur,
  boundaryBlur,
  radialBlur,
  directionalBlur,
  lensBlur,
  emission,
  glow,
  outline,
  shadow,
  wipe,
  displacement,
} as const;
