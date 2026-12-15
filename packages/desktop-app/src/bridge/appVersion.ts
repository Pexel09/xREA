import { z } from 'zod';
import { invoke } from '@tauri-apps/api/core';

/**
 * Typed bridge to the Rust `app_version` command.
 *
 * The frontend never imports the xREA engine packages directly; every native
 * capability goes through a Tauri command validated at this boundary with Zod.
 * When the page runs outside Tauri (plain `vite dev` in a browser) commands are
 * unavailable, so a local fallback is returned instead of throwing.
 */

export const appVersionSchema = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
});

export type AppVersion = z.infer<typeof appVersionSchema>;

/**
 * Fallback used in browser-only development. Keep `version` in sync with the
 * `version` field in src-tauri/Cargo.toml and tauri.conf.json.
 */
export const FALLBACK_APP_VERSION: AppVersion = {
  name: 'xREA',
  version: '0.1.0',
};

type InvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

export function parseAppVersion(value: unknown): AppVersion {
  return appVersionSchema.parse(value);
}

/** Tauri v2 exposes its internals on `window.__TAURI_INTERNALS__`. */
export function hasTauriInternals(candidate: unknown): boolean {
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    '__TAURI_INTERNALS__' in candidate
  );
}

export interface AppVersionBridgeDeps {
  invoke: InvokeFn;
  inTauri: boolean;
}

export async function fetchAppVersion(
  deps: AppVersionBridgeDeps,
): Promise<AppVersion> {
  if (!deps.inTauri) {
    return parseAppVersion(FALLBACK_APP_VERSION);
  }

  const raw = await deps.invoke<unknown>('app_version');
  return parseAppVersion(raw);
}

/** Default bridge bound to the real Tauri `invoke`. */
export function getAppVersion(): Promise<AppVersion> {
  const inTauri =
    typeof window !== 'undefined' && hasTauriInternals(window);

  return fetchAppVersion({
    invoke: invoke as InvokeFn,
    inTauri,
  });
}
