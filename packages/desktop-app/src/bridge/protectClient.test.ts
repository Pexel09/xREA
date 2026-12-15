import { describe, expect, it, vi } from 'vitest';
import {
  createMockProtectTransport,
  createTauriProtectTransport,
} from './protectClient';

const findings = [{ file: 'src/features/billing/pricing.ts' }];

describe('createMockProtectTransport', () => {
  it('previews generated targets and a fake outcome', async () => {
    const transport = createMockProtectTransport();

    const preview = await transport.previewConfig(null, findings);
    expect(preview.configExists).toBe(false);
    expect(preview.addedTargets.map((t) => t.name)).toEqual(['features-billing']);
    expect(preview.proposedText).toContain('features-billing');

    const outcome = await transport.runProtect(null, findings);
    expect(outcome.build.matchedModules).toBeGreaterThanOrEqual(1);
    expect(outcome.build.buildId.length).toBeGreaterThan(0);
  });
});

describe('createTauriProtectTransport', () => {
  it('invokes preview_config and run_protect', async () => {
    const invokeFn = vi
      .fn()
      .mockResolvedValueOnce({
        configFile: 'shield.config.ts',
        configExists: false,
        proposedText: 'export default {};',
        addedTargets: [],
        modifiedTargets: [],
        warnings: [],
      })
      .mockResolvedValueOnce({
        configFile: 'shield.config.ts',
        backupFile: null,
        addedTargetNames: ['features-billing'],
        build: {
          buildId: 'build-1',
          configHash: 'abc',
          seedFingerprint: 'fp',
          injection: 'external',
          runtimeAsset: 'shield.js',
          matchedModules: 2,
          targets: [
            { name: 'features-billing', matchedModules: 2, durationMs: 5, overlaps: 0 },
          ],
          warnings: [],
          manifestPath: 'C:\\p\\.xrea\\manifest.json',
          reportPath: 'C:\\p\\.xrea\\report.json',
          outDir: 'C:\\p\\dist',
        },
      });

    const transport = createTauriProtectTransport(invokeFn);
    await transport.previewConfig('C:\\proj', findings);
    const outcome = await transport.runProtect('C:\\proj', findings);

    expect(invokeFn).toHaveBeenCalledWith('preview_config', {
      root: 'C:\\proj',
      findings,
      preset: 'balanced',
    });
    expect(invokeFn).toHaveBeenCalledWith('run_protect', {
      root: 'C:\\proj',
      findings,
      preset: 'balanced',
    });
    expect(outcome.build.buildId).toBe('build-1');
  });
});
