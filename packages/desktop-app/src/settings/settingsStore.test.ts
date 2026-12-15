import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '../llm/consent';
import { loadSettings, saveSettings, DEFAULT_SETTINGS } from './settingsStore';

describe('settings store', () => {
  it('defaults to local Ollama, balanced protection, telemetry off', () => {
    const storage = createMemoryStorage();
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.telemetryOptIn).toBe(false);
    expect(DEFAULT_SETTINGS.defaultProviderId).toBe('ollama');
  });

  it('round-trips updates and falls back on malformed storage', () => {
    const storage = createMemoryStorage();
    saveSettings(storage, {
      ...DEFAULT_SETTINGS,
      defaultProviderId: 'openai',
      protectionPreset: 'aggressive',
      telemetryOptIn: true,
    });

    const loaded = loadSettings(storage);
    expect(loaded.defaultProviderId).toBe('openai');
    expect(loaded.protectionPreset).toBe('aggressive');
    expect(loaded.telemetryOptIn).toBe(true);

    storage.setItem('xrea.settings.v1', '{"protectionPreset":"extreme"}');
    expect(loadSettings(storage).protectionPreset).toBe('balanced');
  });

  it('ships the onboarding tour visible for fresh installs only', () => {
    const storage = createMemoryStorage();
    // Fresh install: the tour has not been seen yet.
    expect(loadSettings(storage).onboardingTourCompleted).toBe(false);

    // Completing the tour persists, and survives reload.
    saveSettings(storage, {
      ...DEFAULT_SETTINGS,
      onboardingTourCompleted: true,
    });
    expect(loadSettings(storage).onboardingTourCompleted).toBe(true);

    // Saved settings from before this field existed default to completed,
    // so updating the app never interrupts existing users with the tour.
    storage.setItem(
      'xrea.settings.v1',
      '{"defaultProviderId":"ollama","defaultModelByProvider":{},"protectionPreset":"balanced","telemetryOptIn":false}',
    );
    expect(loadSettings(storage).onboardingTourCompleted).toBe(true);
  });
});
