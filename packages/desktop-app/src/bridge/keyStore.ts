import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import type { LlmProviderId } from '../llm/providers';
import { hasTauriInternals } from './appVersion';

/**
 * API key storage. Desktop: Windows Credential Manager via the Rust
 * `keyring` commands — keys never touch the frontend beyond the moment
 * the user types them, and never land in config or local storage.
 * Browser preview: an in-memory map for this session only, labelled mock.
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
  return inTauri ? createTauriKeyStore() : createMockKeyStore();
}
