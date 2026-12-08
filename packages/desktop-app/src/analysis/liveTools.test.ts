import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkAllTools } from './toolAvailability.js';
import { scanProject } from './scan.js';

/**
 * Live integration: runs the real gitleaks/semgrep binaries against the
 * sample fixture. Skipped (not failed) when either binary is absent, so CI
 * without the tools stays green while developer machines get real coverage.
 */

// Lives under fixtures/, not test/: semgrep's built-in default ignores
// skip test/ tree targets, which would hide the planted patterns.
const sampleProject = fileURLToPath(new URL('../../fixtures/sample-project', import.meta.url));

const availability = await checkAllTools();
const toolsReady = availability.every((entry) => entry.available);

describe.skipIf(!toolsReady)('live gitleaks + semgrep against the sample project', () => {
  it('finds the planted fake secret and unsafe patterns, without leaking the secret', async () => {
    const report = await scanProject(sampleProject);

    expect(report.tools.every((tool) => tool.status === 'ok')).toBe(true);

    const secret = report.items.find((item) => item.kind === 'secret');
    expect(secret).toBeDefined();
    expect(secret?.file).toBe('src/config.ts');

    const rules = new Set(report.items.map((item) => item.rule));
    expect(rules.has('xrea.dangerous-eval')).toBe(true);
    expect(rules.has('xrea.dom-inner-html')).toBe(true);

    expect(JSON.stringify(report)).not.toContain(
      'K9x2mP7qR4tY8wZ3vN6bH1jF5dS0aLcE2',
    );
  }, 300_000);
});
