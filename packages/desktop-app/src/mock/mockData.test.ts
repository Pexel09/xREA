import { describe, expect, it } from 'vitest';
import { MOCK_FILES, MOCK_FINDINGS } from './mockData';

describe('mock data consistency', () => {
  it('every finding points at a file in the mock project', () => {
    for (const finding of MOCK_FINDINGS) {
      expect(MOCK_FILES).toContain(finding.file);
    }
  });

  it('has unique ids and positive line numbers', () => {
    const ids = MOCK_FINDINGS.map((finding) => finding.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const finding of MOCK_FINDINGS) {
      expect(finding.line).toBeGreaterThan(0);
      expect(finding.explanation.length).toBeGreaterThan(0);
    }
  });

  it('covers every finding category the UI renders', () => {
    const categories = new Set(MOCK_FINDINGS.map((finding) => finding.category));
    expect(categories).toEqual(new Set(['secret', 'vulnerability', 'logic']));
  });
});
