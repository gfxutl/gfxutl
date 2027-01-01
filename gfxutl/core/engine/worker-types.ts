import * as THREE from "three/webgpu";

import { AudioSampleSink, Input, type VideoSample, VideoSampleSink } from "mediabunny";
import type { RenderClip } from "../protocol/engine-protocol";

import { SequentialSampleCursor } from "./sequential-sample-cursor";

export interface PreviewAccessUnit {
  data: Uint8Array;
  timestamp: number;
  duration: number;
  codedWidth: number;
  codedHeight: number;
  fps: number;
  revision: number;
}

export interface MediaRuntime {
  input: Input;
  initInput?: Input;
  videoSink?: VideoSampleSink;
  audioSink?: AudioSampleSink;
  duration: number;
  width?: number;
  height?: number;
  codec?: string;
  hasAudio: boolean;
}

export interface VideoSurface {
  assetId: string;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicNodeMaterial>;
  texture: THREE.VideoFrameTexture;
  frame: VideoFrame | null;
  timestamp: number;
  requestedTime: number;
  aspect: number;
  effectSignature: string;
  cropSignature: string;
  playbackCursor?: SequentialSampleCursor<VideoSample>;
}

export interface ImageRuntime {
  fullResolution: boolean;
  bitmap: ImageBitmap;
  bitmapFlipY: boolean;
  sourceTexture?: THREE.Texture;
  textures: Map<string, THREE.Texture>;
  width: number;
  height: number;
  codec: string;
}

export interface ModelRuntime {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
  boneNames: string[];
  duration: number;
}

export interface ModelBoneRuntime {
  bone: THREE.Bone;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
}

export interface ModelSurface {
  assetId: string;
  root: THREE.Group;
  model: THREE.Group;
  mixer?: THREE.AnimationMixer;
  actions: Map<string, THREE.AnimationAction>;
  animationSignature: string;
  duration: number;
  bones: Map<string, ModelBoneRuntime>;
  objects: THREE.Object3D[];
  materials: Array<THREE.Material & { color?: THREE.Color }>;
  deformGeometries: ModelDeformGeometry[];
  deformSignature: string;
  appearanceClip?: RenderClip;
}

export interface ModelDeformGeometry {
  geometry: THREE.BufferGeometry;
  position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
  basePositions: Float32Array;
}

export interface ParticleSurface {
  root: THREE.Points;
  material: THREE.PointsNodeMaterial;
  signature: string;
  gpu: boolean;
  positions: THREE.BufferAttribute | THREE.StorageBufferAttribute;
  timeNode?: any;
  computeNode?: any;
}

export interface ImageSurface {
  assetId: string;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicNodeMaterial>;
  texture: THREE.Texture;
  aspect: number;
  effectSignature: string;
  cropSignature: string;
}

export interface CachedPreviewSurface {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  texture: THREE.VideoFrameTexture;
  frame: VideoFrame | null;
}

export interface RenderFrameIndex {
  clips: RenderClip[];
  residentClips: RenderClip[];
  activeClips: RenderClip[];
  videoIds: Set<string>;
  imageIds: Set<string>;
  modelIds: Set<string>;
  particleIds: Set<string>;
  sceneObjectIds: Set<string>;
}
