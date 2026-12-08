import { describe, expect, it, vi } from 'vitest';
import {
  FALLBACK_APP_VERSION,
  fetchAppVersion,
  hasTauriInternals,
  parseAppVersion,
} from './appVersion';

describe('parseAppVersion', () => {
  it('accepts a well-formed version payload', () => {
    expect(parseAppVersion({ name: 'xREA', version: '0.0.0' })).toEqual({
      name: 'xREA',
      version: '0.0.0',
    });
  });

  it('rejects malformed payloads instead of trusting the boundary', () => {
    expect(() => parseAppVersion({ name: 'xREA' })).toThrow();
    expect(() => parseAppVersion({ name: '', version: '0.0.0' })).toThrow();
    expect(() => parseAppVersion(null)).toThrow();
    expect(() => parseAppVersion('0.0.0')).toThrow();
  });
});

describe('hasTauriInternals', () => {
  it('detects the Tauri v2 window global', () => {
    expect(hasTauriInternals({ __TAURI_INTERNALS__: {} })).toBe(true);
  });

  it('returns false outside Tauri', () => {
    expect(hasTauriInternals({})).toBe(false);
    expect(hasTauriInternals(null)).toBe(false);
    expect(hasTauriInternals(undefined)).toBe(false);
    expect(hasTauriInternals('window')).toBe(false);
  });
});

describe('fetchAppVersion', () => {
  it('returns the validated fallback outside Tauri without invoking', async () => {
    const invoke = vi.fn();

    const result = await fetchAppVersion({ invoke, inTauri: false });

    expect(result).toEqual(FALLBACK_APP_VERSION);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('invokes the app_version command and validates the response', async () => {
    const invoke = vi.fn().mockResolvedValue({ name: 'xREA', version: '1.2.3' });

    const result = await fetchAppVersion({ invoke, inTauri: true });

    expect(invoke).toHaveBeenCalledWith('app_version');
    expect(result).toEqual({ name: 'xREA', version: '1.2.3' });
  });

  it('rejects an invalid payload returned by the native side', async () => {
    const invoke = vi.fn().mockResolvedValue({ unexpected: true });

    await expect(fetchAppVersion({ invoke, inTauri: true })).rejects.toThrow();
  });
});
