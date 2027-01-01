export const AUDIO_ROLES = ["dialogue", "music", "effects", "voiceover", "ambience"] as const;
export type AudioRole = (typeof AUDIO_ROLES)[number];
export interface AudioRoleMix {
  gain: number;
  muted: boolean;
  solo: boolean;
}
export type AudioRoleSettings = Record<AudioRole, AudioRoleMix>;
export type AudioMeterState = Record<AudioRole, { peak: number; rms: number; clipped: boolean }>;

export function defaultAudioRoles(): AudioRoleSettings {
  return Object.fromEntries(
    AUDIO_ROLES.map((role) => [role, { gain: 0, muted: false, solo: false }]),
  ) as AudioRoleSettings;
}

export function defaultAudioMeters(): AudioMeterState {
  return Object.fromEntries(AUDIO_ROLES.map((role) => [role, { peak: 0, rms: 0, clipped: false }])) as AudioMeterState;
}

export function normalizeAudioRoles(value?: Partial<AudioRoleSettings>) {
  const defaults = defaultAudioRoles();
  for (const role of AUDIO_ROLES) defaults[role] = { ...defaults[role], ...value?.[role] };
  return defaults;
}
