import type { AudioMeterState, EditorSettings } from "./types";
import type { AudioRole } from "../protocol/engine-protocol";

export const AUDIO_ROLES: AudioRole[] = ["dialogue", "music", "effects", "voiceover", "ambience"];

export function defaultAudioRoles(): EditorSettings["audioRoles"] {
  return Object.fromEntries(AUDIO_ROLES.map((role) => [role, { gain: 0, muted: false, solo: false }])) as EditorSettings["audioRoles"];
}

export function defaultAudioMeters(): AudioMeterState {
  return Object.fromEntries(AUDIO_ROLES.map((role) => [role, { peak: 0, rms: 0, clipped: false }])) as AudioMeterState;
}

export function normalizeAudioRoles(value?: Partial<EditorSettings["audioRoles"]>) {
  const defaults = defaultAudioRoles();
  for (const role of AUDIO_ROLES) defaults[role] = { ...defaults[role], ...value?.[role] };
  return defaults;
}
