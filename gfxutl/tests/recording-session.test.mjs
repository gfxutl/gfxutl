import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { Mp4OutputFormat, Quality, WebMOutputFormat } from "mediabunny";

const settingsSource = await readFile(new URL("../core/interface/recording-settings.ts", import.meta.url), "utf8");
const settingsModule = await import(
  `data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(settingsSource, { mode: "transform" })).toString("base64")}`
);
const {
  DEFAULT_RECORDING_SETTINGS,
  recordingAudioCodec,
  recordingSettingsError,
  recordingSettingsForFormat,
  recordingVideoCodecs,
  recordingMimeType,
  restoreRecordingSettings,
  recordingFileName,
} = settingsModule;
const source = stripTypeScriptTypes(
  await readFile(new URL("../core/interface/recording-session.ts", import.meta.url), "utf8"),
  { mode: "transform" },
)
  .replace(/^import .*;\n/gm, "")
  .replace(/^export /gm, "");

function fixture({
  missingSharedAudio = false,
  unsupportedVideo = false,
  unsupportedAudio = false,
  finalizeFailure = false,
  completeFailure = false,
  displayPending = false,
} = {}) {
  const calls = [],
    streams = [],
    videoSources = [],
    audioSources = [],
    contexts = [];
  let displayResolve;
  let userConstraints,
    displayConstraints,
    videoConfig,
    audioConfig,
    outputOptions,
    ended = 0,
    sourceError;
  class Track extends EventTarget {
    constructor(kind) {
      super();
      this.kind = kind;
      this.readyState = "live";
    }
    stop() {
      this.readyState = "ended";
    }
    getSettings() {
      return this.kind === "video"
        ? { width: 2560, height: 1440, frameRate: 30 }
        : { sampleRate: 48000, channelCount: 2 };
    }
  }
  class Stream {
    constructor(tracks = []) {
      this.tracks = tracks;
      streams.push(this);
    }
    getTracks() {
      return this.tracks;
    }
    getAudioTracks() {
      return this.tracks.filter((track) => track.kind === "audio");
    }
    getVideoTracks() {
      return this.tracks.filter((track) => track.kind === "video");
    }
  }
  class AudioNode {
    gain = { value: 1 };
    fftSize = 256;
    connect(node) {
      calls.push(["connect", this, node]);
      return node;
    }
    disconnect() {
      calls.push(["disconnect"]);
    }
    getFloatTimeDomainData(values) {
      values.fill(0.5);
    }
  }
  class Context {
    state = "suspended";
    constructor(options) {
      this.options = options;
      contexts.push(this);
    }
    createMediaStreamDestination() {
      const node = new AudioNode();
      node.stream = new Stream([new Track("audio")]);
      return node;
    }
    createAnalyser() {
      return new AudioNode();
    }
    createMediaStreamSource() {
      return new AudioNode();
    }
    createGain() {
      return new AudioNode();
    }
    async resume() {
      this.state = "running";
    }
    async close() {
      this.state = "closed";
    }
  }
  class Output {
    state = "pending";
    constructor(options) {
      outputOptions = options;
    }
    addVideoTrack(source, metadata) {
      calls.push(["video-track", source, metadata]);
    }
    addAudioTrack(source) {
      calls.push(["audio-track", source]);
    }
    async start() {
      calls.push(["start"]);
      this.state = "started";
    }
    async finalize() {
      calls.push(["finalize"]);
      if (finalizeFailure) throw new Error("disk full");
      this.state = "finalized";
    }
    async cancel() {
      calls.push(["cancel"]);
      this.state = "canceled";
    }
  }
  class VideoSource {
    constructor(track, config, options) {
      this.track = track;
      this.config = config;
      this.options = options;
      this.errorPromise = new Promise((_resolve, reject) => {
        this.fail = reject;
      });
      videoSources.push(this);
    }
    close() {
      calls.push(["video-close"]);
    }
  }
  class AudioSource extends VideoSource {
    constructor(...args) {
      super(...args);
      videoSources.pop();
      audioSources.push(this);
    }
    close() {
      calls.push(["audio-close"]);
    }
  }
  const navigator = {
    mediaDevices: {
      async getDisplayMedia(constraints) {
        calls.push(["display"]);
        displayConstraints = constraints;
        if (displayPending)
          await new Promise((resolve) => {
            displayResolve = resolve;
          });
        return new Stream([
          new Track("video"),
          ...(constraints.audio && !missingSharedAudio ? [new Track("audio")] : []),
        ]);
      },
      async getUserMedia(constraints) {
        calls.push(["microphone"]);
        userConstraints = constraints;
        return new Stream([new Track("audio")]);
      },
    },
  };
  const bindings = {
    recordingSettingsError,
    recordingAudioCodec,
    Quality,
    navigator,
    MediaStream: Stream,
    AudioContext: Context,
    Output,
    Mp4OutputFormat,
    WebMOutputFormat,
    MediaStreamVideoTrackSource: VideoSource,
    MediaStreamAudioTrackSource: AudioSource,
    async canEncodeVideo(codec, config) {
      videoConfig = { codec, ...config };
      calls.push(["video-support"]);
      return !unsupportedVideo;
    },
    async canEncodeAudio(codec, config) {
      audioConfig = { codec, ...config };
      calls.push(["audio-support"]);
      return !unsupportedAudio;
    },
  };
  const { startRecordingSession } = new Function(
    ...Object.keys(bindings),
    `${source}\nreturn { startRecordingSession };`,
  )(...Object.values(bindings));
  const destination = {
    name: "recording.webm",
    target: {},
    async complete() {
      calls.push(["complete"]);
      if (completeFailure) throw new Error("import failed");
    },
    async discard() {
      calls.push(["discard"]);
    },
  };
  return {
    calls,
    streams,
    contexts,
    videoSources,
    audioSources,
    start: (patch = {}, signal) =>
      startRecordingSession(
        { ...DEFAULT_RECORDING_SETTINGS, ...patch },
        async () => {
          calls.push(["destination"]);
          destination.name = `recording.${patch.format ?? "webm"}`;
          return destination;
        },
        () => {
          ended++;
        },
        (error) => {
          sourceError = error;
        },
        signal,
      ),
    resolveDisplay: () => displayResolve(),
    state: () => ({ userConstraints, displayConstraints, videoConfig, audioConfig, outputOptions, ended, sourceError }),
  };
}

test("recording settings reject invalid input and restore only valid persisted settings", () => {
  assert.equal(recordingSettingsError(DEFAULT_RECORDING_SETTINGS), null);
  for (const patch of [
    { format: "invalid" },
    { format: "mp4" },
    { screen: false },
    { fps: NaN },
    { fps: 0 },
    { fps: 121 },
    { width: 1919 },
    { videoBitrate: 1 },
    { videoCodec: "avc" },
    { videoBitrateMode: "invalid" },
    { keyFrameInterval: Infinity },
    { screen: false, microphone: true, systemAudio: true },
    { microphone: true, sampleRate: 0 },
    { microphone: true, audioBitrate: 1 },
    { microphone: true, microphoneGain: 201 },
  ])
    assert.ok(recordingSettingsError({ ...DEFAULT_RECORDING_SETTINGS, ...patch }), JSON.stringify(patch));
  const fractional = {
    ...DEFAULT_RECORDING_SETTINGS,
    fps: 60000 / 1001,
    videoBitrateMode: "constant",
    microphone: true,
  };
  assert.deepEqual(restoreRecordingSettings(JSON.stringify(fractional)), fractional);
  for (const serialized of [
    null,
    "[1]",
    "{",
    '{"fps":null}',
    '{"microphone":"yes"}',
    '{"screen":false,"systemAudio":true}',
  ])
    assert.deepEqual(restoreRecordingSettings(serialized), DEFAULT_RECORDING_SETTINGS);
  assert.equal(
    recordingFileName({ ...DEFAULT_RECORDING_SETTINGS, screen: false }, new Date("2026-12-30T12:34:56Z")),
    "audio-recording-20261230-123456.webm",
  );
});

test("recording formats select compatible codecs, extensions and MIME types and migrate existing settings", () => {
  const mp4 = recordingSettingsForFormat(DEFAULT_RECORDING_SETTINGS, "mp4");
  assert.equal(mp4.videoCodec, "avc");
  assert.equal(recordingSettingsError(mp4), null);
  assert.equal(recordingAudioCodec(mp4), "aac");
  assert.equal(recordingAudioCodec(DEFAULT_RECORDING_SETTINGS), "opus");
  assert.deepEqual(recordingVideoCodecs("mp4"), ["avc", "hevc", "av1"]);
  assert.deepEqual(recordingVideoCodecs("webm"), ["vp9", "vp8", "av1"]);
  assert.equal(recordingSettingsForFormat(mp4, "webm").videoCodec, "vp9");
  assert.equal(recordingSettingsForFormat({ ...mp4, videoCodec: "av1" }, "webm").videoCodec, "av1");
  assert.deepEqual(restoreRecordingSettings(JSON.stringify(mp4)), mp4);
  const { format: _format, ...legacy } = { ...DEFAULT_RECORDING_SETTINGS, fps: 25, microphone: true };
  assert.deepEqual(restoreRecordingSettings(JSON.stringify(legacy)), { ...legacy, format: "webm" });
  assert.equal(recordingFileName(mp4, new Date("2026-12-30T12:34:56Z")), "screen-recording-20261230-123456.mp4");
  assert.equal(recordingMimeType(mp4), "video/mp4");
  assert.equal(recordingMimeType({ ...mp4, screen: false }), "audio/mp4");
  assert.equal(recordingMimeType(DEFAULT_RECORDING_SETTINGS), "video/webm");
  assert.equal(recordingMimeType({ ...DEFAULT_RECORDING_SETTINGS, screen: false }), "audio/webm");
});

for (const videoCodec of ["avc", "hevc", "av1"])
  test(`MP4 recording uses ${videoCodec}, AAC and Mediabunny's MP4 container`, async () => {
    const f = fixture();
    const session = await f.start({ format: "mp4", videoCodec, microphone: true });
    assert.ok(f.state().outputOptions.format instanceof Mp4OutputFormat);
    assert.ok(f.state().outputOptions.format.getSupportedVideoCodecs().includes(videoCodec));
    assert.ok(f.state().outputOptions.format.getSupportedAudioCodecs().includes("aac"));
    assert.equal(f.state().videoConfig.codec, videoCodec);
    assert.equal(f.state().audioConfig.codec, "aac");
    assert.equal(f.videoSources[0].config.codec, videoCodec);
    assert.equal(f.audioSources[0].config.codec, "aac");
    assert.equal((await session.stop()).name, "recording.mp4");
  });

test("MP4 microphone-only recording uses AAC and fails explicitly when AAC is unavailable", async () => {
  const f = fixture();
  const session = await f.start({ format: "mp4", videoCodec: "avc", screen: false, microphone: true });
  assert.ok(f.state().outputOptions.format instanceof Mp4OutputFormat);
  assert.equal(f.videoSources.length, 0);
  assert.equal(f.audioSources[0].config.codec, "aac");
  await session.stop();
  const unsupported = fixture({ unsupportedAudio: true });
  await assert.rejects(unsupported.start({ format: "mp4", videoCodec: "avc", microphone: true }), /音声設定/);
  assert.equal(unsupported.state().audioConfig.codec, "aac");
  assert.ok(!unsupported.calls.some(([name]) => name === "destination"));
  assert.ok(unsupported.streams.every((stream) => stream.getTracks().every((track) => track.readyState === "ended")));
});

test("screen capture starts the picker directly and encodes explicit dimensions, quality and fractional fps", async () => {
  const f = fixture();
  const pending = f.start({ fps: 60000 / 1001, videoBitrateMode: "constant" });
  assert.equal(f.calls[0][0], "display", "screen picker must run before the first asynchronous preparation step");
  const session = await pending;
  assert.ok(f.state().outputOptions.format instanceof WebMOutputFormat);
  assert.deepEqual(f.state().displayConstraints, {
    video: { frameRate: { ideal: 60000 / 1001, max: 60000 / 1001 } },
    audio: false,
  });
  assert.equal(f.state().userConstraints, undefined);
  const source = f.videoSources[0];
  assert.deepEqual(source.config.quality, new Quality({ bitrate: 12_000_000, bitrateMode: "constant" }));
  assert.deepEqual(source.config.transform, { width: 1920, height: 1080, fit: "contain", frameRate: 60000 / 1001 });
  assert.deepEqual(source.options, { frameRate: 60000 / 1001, timestampBase: "synced-zero" });
  assert.equal(f.calls.find(([name]) => name === "video-track")[2].frameRate, 60000 / 1001);
  assert.equal(session.capture.frameRate, 30, "show real capture FPS separately from normalized output FPS");
  const stopping = session.stop();
  assert.equal(session.stop(), stopping, "stop must be idempotent");
  assert.deepEqual(await stopping, { name: "recording.webm" });
  assert.ok(f.streams.every((stream) => stream.getTracks().every((track) => track.readyState === "ended")));
  assert.ok(f.calls.findIndex(([name]) => name === "video-close") < f.calls.findIndex(([name]) => name === "finalize"));
});

test("microphone-only capture does not request a screen and applies device, audio processing and encoder settings", async () => {
  const f = fixture();
  const session = await f.start({
    screen: false,
    microphone: true,
    microphoneId: "mic-2",
    channels: 1,
    sampleRate: 44100,
    audioBitrate: 96000,
    echoCancellation: false,
    autoGainControl: true,
    microphoneGain: 75,
  });
  assert.ok(!f.calls.some(([name]) => name === "display"));
  assert.deepEqual(f.state().userConstraints.audio.deviceId, { exact: "mic-2" });
  assert.deepEqual(f.state().userConstraints.audio.echoCancellation, { exact: false });
  assert.deepEqual(f.state().userConstraints.audio.autoGainControl, { exact: true });
  assert.deepEqual(f.audioSources[0].config.transform, { sampleRate: 44100, numberOfChannels: 1 });
  assert.equal(f.audioSources[0].config.codec, "opus");
  assert.deepEqual(f.audioSources[0].config.quality, new Quality({ bitrate: 96000, bitrateMode: "variable" }));
  assert.equal(f.audioSources[0].options.timestampBase, "synced-zero");
  assert.equal(f.contexts[0].options.sampleRate, 44100);
  assert.ok(f.calls.some(([name, , target]) => name === "connect" && target?.gain?.value === 0.75));
  assert.equal(session.level(), 0.5);
  await session.stop();
  assert.equal(f.contexts[0].state, "closed");
});

test("shared audio and microphone mix into a single synchronized audio track", async () => {
  const f = fixture();
  const session = await f.start({ microphone: true, systemAudio: true });
  assert.equal(f.state().displayConstraints.audio, true);
  assert.equal(f.audioSources.length, 1);
  assert.equal(f.videoSources.length, 1);
  assert.equal(f.calls.filter(([name]) => name === "audio-track").length, 1);
  session.displayStream.getVideoTracks()[0].dispatchEvent(new Event("ended"));
  assert.equal(f.state().ended, 1);
  f.videoSources[0].fail(new Error("encoder failed"));
  await Promise.resolve();
  assert.match(f.state().sourceError.message, /encoder failed/);
  await session.abort();
  assert.ok(f.calls.some(([name]) => name === "cancel"));
  assert.ok(f.calls.some(([name]) => name === "discard"));
  assert.ok(!f.calls.some(([name]) => name === "complete"));
  assert.ok(f.streams.every((stream) => stream.getTracks().every((track) => track.readyState === "ended")));
});

test("requested shared audio and unsupported codecs fail without silent fallback or empty files", async () => {
  for (const [options, patch, message] of [
    [{ missingSharedAudio: true }, { systemAudio: true }, /共有元の音声/],
    [{ unsupportedVideo: true }, {}, /映像コーデック/],
  ]) {
    const f = fixture(options);
    await assert.rejects(f.start(patch), message);
    assert.ok(!f.calls.some(([name]) => name === "destination"));
    assert.ok(f.streams.every((stream) => stream.getTracks().every((track) => track.readyState === "ended")));
  }
});

test("unmount or cancellation while a permission picker is pending releases the eventual stream", async () => {
  const f = fixture({ displayPending: true });
  const controller = new AbortController();
  const pending = f.start({}, controller.signal);
  controller.abort();
  f.resolveDisplay();
  await assert.rejects(pending, { name: "AbortError" });
  assert.ok(f.streams.every((stream) => stream.getTracks().every((track) => track.readyState === "ended")));
  assert.ok(!f.calls.some(([name]) => name === "destination"));
});

test("write failures discard partial files while import failures preserve finalized recordings", async () => {
  const failedWrite = fixture({ finalizeFailure: true });
  const session = await failedWrite.start({ microphone: true });
  await assert.rejects(session.stop(), /disk full/);
  assert.ok(failedWrite.calls.some(([name]) => name === "discard"));
  assert.ok(failedWrite.streams.every((stream) => stream.getTracks().every((track) => track.readyState === "ended")));
  const failedImport = fixture({ completeFailure: true });
  await assert.rejects((await failedImport.start()).stop(), /import failed/);
  assert.ok(!failedImport.calls.some(([name]) => name === "discard"));
});
