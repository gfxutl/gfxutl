import {
  canEncodeAudio,
  canEncodeVideo,
  MediaStreamAudioTrackSource,
  MediaStreamVideoTrackSource,
  Mp4OutputFormat,
  Output,
  Quality,
  type Target,
  WebMOutputFormat,
} from "mediabunny";
import { recordingAudioCodec, recordingSettingsError, type RecordingSettings } from "./recording-settings";

export type RecordingDestination = {
  target: Target;
  name: string;
  complete(): Promise<File | void>;
  discard(): Promise<void>;
};

export type RecordingSession = {
  displayStream: MediaStream | null;
  capture: MediaTrackSettings | null;
  startedAt: number;
  level(): number;
  stop(): Promise<{ name: string; file?: File }>;
  abort(): Promise<void>;
};

export interface RecordingEnvironment {
  navigator: Pick<Navigator, "mediaDevices">;
  MediaStream: typeof MediaStream;
  AudioContext: typeof AudioContext;
  Output: typeof Output;
  Quality: typeof Quality;
  Mp4OutputFormat: typeof Mp4OutputFormat;
  WebMOutputFormat: typeof WebMOutputFormat;
  MediaStreamVideoTrackSource: typeof MediaStreamVideoTrackSource;
  MediaStreamAudioTrackSource: typeof MediaStreamAudioTrackSource;
  canEncodeVideo: typeof canEncodeVideo;
  canEncodeAudio: typeof canEncodeAudio;
}
function recordingEnvironment(): RecordingEnvironment {
  return {
    get navigator() {
      return globalThis.navigator;
    },
    get MediaStream() {
      return globalThis.MediaStream;
    },
    get AudioContext() {
      return globalThis.AudioContext;
    },
    Output,
    Quality,
    Mp4OutputFormat,
    WebMOutputFormat,
    MediaStreamVideoTrackSource,
    MediaStreamAudioTrackSource,
    canEncodeVideo,
    canEncodeAudio,
  };
}

/** Live capture uses Mediabunny's synchronized track sources and streamed output. */
export async function startRecordingSession(
  settings: RecordingSettings,
  createDestination: () => Promise<RecordingDestination>,
  onEnded: () => void,
  onError: (error: unknown) => void,
  signal?: AbortSignal,
  environment: RecordingEnvironment = recordingEnvironment(),
): Promise<RecordingSession> {
  const {
    navigator,
    MediaStream,
    AudioContext,
    Output,
    Quality,
    Mp4OutputFormat,
    WebMOutputFormat,
    MediaStreamVideoTrackSource,
    MediaStreamAudioTrackSource,
    canEncodeVideo,
    canEncodeAudio,
  } = environment;
  const validation = recordingSettingsError(settings);
  if (validation) throw new Error(validation);
  const streams: MediaStream[] = [];
  const sources: Array<MediaStreamVideoTrackSource | MediaStreamAudioTrackSource> = [];
  const nodes: AudioNode[] = [];
  const endedTracks: MediaStreamTrack[] = [];
  let audioContext: AudioContext | null = null;
  let destination: RecordingDestination | null = null;
  let output: Output | null = null;
  let closing = false;
  const checkCanceled = () => signal?.throwIfAborted();
  const ended = () => {
    if (!closing) onEnded();
  };
  const release = async () => {
    for (const track of endedTracks) track.removeEventListener("ended", ended);
    streams.forEach((stream) => stream.getTracks().forEach((track) => track.stop()));
    nodes.forEach((node) => node.disconnect());
    if (audioContext && audioContext.state !== "closed") await audioContext.close();
  };
  try {
    checkCanceled();
    let displayStream: MediaStream | null = null;
    let microphoneStream: MediaStream | null = null;
    if (settings.screen) {
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("このブラウザーでは画面録画を利用できません");
      // Invoke the picker directly from the user's click, before awaiting codec
      // checks or filesystem work that can consume transient user activation.
      displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: settings.fps, max: settings.fps } },
        audio: settings.systemAudio,
      });
      streams.push(displayStream);
      checkCanceled();
      if (!displayStream.getVideoTracks().length) throw new Error("画面の映像トラックを取得できませんでした");
      if (settings.systemAudio && !displayStream.getAudioTracks().length)
        throw new Error("共有元の音声が取得できません。共有画面で音声の共有を有効にしてください");
    }
    if (settings.microphone) {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("このブラウザーでは録音を利用できません");
      microphoneStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(settings.microphoneId ? { deviceId: { exact: settings.microphoneId } } : {}),
          echoCancellation: { exact: settings.echoCancellation },
          noiseSuppression: { exact: settings.noiseSuppression },
          autoGainControl: { exact: settings.autoGainControl },
          sampleRate: { ideal: settings.sampleRate },
          channelCount: { ideal: settings.channels },
        },
      });
      streams.push(microphoneStream);
      checkCanceled();
      if (!microphoneStream.getAudioTracks().length) throw new Error("マイクの音声トラックを取得できませんでした");
    }
    const videoQuality = settings.screen
      ? new Quality({ bitrate: settings.videoBitrate, bitrateMode: settings.videoBitrateMode })
      : undefined;
    const audioQuality =
      settings.microphone || settings.systemAudio
        ? new Quality({ bitrate: settings.audioBitrate, bitrateMode: settings.audioBitrateMode })
        : undefined;
    const audioCodec = recordingAudioCodec(settings);
    if (
      settings.screen &&
      !(await canEncodeVideo(settings.videoCodec, {
        width: settings.width,
        height: settings.height,
        frameRate: settings.fps,
        quality: videoQuality,
      }))
    )
      throw new Error("指定した映像コーデックと設定では収録できません");
    if (
      (settings.microphone || settings.systemAudio) &&
      !(await canEncodeAudio(audioCodec, {
        numberOfChannels: settings.channels,
        sampleRate: settings.sampleRate,
        quality: audioQuality,
      }))
    )
      throw new Error("指定した音声設定では収録できません");
    checkCanceled();

    let analyser: AnalyserNode | null = null;
    let audioTrack: ReturnType<MediaStream["getAudioTracks"]>[number] | null = null;
    const audioInputs = [
      ...(settings.systemAudio && displayStream ? [{ stream: displayStream, gain: settings.systemAudioGain }] : []),
      ...(microphoneStream ? [{ stream: microphoneStream, gain: settings.microphoneGain }] : []),
    ];
    if (audioInputs.length) {
      audioContext = new AudioContext({ sampleRate: settings.sampleRate });
      const mixed = audioContext.createMediaStreamDestination();
      mixed.channelCount = settings.channels;
      mixed.channelCountMode = "explicit";
      streams.push(mixed.stream);
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      analyser.channelCount = settings.channels;
      analyser.channelCountMode = "explicit";
      analyser.connect(mixed);
      nodes.push(analyser, mixed);
      for (const input of audioInputs) {
        const source = audioContext.createMediaStreamSource(new MediaStream(input.stream.getAudioTracks()));
        const gain = audioContext.createGain();
        gain.gain.value = input.gain / 100;
        source.connect(gain).connect(analyser);
        nodes.push(source, gain);
      }
      await audioContext.resume();
      checkCanceled();
      if (audioContext.state !== "running") throw new Error("音声入力を開始できませんでした");
      audioTrack = mixed.stream.getAudioTracks()[0];
      if (!audioTrack) throw new Error("音声入力を開始できませんでした");
    }
    // If any requested input ended while permissions or codecs were being
    // prepared, fail instead of silently starting a partial recording.
    const inputTracks = streams.flatMap((stream) => stream.getTracks());
    if (inputTracks.some((track) => track.readyState === "ended")) throw new Error("収録元への接続が終了しました");
    destination = await createDestination();
    // Stream long recordings directly to the file; MP4 metadata is written at
    // finalization without buffering all encoded media in memory.
    const format = settings.format === "mp4" ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat();
    output = new Output({ format, target: destination.target });
    checkCanceled();
    if (displayStream) {
      const source = new MediaStreamVideoTrackSource(
        displayStream.getVideoTracks()[0],
        {
          codec: settings.videoCodec,
          quality: videoQuality!,
          keyFrameInterval: settings.keyFrameInterval,
          sizeChangeBehavior: "contain",
          transform: { width: settings.width, height: settings.height, fit: "contain", frameRate: settings.fps },
        },
        { frameRate: settings.fps, timestampBase: "synced-zero" },
      );
      sources.push(source);
      output.addVideoTrack(source, { frameRate: settings.fps });
    }
    if (audioTrack) {
      const source = new MediaStreamAudioTrackSource(
        audioTrack,
        {
          codec: audioCodec,
          quality: audioQuality,
          transform: { sampleRate: settings.sampleRate, numberOfChannels: settings.channels },
        },
        { timestampBase: "synced-zero" },
      );
      sources.push(source);
      output.addAudioTrack(source);
    }
    for (const source of sources)
      void source.errorPromise.catch((error) => {
        if (!closing) onError(error);
      });
    await output.start();
    checkCanceled();
    if (inputTracks.some((track) => track.readyState === "ended")) throw new Error("収録元への接続が終了しました");
    for (const track of inputTracks) {
      track.addEventListener("ended", ended);
      endedTracks.push(track);
    }
    const activeOutput = output;
    const activeDestination = destination;
    let completion: Promise<{ name: string; file?: File }> | null = null;
    const levels = new Float32Array(analyser?.fftSize ?? 0);
    return {
      displayStream,
      capture: displayStream?.getVideoTracks()[0].getSettings() ?? null,
      startedAt: performance.now(),
      level() {
        if (!analyser || closing) return 0;
        analyser.getFloatTimeDomainData(levels);
        return Math.min(1, Math.sqrt(levels.reduce((sum, value) => sum + value * value, 0) / levels.length));
      },
      stop() {
        if (completion) return completion;
        closing = true;
        completion = (async () => {
          try {
            sources.forEach((source) => source.close());
            await activeOutput.finalize();
          } catch (error) {
            if (activeOutput.state === "started") await activeOutput.cancel();
            await activeDestination.discard();
            throw error;
          } finally {
            await release();
          }
          const file = await activeDestination.complete();
          return { name: activeDestination.name, ...(file ? { file } : {}) };
        })();
        return completion;
      },
      async abort() {
        if (completion) {
          await completion.catch(() => undefined);
          return;
        }
        closing = true;
        completion = (async () => {
          try {
            await activeOutput.cancel();
          } finally {
            await release();
            await activeDestination.discard();
          }
          return { name: "" };
        })();
        await completion;
      },
    };
  } catch (error) {
    closing = true;
    try {
      await output?.cancel();
    } finally {
      await release();
      await destination?.discard();
    }
    throw error;
  }
}
