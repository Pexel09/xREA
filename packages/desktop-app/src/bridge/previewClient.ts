import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { buildPreview, previewPayloadSchema } from '../llm/preview';
import type { PreviewFindingInput, PreviewPayload } from '../llm/preview';
import { MOCK_SNIPPETS } from '../mock/mockData';
import { hasTauriInternals } from './appVersion';

/**
 * Builds the exact-diff preview of what a model would receive.
 * Desktop: the Rust shell runs the bridge in `preview` mode against the
 * real project files. Browser preview: the same pure builder over the
 * mock sample project. Building a preview sends nothing to any model.
 */

export interface PreviewTransport {
  dataSource: 'bridge' | 'mock';
  buildPreview: (
    root: string | null,
    findings: readonly PreviewFindingInput[],
  ) => Promise<PreviewPayload>;
}

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

export function createMockPreviewTransport(): PreviewTransport {
  return {
    dataSource: 'mock',
    async buildPreview(_root, findings) {
      return buildPreview(findings, {
        getLines: (file) => MOCK_SNIPPETS[file] ?? null,
      });
    },
  };
}

export function createTauriPreviewTransport(
  invokeFn: InvokeFn = (cmd, args) => tauriInvoke(cmd, args),
): PreviewTransport {
  return {
    dataSource: 'bridge',
    async buildPreview(root, findings) {
      const raw = await invokeFn('preview_snippets', {
        root: root ?? '',
        items: findings,
      });
      return previewPayloadSchema.parse(raw);
    },
  };
}

export function createPreviewTransport(): PreviewTransport {
  const inTauri =
    typeof window !== 'undefined' && hasTauriInternals(window);
  return inTauri ? createTauriPreviewTransport() : createMockPreviewTransport();
}
