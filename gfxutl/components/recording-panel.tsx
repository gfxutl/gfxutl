import {
  Desktop16Regular as Desktop,
  Mic16Regular as Mic,
  Record16Filled as Record,
  Stop16Filled as Stop,
} from "@fluentui/react-icons";
import { Button } from "./ui/button";
import { Checkbox, Input, Select } from "./ui/fields";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "../core/i18n";
import {
  DEFAULT_RECORDING_SETTINGS,
  RECORDING_SETTINGS_KEY,
  recordingAudioCodec,
  recordingSettingsError,
  recordingSettingsForFormat,
  recordingVideoCodecs,
  restoreRecordingSettings,
  type RecordingSettings,
} from "../core/interface/recording-settings";
import {
  startRecordingSession,
  type RecordingDestination,
  type RecordingSession,
} from "../core/interface/recording-session";

type RecordingStatus = "idle" | "preparing" | "recording" | "finishing";
type Props = {
  active: boolean;
  directoryName: string | null;
  directoryError?: string | null;
  onChooseDirectory: () => Promise<void>;
  createDestination: (settings: RecordingSettings) => Promise<RecordingDestination>;
  onRecordingChange: (busy: boolean) => void;
};

export function RecordingPanel({
  active,
  directoryName,
  directoryError,
  onChooseDirectory,
  createDestination,
  onRecordingChange,
}: Props) {
  const { t } = useI18n();
  const [settings, setSettings] = useState<RecordingSettings>(() => {
    try {
      return restoreRecordingSettings(localStorage.getItem(RECORDING_SETTINGS_KEY));
    } catch {
      return { ...DEFAULT_RECORDING_SETTINGS };
    }
  });
  const [status, setStatus] = useState<RecordingStatus>("idle");
  const [session, setSession] = useState<RecordingSession | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ name: string; file?: File } | null>(null);
  const [savedUrl, setSavedUrl] = useState<string | null>(null);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const sessionRef = useRef<RecordingSession | null>(null);
  const pendingRef = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const stopRef = useRef<() => Promise<void>>(async () => {});
  const busy = status !== "idle";
  const hasAudio = settings.microphone || settings.systemAudio;
  const validationError = recordingSettingsError(settings);
  const update = (patch: Partial<RecordingSettings>) => setSettings((current) => ({ ...current, ...patch }));

  useEffect(() => {
    if (validationError) return;
    try {
      localStorage.setItem(RECORDING_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* Storage may be unavailable. */
    }
  }, [settings, validationError]);

  const refreshMicrophones = async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) throw new Error(t("マイク一覧を取得できませんでした"));
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (mounted.current) {
        setMicrophones(devices.filter((device) => device.kind === "audioinput"));
        setDeviceError(null);
      }
    } catch (cause) {
      if (mounted.current)
        setDeviceError(cause instanceof Error ? cause.message : t("マイク一覧を取得できませんでした"));
    }
  };
  useEffect(() => {
    if (!active) return;
    void refreshMicrophones();
    const updateDevices = () => void refreshMicrophones();
    navigator.mediaDevices?.addEventListener?.("devicechange", updateDevices);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", updateDevices);
  }, [active]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = session?.displayStream ?? null;
    if (video.srcObject) void video.play().catch(() => undefined);
    return () => {
      video.srcObject = null;
    };
  }, [session]);

  useEffect(() => {
    if (!session || status !== "recording") return;
    const timer = window.setInterval(() => {
      setElapsed((performance.now() - session.startedAt) / 1000);
      setLevel(session.level());
    }, 100);
    return () => window.clearInterval(timer);
  }, [session, status]);

  useEffect(() => {
    if (!saved?.file) {
      setSavedUrl(null);
      return;
    }
    const url = URL.createObjectURL(saved.file);
    setSavedUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [saved]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pendingRef.current?.abort();
      void sessionRef.current?.abort().catch(() => undefined);
    };
  }, []);

  const resetSession = () => {
    sessionRef.current = null;
    pendingRef.current = null;
    if (mounted.current) {
      setSession(null);
      setStatus("idle");
      setLevel(0);
      onRecordingChange(false);
    }
  };
  const stop = async () => {
    const current = sessionRef.current;
    if (!current) return;
    sessionRef.current = null;
    setStatus("finishing");
    try {
      const result = await current.stop();
      if (mounted.current) setSaved(result);
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? t(cause.message) : t("収録を保存できませんでした"));
    } finally {
      resetSession();
    }
  };
  stopRef.current = stop;

  const start = async () => {
    if (pendingRef.current || sessionRef.current || busy || validationError) return;
    const abort = new AbortController();
    pendingRef.current = abort;
    setError(null);
    setSaved(null);
    setElapsed(0);
    setStatus("preparing");
    onRecordingChange(true);
    const failed = (cause: unknown) => {
      abort.abort();
      if (mounted.current) {
        setError(cause instanceof Error ? t(cause.message) : t("収録中にエラーが発生しました"));
        setStatus("finishing");
      }
      const current = sessionRef.current;
      sessionRef.current = null;
      if (current)
        void current
          .abort()
          .catch(() => undefined)
          .finally(resetSession);
    };
    try {
      const current = await startRecordingSession(
        { ...settings },
        () => createDestination(settings),
        () => void stopRef.current(),
        failed,
        abort.signal,
      );
      if (!mounted.current || abort.signal.aborted) {
        await current.abort();
        resetSession();
        return;
      }
      sessionRef.current = current;
      setSession(current);
      setStatus("recording");
      void refreshMicrophones();
    } catch (cause) {
      if (mounted.current && !abort.signal.aborted)
        setError(cause instanceof Error ? t(cause.message) : t("収録を開始できませんでした"));
      resetSession();
    }
  };

  const bitrateMode = (key: "videoBitrateMode" | "audioBitrateMode") => (
    <Select
      aria-label={t(key === "videoBitrateMode" ? "映像ビットレート方式" : "音声ビットレート方式")}
      value={settings[key]}
      onChange={(event) => update({ [key]: event.target.value })}
    >
      <option value="variable">{t("可変ビットレート (VBR)")}</option>
      <option value="constant">{t("固定ビットレート (CBR)")}</option>
    </Select>
  );

  return (
    <div
      className="recording-panel"
      hidden={!active}
      aria-label={t("収録設定")}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <div className="recording-heading">
        <strong>{t("収録")}</strong>
        <span>{settings.format === "mp4" ? "MP4" : "WebM"}</span>
      </div>
      <p className="recording-description">{t("画面と音声を設定してメディアフォルダへ収録します")}</p>
      <div className={`recording-status ${status === "recording" ? "live" : ""}`} role="status">
        <span className="record-dot" />
        <span>
          {t(
            status === "recording"
              ? "収録中"
              : status === "preparing"
                ? "収録元を準備中…"
                : status === "finishing"
                  ? "収録を保存中…"
                  : "待機中",
          )}
        </span>
        <time>{formatRecordingTime(elapsed)}</time>
      </div>
      {session?.displayStream && (
        <video
          className="recording-preview"
          ref={videoRef}
          muted
          autoPlay
          playsInline
          aria-label={t("収録プレビュー")}
        />
      )}
      {hasAudio && (
        <div
          className="recording-meter"
          role="meter"
          aria-label={t("入力レベル")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(level * 100)}
        >
          <i style={{ width: `${Math.min(100, level * 100)}%` }} />
        </div>
      )}
      {session?.capture && (
        <p className="recording-capture">
          {t("取得元")}: {session.capture.width ?? "—"} × {session.capture.height ?? "—"} /{" "}
          {session.capture.frameRate?.toFixed(2) ?? "—"} fps
        </p>
      )}
      <fieldset className="recording-fields" disabled={busy}>
        <label className="recording-field">
          <span>{t("収録形式")}</span>
          <Select
            value={settings.format}
            onChange={(event) =>
              setSettings((current) =>
                recordingSettingsForFormat(current, event.target.value as RecordingSettings["format"]),
              )
            }
          >
            <option value="webm">WebM (.webm)</option>
            <option value="mp4">MP4 (.mp4)</option>
          </Select>
        </label>
        <div className="recording-group">
          <h3>{t("収録する入力")}</h3>
          <Checkbox
            checked={settings.screen}
            label={
              <>
                <Desktop />
                {t("画面を収録")}
              </>
            }
            onChange={(_, data) =>
              update({ screen: Boolean(data.checked), ...(!data.checked ? { systemAudio: false } : {}) })
            }
          />
          <Checkbox
            checked={settings.microphone}
            label={
              <>
                <Mic />
                {t("マイクを収録")}
              </>
            }
            onChange={(_, data) => update({ microphone: Boolean(data.checked) })}
          />
          <Checkbox
            checked={settings.systemAudio}
            disabled={!settings.screen}
            label={t("共有元の音声を収録")}
            onChange={(_, data) => update({ systemAudio: Boolean(data.checked) })}
          />
          {settings.systemAudio && (
            <p className="recording-note">{t("共有ダイアログでも音声の共有を有効にしてください")}</p>
          )}
        </div>
        <fieldset className="recording-group" disabled={!settings.screen}>
          <legend>{t("映像")}</legend>
          <label className="recording-field">
            <span>{t("映像コーデック")}</span>
            <Select
              value={settings.videoCodec}
              onChange={(event) => update({ videoCodec: event.target.value as RecordingSettings["videoCodec"] })}
            >
              {recordingVideoCodecs(settings.format).map((codec) => (
                <option key={codec} value={codec}>
                  {{ avc: "H.264 / AVC", hevc: "H.265 / HEVC", av1: "AV1", vp9: "VP9", vp8: "VP8" }[codec]}
                </option>
              ))}
            </Select>
          </label>
          <label className="recording-field">
            <span>{t("解像度プリセット")}</span>
            <Select
              value={`${settings.width}x${settings.height}`}
              onChange={(event) => {
                const [width, height] = event.target.value.split("x").map(Number);
                update({ width, height });
              }}
            >
              {![
                [1280, 720],
                [1920, 1080],
                [2560, 1440],
                [3840, 2160],
              ].some(([w, h]) => w === settings.width && h === settings.height) && (
                <option value={`${settings.width}x${settings.height}`}>{t("カスタム")}</option>
              )}
              {[
                [1280, 720],
                [1920, 1080],
                [2560, 1440],
                [3840, 2160],
              ].map(([w, h]) => (
                <option key={w} value={`${w}x${h}`}>
                  {w} × {h}
                </option>
              ))}
            </Select>
          </label>
          <div className="recording-dimensions">
            <Input
              aria-label={t("収録の幅")}
              type="number"
              min={2}
              max={7680}
              step={2}
              value={Number.isFinite(settings.width) ? settings.width : ""}
              onChange={(event) => update({ width: event.target.valueAsNumber })}
            />
            <span>×</span>
            <Input
              aria-label={t("収録の高さ")}
              type="number"
              min={2}
              max={4320}
              step={2}
              value={Number.isFinite(settings.height) ? settings.height : ""}
              onChange={(event) => update({ height: event.target.valueAsNumber })}
            />
          </div>
          <label className="recording-field">
            <span>{t("出力フレームレート")}</span>
            <div className="recording-unit">
              <Input
                type="number"
                min={1}
                max={120}
                step="any"
                value={Number.isFinite(settings.fps) ? settings.fps : ""}
                onChange={(event) => update({ fps: event.target.valueAsNumber })}
              />
              <small>fps</small>
            </div>
          </label>
          <div className="recording-presets" aria-label={t("フレームレートプリセット")}>
            {[24, 30000 / 1001, 30, 60000 / 1001, 60].map((fps) => (
              <Button
                key={fps}
                size="sm"
                variant="ghost"
                className={settings.fps === fps ? "active" : ""}
                onClick={() => update({ fps })}
              >
                {Number.isInteger(fps) ? fps : fps.toFixed(2)}
              </Button>
            ))}
          </div>
          <p className="recording-note">
            {t("取得元のfpsが低い場合は同じフレームを補います。映像は縦横比を保って収めます。")}
          </p>
          <label className="recording-field">
            <span>{t("映像ビットレート")}</span>
            <div className="recording-unit">
              <Input
                type="number"
                min={0.1}
                max={100}
                step={0.1}
                value={Number.isFinite(settings.videoBitrate) ? settings.videoBitrate / 1_000_000 : ""}
                onChange={(event) => update({ videoBitrate: Math.round(event.target.valueAsNumber * 1_000_000) })}
              />
              <small>Mbps</small>
            </div>
          </label>
          <label className="recording-field">
            <span>{t("ビットレート方式")}</span>
            {bitrateMode("videoBitrateMode")}
          </label>
          <p className="recording-note">{t("ビットレートはエンコーダーの目標値です。")}</p>
          <label className="recording-field">
            <span>{t("キーフレーム間隔")}</span>
            <div className="recording-unit">
              <Input
                type="number"
                min={0.1}
                max={10}
                step={0.1}
                value={Number.isFinite(settings.keyFrameInterval) ? settings.keyFrameInterval : ""}
                onChange={(event) => update({ keyFrameInterval: event.target.valueAsNumber })}
              />
              <small>{t("秒")}</small>
            </div>
          </label>
        </fieldset>
        <fieldset className="recording-group" disabled={!hasAudio}>
          <legend>{t("音声")}</legend>
          <label className="recording-field">
            <span>{t("音声コーデック")}</span>
            <span>{recordingAudioCodec(settings) === "aac" ? "AAC" : "Opus"}</span>
          </label>
          <label className="recording-field">
            <span>{t("音声ビットレート")}</span>
            <div className="recording-unit">
              <Input
                type="number"
                min={6}
                max={512}
                step={1}
                value={Number.isFinite(settings.audioBitrate) ? settings.audioBitrate / 1000 : ""}
                onChange={(event) => update({ audioBitrate: event.target.valueAsNumber * 1000 })}
              />
              <small>kbps</small>
            </div>
          </label>
          <label className="recording-field">
            <span>{t("ビットレート方式")}</span>
            {bitrateMode("audioBitrateMode")}
          </label>
          <label className="recording-field">
            <span>{t("サンプルレート")}</span>
            <Select
              value={settings.sampleRate}
              onChange={(event) => update({ sampleRate: Number(event.target.value) })}
            >
              <option value={48000}>48,000 Hz</option>
              <option value={44100}>44,100 Hz</option>
            </Select>
          </label>
          <label className="recording-field">
            <span>{t("チャンネル")}</span>
            <Select
              value={settings.channels}
              onChange={(event) => update({ channels: Number(event.target.value) as 1 | 2 })}
            >
              <option value={1}>{t("モノラル")}</option>
              <option value={2}>{t("ステレオ")}</option>
            </Select>
          </label>
          {settings.systemAudio && (
            <label className="recording-field">
              <span>{t("共有音声ゲイン")}</span>
              <div className="recording-unit">
                <Input
                  type="number"
                  min={0}
                  max={200}
                  value={Number.isFinite(settings.systemAudioGain) ? settings.systemAudioGain : ""}
                  onChange={(event) => update({ systemAudioGain: event.target.valueAsNumber })}
                />
                <small>%</small>
              </div>
            </label>
          )}
          <fieldset className="recording-microphone" disabled={!settings.microphone}>
            <legend>{t("マイク")}</legend>
            <Select
              aria-label={t("入力マイク")}
              value={settings.microphoneId}
              onChange={(event) => update({ microphoneId: event.target.value })}
            >
              <option value="">{t("既定のマイク")}</option>
              {settings.microphoneId && !microphones.some((device) => device.deviceId === settings.microphoneId) && (
                <option value={settings.microphoneId}>{t("選択したマイク（未接続）")}</option>
              )}
              {microphones
                .filter((device) => device.deviceId)
                .map((device, index) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label || t("マイク {number}", { number: index + 1 })}
                  </option>
                ))}
            </Select>
            <Button variant="ghost" size="sm" onClick={() => void refreshMicrophones()}>
              {t("マイク一覧を更新")}
            </Button>
            {deviceError && <p className="recording-note">{deviceError}</p>}
            <label className="recording-field">
              <span>{t("マイクゲイン")}</span>
              <div className="recording-unit">
                <Input
                  type="number"
                  min={0}
                  max={200}
                  value={Number.isFinite(settings.microphoneGain) ? settings.microphoneGain : ""}
                  onChange={(event) => update({ microphoneGain: event.target.valueAsNumber })}
                />
                <small>%</small>
              </div>
            </label>
            <Checkbox
              checked={settings.echoCancellation}
              label={t("エコーキャンセル")}
              onChange={(_, data) => update({ echoCancellation: Boolean(data.checked) })}
            />
            <Checkbox
              checked={settings.noiseSuppression}
              label={t("ノイズ抑制")}
              onChange={(_, data) => update({ noiseSuppression: Boolean(data.checked) })}
            />
            <Checkbox
              checked={settings.autoGainControl}
              label={t("自動ゲイン調整")}
              onChange={(_, data) => update({ autoGainControl: Boolean(data.checked) })}
            />
          </fieldset>
        </fieldset>
      </fieldset>
      <div className="recording-save-location">
        <span>{t("保存先")}</span>
        <strong title={directoryName ?? undefined}>{directoryName ?? t("メディアフォルダ未選択")}</strong>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void onChooseDirectory()}>
          {t("フォルダを選択")}
        </Button>
      </div>
      <p className="recording-note">
        {t("停止すると保存し、メディアへ追加します。タブを切り替えても収録は続きます。")}
      </p>
      {validationError && (
        <p className="recording-error" role="alert">
          {t(validationError)}
        </p>
      )}
      {error && (
        <p className="recording-error" role="alert">
          {error}
        </p>
      )}
      {directoryError && (
        <p className="recording-error" role="alert">
          {directoryError}
        </p>
      )}
      {saved && (
        <div className="recording-saved" role="status">
          {t("{name} を保存しました", { name: saved.name })}
          {savedUrl &&
            (saved.file?.type.startsWith("video/") ? (
              <video controls src={savedUrl} aria-label={t("収録プレビュー")} />
            ) : (
              <audio controls src={savedUrl} aria-label={t("音声プレビュー")} />
            ))}
        </div>
      )}
      <div className="recording-controls">
        {status === "recording" ? (
          <Button className="recording-submit recording-stop" onClick={() => void stop()}>
            <Stop />
            {t("収録を停止して保存")}
          </Button>
        ) : (
          <Button
            className="recording-submit"
            disabled={busy || Boolean(validationError) || !directoryName}
            onClick={() => void start()}
          >
            <Record />
            {t(status === "preparing" ? "収録元を準備中…" : status === "finishing" ? "収録を保存中…" : "収録を開始")}
          </Button>
        )}
      </div>
    </div>
  );
}

function formatRecordingTime(seconds: number) {
  const minutes = Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0");
  const remainder = Math.floor(seconds % 60)
    .toString()
    .padStart(2, "0");
  return `${minutes}:${remainder}.${Math.floor((seconds % 1) * 10)}`;
}
