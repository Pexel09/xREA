import type { Severity } from '../analysis/reportModel';

/**
 * Phase 3 mock data — a believable small web app ("sample-web-app") with
 * planted leaks. In Phase 4 the same screens receive real `ScanReport`
 * items from the Phase 2 analyzers; only the data source changes.
 *
 * Totals are never typed in: every count on screen is derived from
 * `MOCK_FINDINGS` in `scanSequence.ts`.
 */

export const MOCK_PROJECT_NAME = 'sample-web-app';

export const MOCK_FILES: readonly string[] = [
  'src/main.ts',
  'src/config.ts',
  'src/api/client.ts',
  'src/api/types.ts',
  'src/features/auth/session.ts',
  'src/features/auth/password.ts',
  'src/features/billing/pricing.ts',
  'src/features/billing/checkout.ts',
  'src/features/reporting/export.ts',
  'src/features/analytics/track.ts',
  'src/components/CommentBox.tsx',
  'src/components/PricingTable.tsx',
  'src/components/LoginForm.tsx',
  'src/hooks/useSession.ts',
  'src/lib/format.ts',
  'src/lib/dates.ts',
  'src/lib/storage.ts',
  'src/workers/reportWorker.ts',
  'src/pages/Home.tsx',
  'index.html',
];

export type MockFindingCategory = 'secret' | 'vulnerability' | 'logic';
export type MockFindingSource = 'gitleaks' | 'semgrep' | 'llm';

export interface MockFinding {
  id: string;
  category: MockFindingCategory;
  severity: Severity;
  source: MockFindingSource;
  rule: string;
  title: string;
  explanation: string;
  file: string;
  line: number;
  column: number;
}

function mockLines(
  total: number,
  special: Record<number, string>,
): string[] {
  return Array.from({ length: total }, (_entry, index) => {
    const lineNumber = index + 1;
    return special[lineNumber] ?? `  // sample-web-app line ${lineNumber}`;
  });
}

/** Illustrative file contents for the browser-preview diff (Phase 5). */
export const MOCK_SNIPPETS: Record<string, string[]> = {
  // Dependency (OSV) findings point at line 1 of the lockfile/manifest.
  'package-lock.json': [
    '{',
    '  "name": "sample-web-app",',
    '  "lockfileVersion": 3,',
    '  "packages": {',
    '    "node_modules/widget": { "version": "1.0.0" }',
    '  }',
    '}',
  ],
  'package.json': [
    '{',
    '  "name": "sample-web-app",',
    '  "dependencies": { "widget": "1.0.0" }',
    '}',
  ],
  'src/config.ts': mockLines(8, { 6: "  apiKey: 'mock-key-not-real'," }),
  'src/features/reporting/export.ts': mockLines(45, {
    42: '  return eval(input);',
  }),
  'src/components/CommentBox.tsx': mockLines(20, {
    18: '  element.innerHTML = html;',
  }),
  'src/features/auth/password.ts': mockLines(13, {
    11: '  return createHash("md5").update(password).digest("hex");',
  }),
  'src/features/billing/pricing.ts': mockLines(26, {
    24: '  if (plan.trialDays > 14) applyDiscount(0.3);',
  }),
  'src/features/auth/session.ts': mockLines(33, {
    31: '  if (attempts > 5) lockFor(15 * 60);',
  }),
};

export const MOCK_FINDINGS: readonly MockFinding[] = [
  {
    id: 'mock-secret-config',
    category: 'secret',
    severity: 'critical',
    source: 'gitleaks',
    rule: 'generic-api-key',
    title: 'Hardcoded API key in client config',
    explanation:
      'Anyone who loads the app receives this key, so it cannot stay secret. Move the call behind your own server and rotate the exposed key.',
    file: 'src/config.ts',
    line: 6,
    column: 4,
  },
  {
    id: 'mock-secret-client',
    category: 'secret',
    severity: 'critical',
    source: 'gitleaks',
    rule: 'generic-api-key',
    title: 'Hardcoded token in API client',
    explanation:
      'The token ships inside the JavaScript bundle. Treat it as public: rotate it and scope whatever it unlocks to the least privilege.',
    file: 'src/api/client.ts',
    line: 14,
    column: 9,
  },
  {
    id: 'mock-vuln-eval',
    category: 'vulnerability',
    severity: 'high',
    source: 'semgrep',
    rule: 'xrea.dangerous-eval',
    title: 'eval() executes arbitrary code',
    explanation:
      'eval runs whatever string it is given. Anyone who can reach this input can run code in your users’ browsers.',
    file: 'src/features/reporting/export.ts',
    line: 42,
    column: 14,
  },
  {
    id: 'mock-vuln-innerhtml',
    category: 'vulnerability',
    severity: 'medium',
    source: 'semgrep',
    rule: 'xrea.dom-inner-html',
    title: 'User text assigned to innerHTML',
    explanation:
      'Assigning unescaped text to innerHTML lets a comment smuggle markup and script into the page.',
    file: 'src/components/CommentBox.tsx',
    line: 18,
    column: 5,
  },
  {
    id: 'mock-vuln-weakhash',
    category: 'vulnerability',
    severity: 'medium',
    source: 'semgrep',
    rule: 'xrea.weak-hash',
    title: 'Weak hash used for credential material',
    explanation:
      'Fast hashes are cheap to brute-force once the bundle and its data leak together. Use a dedicated password hash.',
    file: 'src/features/auth/password.ts',
    line: 11,
    column: 22,
  },
  {
    id: 'mock-logic-pricing',
    category: 'logic',
    severity: 'medium',
    source: 'llm',
    rule: 'llm.pricing-logic',
    title: 'Pricing rules exposed in the bundle',
    explanation:
      'Trial length, discount stacking and the upgrade trigger are readable logic. A competitor can copy the rules without asking.',
    file: 'src/features/billing/pricing.ts',
    line: 24,
    column: 3,
  },
  {
    id: 'mock-logic-session',
    category: 'logic',
    severity: 'medium',
    source: 'llm',
    rule: 'llm.session-logic',
    title: 'Session lifetime rules exposed',
    explanation:
      'Refresh thresholds and lockout timing are spelled out client-side, so an automated clone can mirror them exactly.',
    file: 'src/features/auth/session.ts',
    line: 31,
    column: 5,
  },
];
