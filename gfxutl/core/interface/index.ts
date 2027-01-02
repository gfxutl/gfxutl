export type { EditorController } from "./editor-controller";
export { EditorProvider } from "./editor-provider";
export { shallowEqual, useEditor } from "./use-editor";
export type * from "../domain/editor-types";
export type * from "../plugins/plugin-types";
export {
  timelineClipHeight,
  timelineGroupHeight,
  timelineGroupDescendants,
  TIMELINE_CLIP_HEIGHT,
  MIN_GROUP_HEIGHT,
} from "./timeline-groups";
export {
  clampTimelineVerticalZoom,
  clampTimelineZoom,
  MAX_TIMELINE_VERTICAL_ZOOM,
  MAX_TIMELINE_ZOOM,
  MIN_TIMELINE_VERTICAL_ZOOM,
  MIN_TIMELINE_ZOOM,
} from "./timeline-zoom";
export { findTimelinePlayheadAlignment } from "./timeline-playhead-alignment";
export {
  AUDIO_WAVEFORM_VERSION,
  accumulateAudioWaveformPeaks,
  audioWaveformPeakCount,
  clipWaveformPeaks,
} from "../domain/audio-waveform";
export {
  MAX_TEXT_LETTER_SPACING,
  MIN_TEXT_LETTER_SPACING,
  clampTextLetterSpacing,
  textKeyframePropertyOptions,
  textLetterSpacingDistance,
} from "../domain/text-spacing";
export { shouldHandleEditorHistoryShortcut } from "./editor-history-shortcut";

export type * from "../modules/module-types";
