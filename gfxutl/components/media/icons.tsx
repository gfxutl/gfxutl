import {
  Cube16Regular as Box,
  DocumentImage16Regular as FileImage,
  Image16Regular as Image,
  SoundWaveCircle16Regular as AudioLines,
  TextFont16Regular as TextFont,
  VideoClip16Regular as FileVideo,
} from "@fluentui/react-icons";

import { Document16Regular as File } from "@fluentui/react-icons";

import type { MediaAsset } from "../../core/interface";

import { isImportImageName } from "../../core/interface/media-format";
import { supportedExtension, isGfxText, extensionLabel } from "./explorer-model";
export const KindIcon = ({ kind }: { kind: MediaAsset["kind"] }) =>
  kind === "audio" ? <AudioLines /> : kind === "image" ? <Image /> : kind === "model" ? <Box /> : <FileVideo />;

export function FileKindIcon({ name, asset }: { name: string; asset?: MediaAsset }) {
  if (asset) return <KindIcon kind={asset.kind} />;
  if (isGfxText(name)) return <TextFont />;
  const extension = extensionLabel(name).toLowerCase();
  if (isImportImageName(name)) return <FileImage />;
  if (["wav", "mp3", "aac", "flac"].includes(extension)) return <AudioLines />;
  if (extension === "glb") return <Box />;
  return supportedExtension(extension) ? <FileVideo /> : <File />;
}
