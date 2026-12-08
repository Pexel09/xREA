import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { save as saveDialog } from '@tauri-apps/plugin-dialog';
import { z } from 'zod';
import type { ManifestSummary } from '../reports/reportDocument';
import { hasTauriInternals } from './appVersion';

/**
 * Report export transport: read the protect build's hash manifest and save
 * the assembled report JSON. Desktop writes through the native save dialog
 * + a Rust file write; browser preview downloads a Blob instead.
 */

export const manifestSummarySchema = z.object({
  assets: z.array(
    z.object({
      fileName: z.string(),
      sha256: z.string(),
    }),
  ),
});
export type { ManifestSummary };

export interface ReportTransport {
  dataSource: 'bridge' | 'mock';
  readManifest: (path: string | null) => Promise<ManifestSummary | null>;
  saveTextFile: (suggestedName: string, content: string) => Promise<string | null>;
}

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

export function createMockReportTransport(): ReportTransport {
  return {
    dataSource: 'mock',
    async readManifest(path) {
      if (path === null) return null;
      return {
        assets: [
          {
            fileName: 'assets/index-mock.js',
            sha256: 'mocksha25600000000000000000000000000000000000000000000000',
          },
        ],
      };
    },
    async saveTextFile(suggestedName, content) {
      if (
        typeof URL === 'undefined' ||
        typeof URL.createObjectURL !== 'function' ||
        typeof document === 'undefined'
      ) {
        return null;
      }
      const blob = new Blob([content], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = suggestedName;
        anchor.click();
      } finally {
        URL.revokeObjectURL(url);
      }
      return suggestedName;
    },
  };
}

export interface TauriReportDeps {
  invokeFn?: InvokeFn;
  saveDialogFn?: (options: {
    defaultPath?: string;
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => Promise<string | null>;
}

export function createTauriReportTransport(
  deps: TauriReportDeps = {},
): ReportTransport {
  const invokeFn: InvokeFn =
    deps.invokeFn ?? ((cmd, args) => tauriInvoke(cmd, args));
  const saveDialogFn =
    deps.saveDialogFn ??
    ((options) => saveDialog(options));

  return {
    dataSource: 'bridge',
    async readManifest(path) {
      if (path === null) return null;
      const raw = await invokeFn('read_manifest', { path });
      return manifestSummarySchema.parse(raw);
    },
    async saveTextFile(suggestedName, content) {
      const selected = await saveDialogFn({
        defaultPath: suggestedName,
        filters: [{ name: 'JSON report', extensions: ['json'] }],
      });
      if (selected === null) return null;
      await invokeFn('write_text_file', { path: selected, content });
      return selected;
    },
  };
}

export function createReportTransport(): ReportTransport {
  const inTauri =
    typeof window !== 'undefined' && hasTauriInternals(window);
  return inTauri ? createTauriReportTransport() : createMockReportTransport();
}
