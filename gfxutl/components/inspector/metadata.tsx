import { useI18n } from "../../core/i18n";

export function MetadataView({
  clip,
  asset,
  fps,
}: {
  clip?: import("../../core/interface").TimelineClip;
  asset?: import("../../core/interface").MediaAsset;
  fps: number;
}) {
  const { t, locale } = useI18n();
  if (!clip && !asset) return <div className="metadata-empty">{t("メディアまたはクリップを選択してください")}</div>;
  const rows: Array<[string, string]> = [
    ["名前", asset?.name ?? clip?.name ?? "—"],
    ["種類", asset?.kind.toUpperCase() ?? clip?.kind.toUpperCase() ?? "—"],
    ["コーデック", asset?.codec ?? "—"],
    ["解像度", asset?.width && asset.height ? `${asset.width} × ${asset.height}` : "—"],
    ["メディア長", asset?.duration ? formatMetadataTime(asset.duration, fps, t) : t("静止画")],
    ["ファイルサイズ", asset ? formatBytes(asset.size) : "—"],
    [
      "ソースI/O",
      asset?.sourceProfile
        ? `Media Buffer · ${asset.sourceProfile.readOperations} chunks · ${formatBytes(asset.sourceProfile.bytesRead)}`
        : "—",
    ],
    ["最大chunk", asset?.sourceProfile ? formatBytes(asset.sourceProfile.largestRead) : "—"],
    ["クリップ開始", clip ? formatMetadataTime(clip.start, fps, t) : "—"],
    ["クリップ長", clip ? formatMetadataTime(clip.duration, fps, t) : "—"],
    ["ソースオフセット", clip ? formatMetadataTime(clip.offset, fps, t) : "—"],
    [
      "更新日時",
      asset?.lastModified ? new Date(asset.lastModified).toLocaleString(locale === "ja" ? "ja-JP" : "en-US") : "—",
    ],
    ["アセットID", asset?.id ?? "—"],
    ["クリップID", clip?.id ?? "—"],
  ];
  return (
    <div className="metadata-view">
      {rows.map(([label, value]) => (
        <div className="metadata-row" key={label}>
          <span>{t(label)}</span>
          <strong title={value}>{value}</strong>
        </div>
      ))}
    </div>
  );
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatMetadataTime(
  seconds: number,
  fps: number,
  t: (key: string, values?: Record<string, string | number>) => string,
) {
  const frames = Math.round(seconds * fps);
  return t("{seconds} 秒 ({frames} frames)", { seconds: seconds.toFixed(3), frames });
}
