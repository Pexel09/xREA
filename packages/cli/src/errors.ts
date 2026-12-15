import { ShieldConfigError } from '@xrea/config-schema';

export type CliErrorCode =
  | 'CONFIG'
  | 'FLAGS'
  | 'VITE'
  | 'MATCH'
  | 'OBFUSCATE'
  | 'INJECT'
  | 'MANIFEST'
  | 'BUILD'
  | 'INIT'
  | 'DOCTOR';

export class CliError extends Error {
  readonly code: CliErrorCode;
  readonly details: readonly string[];
  readonly exitCode: number;

  constructor(
    code: CliErrorCode,
    message: string,
    details: readonly string[] = [],
    exitCode = 1,
  ) {
    super(message);

    this.name = 'CliError';
    this.code = code;
    this.details = details;
    this.exitCode = exitCode;
  }
}

function formatShieldConfigError(error: ShieldConfigError): string {
  return [
    'Invalid xREA configuration.',
    ...error.issues.map((issue) => `  - ${issue.path}: ${issue.message}`),
  ].join('\n');
}

export function formatCliError(error: unknown): string {
  if (error instanceof CliError) {
    return [error.message, ...error.details.map((detail) => `  - ${detail}`)].join('\n');
  }

  if (error instanceof ShieldConfigError) {
    return formatShieldConfigError(error);
  }

  return 'Unexpected xREA error.';
}

export function toCliError(
  error: unknown,
  code: CliErrorCode,
  message: string,
): CliError {
  if (error instanceof CliError) {
    return error;
  }

  if (error instanceof ShieldConfigError) {
    return new CliError(
      'CONFIG',
      'Invalid xREA configuration.',
      error.issues.map((issue) => `${issue.path}: ${issue.message}`),
    );
  }

  return new CliError(code, message);
}
