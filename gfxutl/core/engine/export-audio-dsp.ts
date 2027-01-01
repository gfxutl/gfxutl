import { DEFAULT_AUDIO_PROCESSING } from "../domain/audio-processing";

import { AudioSample } from "mediabunny";
import type { AudioProcessingSpec, RenderClip } from "../protocol/engine-protocol";

export interface ExportAudioCursor {
  clip: RenderClip;
  iterator: AsyncGenerator<AudioSample, void, unknown>;
  sample: AudioSample | null;
  planes: Float32Array[];
  outputStart: number;
  outputEnd: number;
  done: boolean;
  released?: boolean;
  dsp?: ExportAudioDspState;
  processedLeft: number;
  processedRight: number;
}

export interface ExportAudioDspState {
  spec: AudioProcessingSpec;
  delayLeft: Float32Array;
  delayRight: Float32Array;
  delayIndex: number;
  reverbLeft: Float32Array;
  reverbRight: Float32Array;
  reverbIndex: number;
  lowLeft: number;
  lowRight: number;
  highLeft: number;
  highRight: number;
  highPassLeft: number;
  highPassRight: number;
  previousLeft: number;
  previousRight: number;
  highBandLeft: number;
  highBandRight: number;
  highPassAlpha: number;
  lowPassAlpha: number;
  lowAlpha: number;
  highBandAlpha: number;
  lowGain: number;
  midGain: number;
  highGain: number;
  threshold: number;
  compressorGainLeft: number;
  compressorGainRight: number;
  compressorAttackCoefficient: number;
  compressorReleaseCoefficient: number;
  delayFrames: number;
  reverbFeedback: number;
  reverbMix: number;
  delayMix: number;
  dry: number;
}

export function processExportAudio(
  cursor: ExportAudioCursor,
  left: number,
  right: number,
  timelineTime: number,
  sampleRate: number,
) {
  if (cursor.clip.audioProcessing?.enabled === false) {
    cursor.processedLeft = left;
    cursor.processedRight = right;
    return;
  }
  if (!cursor.dsp) {
    const spec = { ...DEFAULT_AUDIO_PROCESSING, ...cursor.clip.audioProcessing };
    const dt = 1 / sampleRate;
    const reverbMix = Math.max(0, Math.min(1, spec.reverbMix / 100));
    const delayMix = Math.max(0, Math.min(1, spec.delayMix / 100));
    cursor.dsp = {
      spec,
      delayLeft: new Float32Array(sampleRate * 2),
      delayRight: new Float32Array(sampleRate * 2),
      delayIndex: 0,
      reverbLeft: new Float32Array(Math.max(1, Math.floor(sampleRate * 0.043))),
      reverbRight: new Float32Array(Math.max(1, Math.floor(sampleRate * 0.047))),
      reverbIndex: 0,
      lowLeft: 0,
      lowRight: 0,
      highLeft: 0,
      highRight: 0,
      highPassLeft: 0,
      highPassRight: 0,
      previousLeft: 0,
      previousRight: 0,
      highBandLeft: 0,
      highBandRight: 0,
      highPassAlpha: 1 / (1 + 2 * Math.PI * Math.max(10, spec.lowCutHz) * dt),
      lowPassAlpha: 1 - Math.exp(-2 * Math.PI * Math.min(22_000, Math.max(20, spec.highCutHz)) * dt),
      lowAlpha: 1 - Math.exp(-2 * Math.PI * 250 * dt),
      highBandAlpha: 1 - Math.exp(-2 * Math.PI * Math.max(500, spec.midFrequencyHz * 2) * dt),
      lowGain: 10 ** (spec.lowShelfDb / 20),
      midGain: 10 ** (spec.midPeakDb / 20),
      highGain: 10 ** (spec.highShelfDb / 20),
      threshold: 10 ** (spec.compressorThresholdDb / 20),
      compressorGainLeft: 1,
      compressorGainRight: 1,
      compressorAttackCoefficient: Math.exp(-1 / Math.max(1, spec.compressorAttack * sampleRate)),
      compressorReleaseCoefficient: Math.exp(-1 / Math.max(1, spec.compressorRelease * sampleRate)),
      delayFrames: Math.max(1, Math.min(sampleRate * 2 - 1, Math.floor(spec.delayTime * sampleRate))),
      reverbFeedback: Math.max(0.15, Math.min(0.92, 1 - 0.12 / Math.max(0.1, spec.reverbDecay))),
      reverbMix,
      delayMix,
      dry: 1 - Math.max(reverbMix, delayMix) * 0.35,
    };
  }
  const dsp = cursor.dsp;
  const spec = dsp.spec;
  dsp.highPassLeft = dsp.highPassAlpha * (dsp.highPassLeft + left - dsp.previousLeft);
  dsp.highPassRight = dsp.highPassAlpha * (dsp.highPassRight + right - dsp.previousRight);
  dsp.previousLeft = left;
  dsp.previousRight = right;
  left = dsp.highPassLeft;
  right = dsp.highPassRight;
  dsp.highLeft += (left - dsp.highLeft) * dsp.lowPassAlpha;
  dsp.highRight += (right - dsp.highRight) * dsp.lowPassAlpha;
  left = dsp.highLeft;
  right = dsp.highRight;
  dsp.lowLeft += (left - dsp.lowLeft) * dsp.lowAlpha;
  dsp.lowRight += (right - dsp.lowRight) * dsp.lowAlpha;
  dsp.highBandLeft += (left - dsp.highBandLeft) * dsp.highBandAlpha;
  dsp.highBandRight += (right - dsp.highBandRight) * dsp.highBandAlpha;
  left =
    dsp.lowLeft * dsp.lowGain +
    (dsp.highBandLeft - dsp.lowLeft) * dsp.midGain +
    (left - dsp.highBandLeft) * dsp.highGain;
  right =
    dsp.lowRight * dsp.lowGain +
    (dsp.highBandRight - dsp.lowRight) * dsp.midGain +
    (right - dsp.highBandRight) * dsp.highGain;
  const compressedLeft = compressorTargetGain(left, dsp.threshold, spec.compressorRatio);
  const compressedRight = compressorTargetGain(right, dsp.threshold, spec.compressorRatio);
  dsp.compressorGainLeft = smoothCompressorGain(dsp.compressorGainLeft, compressedLeft, dsp);
  dsp.compressorGainRight = smoothCompressorGain(dsp.compressorGainRight, compressedRight, dsp);
  left *= dsp.compressorGainLeft;
  right *= dsp.compressorGainRight;
  const delayRead = (dsp.delayIndex - dsp.delayFrames + dsp.delayLeft.length) % dsp.delayLeft.length;
  const delayedLeft = dsp.delayLeft[delayRead];
  const delayedRight = dsp.delayRight[delayRead];
  dsp.delayLeft[dsp.delayIndex] = left + delayedLeft * Math.max(0, Math.min(0.92, spec.delayFeedback));
  dsp.delayRight[dsp.delayIndex] = right + delayedRight * Math.max(0, Math.min(0.92, spec.delayFeedback));
  dsp.delayIndex = (dsp.delayIndex + 1) % dsp.delayLeft.length;
  const reverbLeft = dsp.reverbLeft[dsp.reverbIndex % dsp.reverbLeft.length];
  const reverbRight = dsp.reverbRight[dsp.reverbIndex % dsp.reverbRight.length];
  dsp.reverbLeft[dsp.reverbIndex % dsp.reverbLeft.length] = left + reverbRight * dsp.reverbFeedback;
  dsp.reverbRight[dsp.reverbIndex % dsp.reverbRight.length] = right + reverbLeft * dsp.reverbFeedback;
  dsp.reverbIndex++;
  const localTime = Math.max(0, timelineTime - cursor.clip.start);
  const remaining = Math.max(0, cursor.clip.duration - localTime);
  const envelope =
    (spec.fadeIn > 0 ? Math.min(1, localTime / spec.fadeIn) : 1) *
    (spec.fadeOut > 0 ? Math.min(1, remaining / spec.fadeOut) : 1);
  cursor.processedLeft = (left * dsp.dry + delayedLeft * dsp.delayMix + reverbLeft * dsp.reverbMix) * envelope;
  cursor.processedRight = (right * dsp.dry + delayedRight * dsp.delayMix + reverbRight * dsp.reverbMix) * envelope;
}

export function compressorTargetGain(sample: number, threshold: number, ratio: number) {
  const amplitude = Math.abs(sample);
  if (ratio <= 1 || amplitude <= threshold || amplitude === 0) return 1;
  return (threshold + (amplitude - threshold) / ratio) / amplitude;
}

export function smoothCompressorGain(current: number, target: number, dsp: ExportAudioDspState) {
  const coefficient = target < current ? dsp.compressorAttackCoefficient : dsp.compressorReleaseCoefficient;
  return target + coefficient * (current - target);
}

export async function advanceExportAudioCursor(cursor: ExportAudioCursor, sourceTime: number) {
  while (!cursor.done && (!cursor.sample || sourceTime >= cursor.sample.timestamp + cursor.sample.duration)) {
    cursor.sample?.close();
    const next = await cursor.iterator.next();
    cursor.sample = next.done ? null : next.value;
    cursor.done = Boolean(next.done);
    cursor.planes = [];
    if (cursor.sample) {
      for (let channel = 0; channel < cursor.sample.numberOfChannels; channel++) {
        const plane = new Float32Array(
          cursor.sample.allocationSize({ planeIndex: channel, format: "f32-planar" }) / Float32Array.BYTES_PER_ELEMENT,
        );
        cursor.sample.copyTo(plane, { planeIndex: channel, format: "f32-planar" });
        cursor.planes.push(plane);
      }
    }
  }
}
