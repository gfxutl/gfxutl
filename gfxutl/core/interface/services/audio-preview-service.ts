import { clipHasAudio } from "../../domain/clip-audio";
import { evaluateClipNumber } from "../../domain/keyframe-interpolation";
import { playbackSpeed, clipSourceTime } from "../../domain/clip-source-time";

import { ByteLru } from "../../byte-lru";

import type { EditorState, TimelineClip } from "../../domain/editor-types";

import { EngineClient } from "../engine-client";

import { resolveAudioProcessing } from "../../domain/audio-processing";

import { translateCurrent as t } from "../../i18n/locale";
import { clipTransitionGain } from "../../domain/sequencer-state";

const MiB = 1024 * 1024;
interface Host {
  getState(): EditorState;
  engine: EngineClient;
  update(patch: Partial<EditorState>): void;
  notify(message: string): void;
}
interface PreviewAudioVoice {
  token: number;
  sources: Set<AudioBufferSourceNode>;
  input: GainNode;
  gain: GainNode;
  panner?: StereoPannerNode;
  highPass: BiquadFilterNode;
  lowPass: BiquadFilterNode;
  lowShelf: BiquadFilterNode;
  midPeak: BiquadFilterNode;
  highShelf: BiquadFilterNode;
  compressor: DynamicsCompressorNode;
  dry: GainNode;
  reverbWet: GainNode;
  delay: DelayNode;
  delayWet: GainNode;
  delayFeedback: GainNode;
  nodes: AudioNode[];
}

export class AudioPreviewService {
  constructor(private host: Host) {}
  audioContext: AudioContext | null = null;

  audioPreparationTimer = 0;

  audioPreparationGeneration = 0;

  audioVoices = new Map<string, PreviewAudioVoice>();

  audioPreviewToken = 0;

  audioVoiceRequests = new Map<string, { signature: string }>();

  reverbImpulses = new ByteLru<string, AudioBuffer>(8 * MiB, 8);

  stopAudioVoice(clipId: string) {
    this.audioVoiceRequests.delete(clipId);
    const voice = this.audioVoices.get(clipId);
    if (!voice) return;
    for (const source of voice.sources) {
      try {
        source.stop();
      } catch {
        /* Already stopped. */
      }
    }
    voice.sources.clear();
    for (const node of voice.nodes) node.disconnect();
    this.audioVoices.delete(clipId);
  }

  stopAudioPreview() {
    this.audioPreviewToken++;
    for (const id of this.audioVoiceRequests.keys()) this.stopAudioVoice(id);
    for (const id of this.audioVoices.keys()) this.stopAudioVoice(id);
    if (this.host.getState().playingAudioObjects !== 0) this.host.update({ playingAudioObjects: 0 });
  }

  syncAudioPlayback(shouldPlay = this.host.getState().playing, force = false) {
    if (!shouldPlay) {
      this.stopAudioPreview();
      return;
    }
    if (force) this.stopAudioPreview();
    const audioSolo = this.host
      .getState()
      .clips.some((clip) => clip.solo && clipHasAudio(clip, this.host.getState().assets));
    const active = this.host.getState().clips.filter((clip) => {
      if (clip.muted || (audioSolo && !clip.solo)) return false;
      if (
        !clip.assetId ||
        this.host.getState().currentTime < clip.start ||
        this.host.getState().currentTime >= clip.start + clip.duration
      )
        return false;
      const asset = this.host.getState().assets.find((item) => item.id === clip.assetId);
      return asset?.kind === "audio" || asset?.hasAudio === true;
    });
    const ids = new Set(active.map((clip) => clip.id));
    for (const id of this.audioVoiceRequests.keys()) if (!ids.has(id)) this.stopAudioVoice(id);
    for (const clip of active) {
      const processing = resolveAudioProcessing(clip.audioProcessing);
      const signature = JSON.stringify([
        clip.assetId,
        clip.start,
        clip.duration,
        clip.offset,
        clip.speed,
        this.host.getState().settings.audioChannels,
        processing.enabled,
        processing.reverbMix > 0,
        processing.reverbDecay,
      ]);
      if (this.audioVoiceRequests.get(clip.id)?.signature !== signature) {
        this.stopAudioVoice(clip.id);
        this.audioVoiceRequests.set(clip.id, { signature });
        void this.scheduleAudioPreview(clip, this.audioPreviewToken);
      } else this.applyAudioMix(clip, this.audioVoices.get(clip.id));
    }
    if (this.host.getState().playingAudioObjects !== active.length)
      this.host.update({ playingAudioObjects: active.length });
  }

  applyAudioMix(clip: TimelineClip, voice?: PreviewAudioVoice) {
    if (!voice || voice.token !== this.audioPreviewToken) return;
    const volume = evaluateClipNumber(clip, "volume", this.host.getState().currentTime, clip.volume ?? 0);
    const pan = evaluateClipNumber(clip, "pan", this.host.getState().currentTime, clip.pan ?? 0);
    const speed = playbackSpeed(evaluateClipNumber(clip, "speed", this.host.getState().currentTime, clip.speed ?? 100));
    const processing = resolveAudioProcessing(clip.audioProcessing);
    const enabled = processing.enabled;
    const localTime = Math.max(0, this.host.getState().currentTime - clip.start);
    const remaining = Math.max(0, clip.duration - localTime);
    const fadeIn = enabled && processing.fadeIn > 0 ? Math.min(1, localTime / processing.fadeIn) : 1;
    const fadeOut = enabled && processing.fadeOut > 0 ? Math.min(1, remaining / processing.fadeOut) : 1;
    const transition = clipTransitionGain(clip, localTime);
    voice.gain.gain.value =
      clip.muted || volume <= -60 ? 0 : Math.max(0, Math.min(4, 10 ** (volume / 20) * fadeIn * fadeOut * transition));
    if (voice.panner) voice.panner.pan.value = Math.max(-1, Math.min(1, pan / 100));
    voice.highPass.frequency.value = enabled ? Math.max(10, processing.lowCutHz) : 10;
    voice.lowPass.frequency.value = enabled ? Math.max(20, processing.highCutHz) : 22_000;
    voice.lowShelf.gain.value = enabled ? processing.lowShelfDb : 0;
    voice.midPeak.frequency.value = Math.max(40, processing.midFrequencyHz);
    voice.midPeak.gain.value = enabled ? processing.midPeakDb : 0;
    voice.highShelf.gain.value = enabled ? processing.highShelfDb : 0;
    voice.compressor.threshold.value = enabled ? processing.compressorThresholdDb : 0;
    voice.compressor.ratio.value = enabled ? Math.max(1, processing.compressorRatio) : 1;
    voice.compressor.attack.value = Math.max(0, processing.compressorAttack);
    voice.compressor.release.value = Math.max(0.01, processing.compressorRelease);
    const reverbMix = enabled ? Math.max(0, Math.min(1, processing.reverbMix / 100)) : 0;
    const delayMix = enabled ? Math.max(0, Math.min(1, processing.delayMix / 100)) : 0;
    voice.dry.gain.value = 1 - Math.max(reverbMix, delayMix) * 0.35;
    voice.reverbWet.gain.value = reverbMix;
    voice.delayWet.gain.value = delayMix;
    voice.delay.delayTime.value = Math.max(0, Math.min(2, processing.delayTime));
    voice.delayFeedback.gain.value = Math.max(0, Math.min(0.92, processing.delayFeedback));
    for (const source of voice.sources) source.playbackRate.value = speed;
  }

  scheduleAudioPreparation() {
    window.clearTimeout(this.audioPreparationTimer);
    const generation = ++this.audioPreparationGeneration;
    // One pass over two nearby voices; do not repeatedly regenerate entries
    // that a small LRU cannot retain together.
    const candidates = this.host
      .getState()
      .clips.filter((clip) => {
        const p = resolveAudioProcessing(clip.audioProcessing);
        return (
          clip.assetId &&
          !clip.muted &&
          clip.start <= this.host.getState().currentTime + 5 &&
          clip.start + clip.duration > this.host.getState().currentTime &&
          p.enabled &&
          p.reverbMix > 0
        );
      })
      .slice(0, 2);
    let next = 0;
    const prepare = () => {
      if (
        generation !== this.audioPreparationGeneration ||
        this.host.getState().playing ||
        typeof AudioContext === "undefined"
      )
        return;
      const clip = candidates[next++];
      if (!clip) return;
      try {
        const context = (this.audioContext ??= new AudioContext({ latencyHint: "interactive" }));
        const decay = resolveAudioProcessing(clip.audioProcessing).reverbDecay;
        if (context.sampleRate * Math.max(0.1, Math.min(8, decay)) * 8 <= this.reverbImpulses.maxBytes)
          this.createReverbImpulse(context, decay);
      } catch {
        /* Optional preparation retries on the next edit or playback. */
      }
      if (next < candidates.length) this.audioPreparationTimer = window.setTimeout(prepare, 200);
    };
    this.audioPreparationTimer = window.setTimeout(prepare, 200);
  }

  createReverbImpulse(context: AudioContext, decay: number) {
    const seconds = Math.max(0.1, Math.min(8, decay));
    const key = `${context.sampleRate}:${seconds}`;
    const cached = this.reverbImpulses.get(key);
    if (cached) return cached;
    const length = Math.max(1, Math.floor(context.sampleRate * seconds));
    const impulse = context.createBuffer(2, length, context.sampleRate);
    for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
      const data = impulse.getChannelData(channel);
      let noise = 0x9e3779b9 ^ channel;
      for (let index = 0; index < length; index++) {
        noise = Math.imul(noise ^ (noise >>> 16), 0x21f0aaad);
        noise = Math.imul(noise ^ (noise >>> 15), 0x735a2d97);
        noise ^= noise >>> 15;
        data[index] = ((noise >>> 0) / 0x80000000 - 1) * (1 - index / length) ** 2.4;
      }
    }
    this.reverbImpulses.set(key, impulse, length * 2 * Float32Array.BYTES_PER_ELEMENT);
    return impulse;
  }

  async scheduleAudioPreview(clip: TimelineClip, token: number) {
    if (!clip.assetId) return;
    const request = this.audioVoiceRequests.get(clip.id);
    const isCurrent = () =>
      token === this.audioPreviewToken &&
      this.host.getState().playing &&
      this.audioVoiceRequests.get(clip.id) === request;
    const context = (this.audioContext ??= new AudioContext({ latencyHint: "interactive" }));
    await context.resume();
    if (!isCurrent()) return;
    const speed = playbackSpeed(evaluateClipNumber(clip, "speed", this.host.getState().currentTime, clip.speed ?? 100));
    const mediaStart = clipSourceTime({ ...clip, speed: speed * 100 }, this.host.getState().currentTime);
    const mediaEnd = mediaStart + Math.max(0, clip.start + clip.duration - this.host.getState().currentTime) * speed;
    const contextStart = context.currentTime + 0.04;
    const processing = resolveAudioProcessing(clip.audioProcessing);
    const input = context.createGain();
    const highPass = context.createBiquadFilter();
    highPass.type = "highpass";
    const lowPass = context.createBiquadFilter();
    lowPass.type = "lowpass";
    const lowShelf = context.createBiquadFilter();
    lowShelf.type = "lowshelf";
    lowShelf.frequency.value = 180;
    const midPeak = context.createBiquadFilter();
    midPeak.type = "peaking";
    midPeak.Q.value = 0.8;
    const highShelf = context.createBiquadFilter();
    highShelf.type = "highshelf";
    highShelf.frequency.value = 4_500;
    const compressor = context.createDynamicsCompressor();
    compressor.knee.value = 0;
    const dry = context.createGain();
    const convolver = processing.enabled && processing.reverbMix > 0 ? context.createConvolver() : undefined;
    if (convolver) convolver.buffer = this.createReverbImpulse(context, processing.reverbDecay);
    const reverbWet = context.createGain();
    const delay = context.createDelay(2);
    const delayWet = context.createGain();
    const delayFeedback = context.createGain();
    const gain = context.createGain();
    const panner = this.host.getState().settings.audioChannels === "stereo" ? context.createStereoPanner() : undefined;
    input.connect(highPass).connect(lowPass).connect(lowShelf).connect(midPeak).connect(highShelf).connect(compressor);
    compressor.connect(dry).connect(gain);
    if (convolver) compressor.connect(convolver).connect(reverbWet).connect(gain);
    compressor.connect(delay).connect(delayWet).connect(gain);
    delay.connect(delayFeedback).connect(delay);
    if (panner) gain.connect(panner).connect(context.destination);
    else gain.connect(context.destination);
    const nodes: AudioNode[] = [
      input,
      highPass,
      lowPass,
      lowShelf,
      midPeak,
      highShelf,
      compressor,
      dry,
      ...(convolver ? [convolver] : []),
      reverbWet,
      delay,
      delayWet,
      delayFeedback,
      gain,
      ...(panner ? [panner] : []),
    ];
    const voice: PreviewAudioVoice = {
      token,
      sources: new Set(),
      input,
      gain,
      panner,
      highPass,
      lowPass,
      lowShelf,
      midPeak,
      highShelf,
      compressor,
      dry,
      reverbWet,
      delay,
      delayWet,
      delayFeedback,
      nodes,
    };
    this.audioVoices.set(clip.id, voice);
    this.applyAudioMix(clip, voice);
    try {
      const windowDuration = 0.75 * speed;
      for (let windowStart = mediaStart; windowStart < mediaEnd && isCurrent(); windowStart += windowDuration) {
        const chunks = await this.host.engine.decodeAudioPreview(
          clip.assetId,
          windowStart,
          Math.min(mediaEnd, windowStart + windowDuration),
        );
        for (const sample of chunks) {
          if (!isCurrent() || sample.channels.length === 0) break;
          const sourceOffset = Math.max(0, mediaStart - sample.timestamp);
          if (sourceOffset >= sample.duration) continue;
          const when = contextStart + Math.max(0, (sample.timestamp - mediaStart) / speed);
          while (when > context.currentTime + 1 && isCurrent()) {
            await new Promise((resolve) => window.setTimeout(resolve, 80));
          }
          if (!isCurrent()) break;
          const frameCount = sample.channels[0].byteLength / Float32Array.BYTES_PER_ELEMENT;
          const mono = this.host.getState().settings.audioChannels === "mono";
          const outputChannels = mono ? 1 : Math.min(2, sample.channels.length);
          const buffer = context.createBuffer(outputChannels, frameCount, sample.sampleRate);
          if (mono) {
            const mixed = new Float32Array(frameCount);
            for (const channel of sample.channels) {
              const values = new Float32Array(channel);
              for (let frame = 0; frame < frameCount; frame++) mixed[frame] += values[frame] / sample.channels.length;
            }
            buffer.copyToChannel(mixed, 0);
          } else {
            for (let channel = 0; channel < outputChannels; channel++)
              buffer.copyToChannel(new Float32Array(sample.channels[channel]), channel);
          }
          const source = context.createBufferSource();
          source.buffer = buffer;
          source.playbackRate.value = speed;
          source.connect(input);
          voice.sources.add(source);
          source.onended = () => {
            voice.sources.delete(source);
            source.disconnect();
          };
          source.start(Math.max(context.currentTime, when), sourceOffset);
        }
      }
    } catch {
      if (isCurrent()) this.host.notify(t("音声プレビューをデコードできませんでした"));
    }
  }
  reset() {
    this.stopAudioPreview();
    window.clearTimeout(this.audioPreparationTimer);
    this.audioPreparationGeneration++;
    this.reverbImpulses.clear();
  }
  dispose() {
    this.reset();
    void this.audioContext?.close();
    this.audioContext = null;
  }
}
