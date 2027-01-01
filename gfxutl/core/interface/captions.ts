export interface CaptionCue {
  start: number;
  duration: number;
  text: string;
}

export function parseCaptions(text: string): CaptionCue[] {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r/g, "");
  const blocks = normalized.split(/\n{2,}/);
  const cues: CaptionCue[] = [];
  for (const block of blocks) {
    const lines = block.split("\n").filter(Boolean);
    const timingIndex = lines.findIndex((line) => line.includes("-->"));
    if (timingIndex < 0) continue;
    const match = lines[timingIndex].match(/([^ ]+)\s*-->\s*([^ ]+)/);
    if (!match) continue;
    const start = parseCaptionTime(match[1]);
    const end = parseCaptionTime(match[2]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const cueText = lines
      .slice(timingIndex + 1)
      .join("\n")
      .replace(/<[^>]+>/g, "")
      .trim();
    if (cueText) cues.push({ start, duration: end - start, text: cueText });
  }
  return cues.sort((a, b) => a.start - b.start);
}

export function serializeSrt(cues: readonly CaptionCue[]) {
  return (
    cues
      .map(
        (cue, index) =>
          `${index + 1}\n${format(cue.start)} --> ${format(cue.start + cue.duration)}\n${cue.text.trim()}`,
      )
      .join("\n\n") + "\n"
  );
}

function parseCaptionTime(value: string) {
  const parts = value.replace(",", ".").split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return Number.NaN;
  return parts.length === 3
    ? parts[0] * 3600 + parts[1] * 60 + parts[2]
    : parts.length === 2
      ? parts[0] * 60 + parts[1]
      : parts[0];
}

function format(seconds: number) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor(ms / 60_000) % 60;
  const secs = Math.floor(ms / 1000) % 60;
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)},${String(ms % 1000).padStart(3, "0")}`;
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}
