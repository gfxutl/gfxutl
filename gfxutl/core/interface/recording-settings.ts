export type RecordingSettings = {
  format: "webm" | "mp4";
  screen: boolean;
  microphone: boolean;
  systemAudio: boolean;
  width: number;
  height: number;
  fps: number;
  videoCodec: "vp9" | "vp8" | "av1" | "avc" | "hevc";
  videoBitrate: number;
  videoBitrateMode: "variable" | "constant";
  keyFrameInterval: number;
  audioBitrate: number;
  audioBitrateMode: "variable" | "constant";
  sampleRate: number;
  channels: 1 | 2;
  microphoneId: string;
  microphoneGain: number;
  systemAudioGain: number;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
};

export const DEFAULT_RECORDING_SETTINGS: RecordingSettings = {
  format: "webm",
  screen: true,
  microphone: false,
  systemAudio: false,
  width: 1920,
  height: 1080,
  fps: 60,
  videoCodec: "vp9",
  videoBitrate: 12_000_000,
  videoBitrateMode: "variable",
  keyFrameInterval: 2,
  audioBitrate: 128_000,
  audioBitrateMode: "variable",
  sampleRate: 48_000,
  channels: 2,
  microphoneId: "",
  microphoneGain: 100,
  systemAudioGain: 100,
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: false,
};

export const RECORDING_SETTINGS_KEY = "gfxutl:recording-settings:v1";

export function recordingVideoCodecs(format: RecordingSettings["format"]): readonly RecordingSettings["videoCodec"][] {
  return format === "mp4" ? ["avc", "hevc", "av1"] : ["vp9", "vp8", "av1"];
}

export function recordingSettingsForFormat(
  settings: RecordingSettings,
  format: RecordingSettings["format"],
): RecordingSettings {
  const codecs = recordingVideoCodecs(format);
  return { ...settings, format, videoCodec: codecs.includes(settings.videoCodec) ? settings.videoCodec : codecs[0] };
}

export function recordingAudioCodec(settings: Pick<RecordingSettings, "format">) {
  return settings.format === "mp4" ? "aac" : "opus";
}

export function recordingMimeType(settings: Pick<RecordingSettings, "format" | "screen">) {
  return `${settings.screen ? "video" : "audio"}/${settings.format}`;
}

export function recordingSettingsError(settings: RecordingSettings): string | null {
  const range = (value: number, min: number, max: number) => Number.isFinite(value) && value >= min && value <= max;
  if (!["webm", "mp4"].includes(settings.format)) return "収録形式が不正です";
  if (
    ![
      settings.screen,
      settings.microphone,
      settings.systemAudio,
      settings.echoCancellation,
      settings.noiseSuppression,
      settings.autoGainControl,
    ].every((value) => typeof value === "boolean")
  )
    return "収録設定が不正です";
  if (!settings.screen && !settings.microphone) return "画面またはマイクを有効にしてください";
  if (settings.systemAudio && !settings.screen) return "共有元の音声には画面収録が必要です";
  if (settings.screen) {
    if (
      !Number.isInteger(settings.width) ||
      settings.width % 2 ||
      !range(settings.width, 2, 7680) ||
      !Number.isInteger(settings.height) ||
      settings.height % 2 ||
      !range(settings.height, 2, 4320)
    )
      return "解像度は幅2〜7680・高さ2〜4320の偶数で指定してください";
    if (!range(settings.fps, 1, 120)) return "フレームレートは1〜120 fpsで指定してください";
    if (!Number.isInteger(settings.videoBitrate) || !range(settings.videoBitrate, 100_000, 100_000_000))
      return "映像ビットレートは0.1〜100 Mbpsで指定してください";
    if (!recordingVideoCodecs(settings.format).includes(settings.videoCodec))
      return "収録形式に対応する映像コーデックを選択してください";
    if (!["variable", "constant"].includes(settings.videoBitrateMode)) return "ビットレート方式が不正です";
    if (!range(settings.keyFrameInterval, 0.1, 10)) return "キーフレーム間隔は0.1〜10秒で指定してください";
  }
  if (settings.microphone || settings.systemAudio) {
    if (!Number.isInteger(settings.audioBitrate) || !range(settings.audioBitrate, 6_000, 512_000))
      return "音声ビットレートは6〜512 kbpsで指定してください";
    if (!["variable", "constant"].includes(settings.audioBitrateMode)) return "ビットレート方式が不正です";
    if (![44_100, 48_000].includes(settings.sampleRate) || ![1, 2].includes(settings.channels))
      return "サンプルレートまたはチャンネル数が不正です";
    if (typeof settings.microphoneId !== "string") return "マイクの設定が不正です";
    if (
      (settings.microphone && !range(settings.microphoneGain, 0, 200)) ||
      (settings.systemAudio && !range(settings.systemAudioGain, 0, 200))
    )
      return "入力ゲインは0〜200%で指定してください";
  }
  return null;
}

export function restoreRecordingSettings(serialized: string | null): RecordingSettings {
  try {
    const value: unknown = JSON.parse(serialized ?? "null");
    if (!value || typeof value !== "object" || Array.isArray(value)) return { ...DEFAULT_RECORDING_SETTINGS };
    const settings = { ...DEFAULT_RECORDING_SETTINGS };
    for (const key of Object.keys(settings) as Array<keyof RecordingSettings>) {
      if (key in value) Object.assign(settings, { [key]: (value as Record<string, unknown>)[key] });
    }
    // Also validate settings of currently disabled inputs before restoring them.
    if (recordingSettingsError(settings) || recordingSettingsError({ ...settings, screen: true, microphone: true }))
      return { ...DEFAULT_RECORDING_SETTINGS };
    return settings;
  } catch {
    return { ...DEFAULT_RECORDING_SETTINGS };
  }
}

export function recordingFileName(settings: RecordingSettings, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  return `${settings.screen ? "screen" : "audio"}-recording-${stamp}.${settings.format}`;
}
