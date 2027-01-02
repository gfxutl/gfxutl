import { processExportAudio, advanceExportAudioCursor } from "./export-audio-dsp";
import { evaluateClipsAtTime, evaluateClipAtTime, evaluateSceneSettingsAtTime } from "./timeline-evaluation";
import { playbackSpeed, clipSourceTime } from "../domain/clip-source-time";
import * as THREE from "../rendering/three-library";
import {
  abs,
  cos,
  distance,
  float,
  Fn,
  hue,
  instanceIndex,
  length,
  luminance,
  max,
  min,
  positionLocal,
  pow,
  saturation,
  sin,
  smoothstep,
  storage,
  texture as textureNode,
  textureSize,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  vertexIndex,
} from "three/tsl";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import {
  ALL_FORMATS,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  StreamTarget,
  CanvasSource,
  CmafOutputFormat,
  Input,
  MovOutputFormat,
  Mp4OutputFormat,
  Output,
  Quality,
  VideoSampleSink,
  WebMOutputFormat,
} from "mediabunny";

import { ExportWriteBridge } from "./export-write-bridge";
import { MEDIA_READ_CACHE_BYTES } from "./resource-memory";
import { collectExportAssetIds } from "../domain/export-resources";
import { decodeRasterImage, fitImageSize } from "./image-resolution";
import { OwnedResources } from "./owned-resources";
import { DecodedPreviewQueue } from "./decoded-preview-queue";
import { GpuFrameRetirement, submittedGpuWork } from "./gpu-frame-retirement";
import { AdaptivePreviewQuality, PreviewPerformance } from "./preview-performance";
import { RamPreviewCache } from "./ram-preview-cache";
import {
  createRenderPipeline,
  renderPipelineSettingsSignature,
  shadowTypeFrom,
  ThreeRendererCore,
  toneMappingFrom,
} from "./three-renderer-core";
import { ThreeSceneCore } from "./three-scene-core";
import { registerLocalFont, registerLocalFontVariation, releaseLocalFonts } from "./three-geometry-factory";
import { MediaBuffer } from "./media-buffer";
import { RendererPluginRuntime } from "./renderer-plugin-runtime";
import { ThreeCameraHandles } from "./three-camera-handles";
import { ThreeTransformHandles } from "./three-transform-handles";
import { combineSvgMeshParts } from "./svg-painter-order";
import { matchPreviewLayerMask } from "./editor-layers";
import { createFilterRegionNodeCache } from "./filter-region-nodes";
import { isNeutralClipEffect, isNeutralColorGrading } from "./effect-optimization";
import { clipTransitionGain } from "../domain/sequencer-state";
import { AsyncMessageLane } from "./async-message-lane";
import { accumulateAudioWaveformPeaks, audioWaveformPeakCount } from "../domain/audio-waveform";
import { croppedPlaneGeometry } from "../protocol/preview-crop";
import { applyClipEffectNodes, clipEffectChangesAlpha, setEffectResolutionLimit } from "./clip-effect-nodes";
import { applyClipMaskNodes } from "./clip-mask-nodes";
import { resolveVisualOpacity, updateVisualOpacityControl } from "./visual-opacity";
import { SequentialSampleCursor } from "./sequential-sample-cursor";
import { enableExternalVideoTextures } from "./external-video-textures";
import { PresentedPreviewFrame } from "./presented-preview-frame";
import { previewTextBounds } from "./preview-text-bounds";
import { ThreeTextCaret } from "./three-text-caret";
import { previewTextCaretOffset } from "./preview-text-caret";
import { EffectColorBindings, isShaderEffect, maskStructure, shaderEffectStructure } from "./effect-color-bindings";
export const workerDefaults = {
  processExportAudio,
  advanceExportAudioCursor,
  evaluateClipsAtTime,
  evaluateClipAtTime,
  evaluateSceneSettingsAtTime,
  playbackSpeed,
  clipSourceTime,
  THREE,
  abs,
  cos,
  distance,
  float,
  Fn,
  hue,
  instanceIndex,
  length,
  luminance,
  max,
  min,
  positionLocal,
  pow,
  saturation,
  sin,
  smoothstep,
  storage,
  textureNode,
  textureSize,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  vertexIndex,
  GLTFLoader,
  RGBELoader,
  EXRLoader,
  cloneSkinned,
  ALL_FORMATS,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  StreamTarget,
  CanvasSource,
  CmafOutputFormat,
  Input,
  MovOutputFormat,
  Mp4OutputFormat,
  Output,
  Quality,
  VideoSampleSink,
  WebMOutputFormat,
  ExportWriteBridge,
  MEDIA_READ_CACHE_BYTES,
  collectExportAssetIds,
  decodeRasterImage,
  fitImageSize,
  OwnedResources,
  DecodedPreviewQueue,
  GpuFrameRetirement,
  submittedGpuWork,
  AdaptivePreviewQuality,
  PreviewPerformance,
  RamPreviewCache,
  createRenderPipeline,
  renderPipelineSettingsSignature,
  shadowTypeFrom,
  ThreeRendererCore,
  toneMappingFrom,
  ThreeSceneCore,
  registerLocalFont,
  registerLocalFontVariation,
  releaseLocalFonts,
  MediaBuffer,
  RendererPluginRuntime,
  ThreeCameraHandles,
  ThreeTransformHandles,
  combineSvgMeshParts,
  matchPreviewLayerMask,
  createFilterRegionNodeCache,
  isNeutralClipEffect,
  isNeutralColorGrading,
  clipTransitionGain,
  AsyncMessageLane,
  accumulateAudioWaveformPeaks,
  audioWaveformPeakCount,
  croppedPlaneGeometry,
  applyClipEffectNodes,
  clipEffectChangesAlpha,
  setEffectResolutionLimit,
  applyClipMaskNodes,
  resolveVisualOpacity,
  updateVisualOpacityControl,
  SequentialSampleCursor,
  enableExternalVideoTextures,
  PresentedPreviewFrame,
  previewTextBounds,
  ThreeTextCaret,
  previewTextCaretOffset,
  EffectColorBindings,
  isShaderEffect,
  maskStructure,
  shaderEffectStructure,
};
