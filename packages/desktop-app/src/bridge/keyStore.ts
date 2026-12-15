import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import type { LlmProviderId } from '../llm/providers';
import { hasTauriInternals } from './appVersion';

/**
 * API key storage. Desktop: Windows Credential Manager via the Rust
 * `keyring` commands — keys never touch the frontend beyond the moment
 * the user types them, and never land in config or local storage.
 * Browser preview: a localStorage-backed store under the xrea.api-key.
 * prefix so keys survive reloads there too (preview only, not the OS
 * keychain), falling back to an in-memory map when storage is unavailable.
 */

export interface KeyStoreTransport {
  dataSource: 'bridge' | 'mock';
  hasApiKey: (providerId: LlmProviderId) => Promise<boolean>;
  setApiKey: (providerId: LlmProviderId, value: string) => Promise<void>;
  deleteApiKey: (providerId: LlmProviderId) => Promise<void>;
}

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

export function createMockKeyStore(): KeyStoreTransport {
  const keys = new Map<string, string>();
  return {
    dataSource: 'mock',
    async hasApiKey(providerId) {
      return keys.has(providerId);
    },
    async setApiKey(providerId, value) {
      keys.set(providerId, value);
    },
    async deleteApiKey(providerId) {
      keys.delete(providerId);
    },
  };
}

const KEY_STORAGE_PREFIX = 'xrea.api-key.';

/**
 * Browser-preview key store. Persists per-provider keys in localStorage so
 * saving a key survives a reload in the vite preview. Only used outside
 * Tauri; the packaged desktop app uses the Credential Manager bridge.
 */
export function createPreviewKeyStore(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): KeyStoreTransport {
  if (storage === null) return createMockKeyStore();
  const readKey = (providerId: string): string | null => {
    try {
      return storage.getItem(KEY_STORAGE_PREFIX + providerId);
    } catch {
      return null;
    }
  };
  return {
    dataSource: 'mock',
    async hasApiKey(providerId) {
      return readKey(providerId) !== null;
    },
    async setApiKey(providerId, value) {
      try {
        storage.setItem(KEY_STORAGE_PREFIX + providerId, value);
      } catch {
        throw new Error(
          'Browser storage is unavailable; the key was not saved.',
        );
      }
    },
    async deleteApiKey(providerId) {
      try {
        storage.removeItem(KEY_STORAGE_PREFIX + providerId);
      } catch {
        // Removal failure is harmless here; nothing else to do.
      }
    },
  };
}

export function createTauriKeyStore(
  invokeFn: InvokeFn = (cmd, args) => tauriInvoke(cmd, args),
): KeyStoreTransport {
  return {
    dataSource: 'bridge',
    async hasApiKey(providerId) {
      const raw = await invokeFn('has_api_key', { provider: providerId });
      return raw === true;
    },
    async setApiKey(providerId, value) {
      await invokeFn('set_api_key', { provider: providerId, value });
    },
    async deleteApiKey(providerId) {
      await invokeFn('delete_api_key', { provider: providerId });
    },
  };
}

export function createKeyStore(): KeyStoreTransport {
  const inTauri =
    typeof window !== 'undefined' && hasTauriInternals(window);
  if (inTauri) return createTauriKeyStore();
  try {
    return createPreviewKeyStore(window.localStorage);
  } catch {
    return createMockKeyStore();
  }
}
