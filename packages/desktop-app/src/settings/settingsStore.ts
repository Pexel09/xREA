import { z } from 'zod';
import type { ConsentStorage } from '../llm/consent';
import type { LlmProviderId } from '../llm/providers';

/**
 * Desktop settings persisted in WebView2 local storage (no secrets — API
 * keys live in Windows Credential Manager, never here). Defaults are the
 * privacy-safe ones: local Ollama, balanced protection, telemetry off.
 */

export const desktopSettingsSchema = z.object({
  defaultProviderId: z.enum(['ollama', 'openrouter', 'anthropic', 'openai']),
  defaultModelByProvider: z.record(z.string(), z.string()),
  protectionPreset: z.enum(['light', 'balanced', 'aggressive']),
  telemetryOptIn: z.boolean(),
  // Watchtower & seal engine (defaults keep previously saved settings valid).
  sealedOutputDirectory: z.string().default(''),
  buildSeed: z.string().default(''),
  preBuildWatchtowerHook: z.boolean().default(false),
  strictTamperHalt: z.boolean().default(false),
  // CI/CD gate.
  ciFailThreshold: z.union([z.literal(25), z.literal(40), z.literal(70)]).default(40),
  uploadSarifToGithub: z.boolean().default(false),
  // First-run onboarding tour. The schema default (true) only applies to
  // previously saved settings that predate this field, so an update never
  // interrupts existing users; DEFAULT_SETTINGS ships false so a fresh
  // install sees the tour once.
  onboardingTourCompleted: z.boolean().default(true),
});
export type DesktopSettings = z.infer<typeof desktopSettingsSchema>;

export const DEFAULT_SETTINGS: DesktopSettings = {
  defaultProviderId: 'ollama',
  defaultModelByProvider: {},
  protectionPreset: 'balanced',
  telemetryOptIn: false,
  sealedOutputDirectory: '',
  buildSeed: '',
  preBuildWatchtowerHook: false,
  strictTamperHalt: false,
  ciFailThreshold: 40,
  uploadSarifToGithub: false,
  onboardingTourCompleted: false,
};

const STORAGE_KEY = 'xrea.settings.v1';

export function loadSettings(storage: ConsentStorage): DesktopSettings {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) return { ...DEFAULT_SETTINGS };
    const parsed = desktopSettingsSchema.safeParse(JSON.parse(raw) as unknown);
    return parsed.success ? parsed.data : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(
  storage: ConsentStorage,
  settings: DesktopSettings,
): DesktopSettings {
  const parsed = desktopSettingsSchema.parse(settings);
  storage.setItem(STORAGE_KEY, JSON.stringify(parsed));
  return parsed;
}

export type { LlmProviderId };
