export interface LogFields {
  readonly event: string;
  readonly [key: string]: string | number | boolean | undefined;
}

export interface Logger {
  info(fields: LogFields): void;
  error(fields: LogFields): void;
}

export const silentLogger: Logger = {
  info(): void {},
  error(): void {},
};

/**
 * Structured logger. Callers pass only route/status/duration metadata; headers,
 * bodies, tokens, and key material are never included.
 */
export function createLogger(
  sink: { readonly info: (line: string) => void; readonly error: (line: string) => void } = {
    info: (line) => console.info(line),
    error: (line) => console.error(line),
  },
): Logger {
  function write(target: (line: string) => void, level: 'info' | 'error', fields: LogFields): void {
    try {
      target(JSON.stringify({ ts: new Date().toISOString(), level, ...fields }));
    } catch {}
  }

  return {
    info(fields: LogFields): void {
      write(sink.info, 'info', fields);
    },
    error(fields: LogFields): void {
      write(sink.error, 'error', fields);
    },
  };
}
