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
});
