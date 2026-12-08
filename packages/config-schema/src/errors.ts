import type { ZodIssue } from 'zod';

export interface ShieldConfigIssue {
  readonly code: string;
  readonly path: string;
  readonly message: string;
}

function formatPath(path: readonly PropertyKey[]): string {
  if (path.length === 0) {
    return '<root>';
  }

  let formatted = '';

  for (const segment of path) {
    if (typeof segment === 'number') {
      formatted += `[${segment}]`;
      continue;
    }

    formatted += formatted.length === 0 ? String(segment) : `.${String(segment)}`;
  }

  return formatted;
}

export class ShieldConfigError extends Error {
  readonly issues: readonly ShieldConfigIssue[];

  constructor(issues: readonly ZodIssue[]) {
    super('Invalid xREA configuration.');

    this.name = 'ShieldConfigError';
    this.issues = issues.map((issue) => ({
      code: issue.code,
      path: formatPath(issue.path),
      message: issue.message,
    }));
  }
}
