import { describe, expect, it } from 'vitest';
import {
  loadConsent,
  parseConsentRecord,
  revokeConsent,
  saveConsent,
  createMemoryStorage,
} from './consent';

describe('consent store', () => {
  it('saves and loads a per-project record', () => {
    const storage = createMemoryStorage();
    const saved = saveConsent(
      storage,
      {
        projectKey: 'C:\\Projects\\app',
        providerId: 'openai',
        modelId: 'gpt-example',
      },
      new Date('2026-12-08T10:00:00.000Z'),
    );

    expect(saved.consentedAt).toBe('2026-12-08T10:00:00.000Z');
    expect(loadConsent(storage, 'C:\\Projects\\app')).toEqual(saved);
    expect(loadConsent(storage, 'C:\\Projects\\other')).toBeNull();
  });

  it('revokes only the targeted project', () => {
    const storage = createMemoryStorage();
    saveConsent(storage, { projectKey: 'a', providerId: 'ollama', modelId: 'm1' });
    saveConsent(storage, { projectKey: 'b', providerId: 'ollama', modelId: 'm2' });

    revokeConsent(storage, 'a');

    expect(loadConsent(storage, 'a')).toBeNull();
    expect(loadConsent(storage, 'b')?.modelId).toBe('m2');
  });
});

describe('parseConsentRecord', () => {
  it('rejects malformed records instead of trusting storage', () => {
    expect(parseConsentRecord({ providerId: 'openai' })).toBeNull();
    expect(parseConsentRecord(null)).toBeNull();
    expect(parseConsentRecord('junk')).toBeNull();
  });
});
