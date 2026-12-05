const MIN_INSPECTOR_DISTANCE = 0.05;
const MAX_INSPECTOR_DISTANCE = 100_000;

export function inspectorDollyDistance(distance: number, deltaY: number) {
  if (!Number.isFinite(distance) || !Number.isFinite(deltaY)) return MIN_INSPECTOR_DISTANCE;
  const scale = Math.exp(Math.max(-1.5, Math.min(1.5, deltaY * 0.0015)));
  return Math.max(MIN_INSPECTOR_DISTANCE, Math.min(MAX_INSPECTOR_DISTANCE, Math.max(0, distance) * scale));
}
