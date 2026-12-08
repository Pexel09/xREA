import { describe, expect, it, vi } from 'vitest';
import {
  createMockPreviewTransport,
  createTauriPreviewTransport,
} from './previewClient';
import type { PreviewFindingInput } from '../llm/preview';

const findings: PreviewFindingInput[] = [
  {
    file: 'src/features/reporting/export.ts',
    line: 42,
    column: 14,
    title: 'eval() executes arbitrary code',
    category: 'vulnerability',
  },
];

describe('createMockPreviewTransport', () => {
  it('builds the preview from the mock sample project', async () => {
    const transport = createMockPreviewTransport();
    const payload = await transport.buildPreview(null, findings);

    expect(transport.dataSource).toBe('mock');
    expect(payload.findingsCount).toBe(1);
    expect(JSON.stringify(payload)).toContain('eval(input)');
  });
});

describe('createTauriPreviewTransport', () => {
  it('invokes preview_snippets and validates the payload', async () => {
    const payload = {
      files: [
        {
          file: 'src/unsafe.ts',
          excerpts: [
            {
              findingLines: [7],
              lines: [{ lineNumber: 7, text: 'return eval(input);', redacted: false }],
            },
          ],
        },
      ],
      findingsCount: 1,
      totalChars: 21,
      estimatedTokens: 6,
    };
    const invokeFn = vi.fn().mockResolvedValue(payload);
    const transport = createTauriPreviewTransport(invokeFn);

    const result = await transport.buildPreview('C:\\proj', findings);

    expect(invokeFn).toHaveBeenCalledWith('preview_snippets', {
      root: 'C:\\proj',
      items: findings,
    });
    expect(result.findingsCount).toBe(1);
  });

  it('rejects malformed payloads from the bridge', async () => {
    const transport = createTauriPreviewTransport(
      vi.fn().mockResolvedValue({ files: 'nope' }),
    );

    await expect(transport.buildPreview(null, findings)).rejects.toThrow();
  });
});
