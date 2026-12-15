import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkAllTools } from './toolAvailability.js';

/**
 * Live bridge test: spawns the NDJSON bridge as a real process (via Bun)
 * against the sample project and consumes its event stream. Skipped when
 * the external analyzers are missing, like the other live test.
 */

const bridgeEntry = fileURLToPath(new URL('./bridgeMain.ts', import.meta.url));
const sampleProject = fileURLToPath(
  new URL('../../fixtures/sample-project', import.meta.url),
);

const availability = await checkAllTools();
const toolsReady = availability.every((entry) => entry.available);

interface BridgeRun {
  exitCode: number;
  lines: Array<Record<string, unknown>>;
}

function runBridgeProcess(): Promise<BridgeRun> {
  return new Promise((resolve, reject) => {
    execFile(
      'bun',
      ['run', bridgeEntry, sampleProject],
      { timeout: 300_000, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout) => {
        const exitCode =
          error && typeof error.code === 'number' ? error.code : 0;
        if (error && typeof error.code !== 'number') {
          reject(error);
          return;
        }
        const lines = stdout
          .split('\n')
          .filter((line) => line.trim().length > 0)
          .map((line) => JSON.parse(line) as Record<string, unknown>);
        resolve({ exitCode, lines });
      },
    );
  });
}

describe('bridgeMain preview mode', () => {
  it('builds excerpts locally and redacts secret lines', async () => {
    const items = [
      {
        file: 'src/unsafe.ts',
        line: 7,
        column: 10,
        title: 'eval() executes arbitrary code',
        category: 'vulnerability',
      },
      {
        file: 'src/config.ts',
        line: 5,
        column: 3,
        title: 'config shape',
        category: 'vulnerability',
      },
      {
        file: 'src/config.ts',
        line: 6,
        column: 4,
        title: 'Hardcoded API key',
        category: 'secret',
      },
    ];

    const stdout = await new Promise<string>((resolve, reject) => {
      const child = spawn('bun', ['run', bridgeEntry, 'preview', sampleProject]);
      let out = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('preview bridge timed out'));
      }, 60_000);
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(out);
        else reject(new Error(`preview bridge exited ${code}: ${out}`));
      });
      child.stdin.write(JSON.stringify({ items }));
      child.stdin.end();
    });

    const message = JSON.parse(stdout.trim()) as {
      type: string;
      payload?: {
        findingsCount: number;
        files: Array<{ file: string; excerpts: Array<{ lines: Array<{ text: string }> }> }>;
      };
    };

    expect(message.type).toBe('preview');
    expect(message.payload?.findingsCount).toBe(2);
    expect(stdout).not.toContain('K9x2mP7qR4tY8wZ3vN6bH1jF5dS0aLcE2');
    expect(stdout).toContain('redacted');
    expect(stdout).toContain('eval(input)');
  }, 120_000);
});

describe('bridgeMain logic mode (fake Ollama server)', () => {
  let server: Server;
  let baseUrl: string;

  async function runLogicMode(
    env: Record<string, string>,
    bodyOverride?: Record<string, unknown>,
  ): Promise<{
    code: number | null;
    message: {
      type: string;
      code?: string;
      findings?: Array<{ file: string; line: number }>;
    };
  }> {
    return new Promise((resolve, reject) => {
      const child = spawn('bun', ['run', bridgeEntry, 'logic'], {
        env: { ...process.env, ...env },
      });
      let out = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('logic bridge timed out'));
      }, 60_000);
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        try {
          resolve({
            code,
            message: JSON.parse(out.trim()) as {
              type: string;
              code?: string;
              findings?: Array<{ file: string; line: number }>;
            },
          });
        } catch {
          reject(
            new Error(`logic bridge exited ${code} with unreadable output: ${out}`),
          );
        }
      });
      child.stdin.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.stdin.write(
        JSON.stringify(
          bodyOverride ?? {
            model: 'test-model',
            payload: {
            files: [
              {
                file: 'src/unsafe.ts',
                excerpts: [
                  {
                    findingLines: [7],
                    lines: [
                      { lineNumber: 7, text: 'return eval(input);', redacted: false },
                    ],
                  },
                ],
              },
            ],
            findingsCount: 1,
            totalChars: 21,
            estimatedTokens: 6,
          },
        }),
      );
      child.stdin.end();
    });
  }

  beforeAll(async () => {
    server = createServer((request, response) => {
      if (request.url === '/api/chat' && request.method === 'POST') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            message: {
              role: 'assistant',
              content: JSON.stringify({
                findings: [
                  {
                    file: 'src/unsafe.ts',
                    line: 7,
                    summary: 'eval exposes code execution logic.',
                    severity: 'high',
                  },
                  {
                    file: 'src/hallucinated.ts',
                    line: 1,
                    summary: 'Not in the approved preview.',
                    severity: 'low',
                  },
                ],
              }),
            },
          }),
        );
      } else if (
        request.url === '/chat/completions' &&
        request.method === 'POST' &&
        request.headers.authorization === 'Bearer test-key'
      ) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: JSON.stringify({
                    findings: [
                      {
                        file: 'src/unsafe.ts',
                        line: 7,
                        summary: 'eval exposes code execution logic.',
                        severity: 'medium',
                      },
                    ],
                  }),
                },
              },
            ],
          }),
        );
      } else if (
        request.url === '/v1/messages' &&
        request.method === 'POST' &&
        request.headers['x-api-key'] === 'test-key'
      ) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  findings: [
                    {
                      file: 'src/unsafe.ts',
                      line: 7,
                      summary: 'eval exposes code execution logic.',
                      severity: 'low',
                    },
                  ],
                }),
              },
            ],
          }),
        );
      } else {
        response.writeHead(404);
        response.end();
      }
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('fake Ollama server did not bind');
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  it('returns only findings inside the approved preview', async () => {
    const { code, message } = await runLogicMode({
      XREA_OLLAMA_BASE_URL: baseUrl,
    });

    expect(code).toBe(0);
    expect(message.type).toBe('logic-result');
    expect(message.findings).toEqual([
      expect.objectContaining({ file: 'src/unsafe.ts', line: 7 }),
    ]);
  }, 120_000);

  it('calls OpenAI-compatible endpoints with the configured key', async () => {
    const { code, message } = await runLogicMode(
      { XREA_OPENAI_BASE_URL: baseUrl },
      {
        providerId: 'openai',
        model: 'gpt-test',
        apiKey: 'test-key',
        payload: {
          files: [
            {
              file: 'src/unsafe.ts',
              excerpts: [
                {
                  findingLines: [7],
                  lines: [
                    { lineNumber: 7, text: 'return eval(input);', redacted: false },
                  ],
                },
              ],
            },
          ],
          findingsCount: 1,
          totalChars: 21,
          estimatedTokens: 6,
        },
      },
    );

    expect(code).toBe(0);
    expect(message.findings).toEqual([
      expect.objectContaining({ file: 'src/unsafe.ts', severity: 'medium' }),
    ]);
  }, 120_000);

  it('calls the Anthropic messages endpoint with the configured key', async () => {
    const { code, message } = await runLogicMode(
      { XREA_ANTHROPIC_BASE_URL: baseUrl },
      {
        providerId: 'anthropic',
        model: 'claude-test',
        apiKey: 'test-key',
        payload: {
          files: [
            {
              file: 'src/unsafe.ts',
              excerpts: [
                {
                  findingLines: [7],
                  lines: [
                    { lineNumber: 7, text: 'return eval(input);', redacted: false },
                  ],
                },
              ],
            },
          ],
          findingsCount: 1,
          totalChars: 21,
          estimatedTokens: 6,
        },
      },
    );

    expect(code).toBe(0);
    expect(message.findings).toEqual([
      expect.objectContaining({ file: 'src/unsafe.ts', severity: 'low' }),
    ]);
  }, 120_000);

  it('reports an unreachable Ollama instead of hanging', async () => {
    const { code, message } = await runLogicMode({
      XREA_OLLAMA_BASE_URL: 'http://127.0.0.1:1',
    });

    expect(code).toBe(1);
    expect(message.type).toBe('error');
    expect(message.code).toBe('ollama_unreachable');
  }, 120_000);
});

describe.skipIf(!toolsReady)('bridgeMain NDJSON protocol (live)', () => {
  it('streams progress then a redacted result', async () => {
    const { exitCode, lines } = await runBridgeProcess();

    expect(exitCode).toBe(0);

    const types = lines.map((line) => line.type);
    expect(types[0]).toBe('progress');
    expect(types.at(-1)).toBe('result');

    const enumerated = lines.find(
      (line) =>
        line.type === 'progress' &&
        (line.event as { type?: string } | undefined)?.type ===
          'files-enumerated',
    );
    expect(enumerated).toBeDefined();

    const result = lines.at(-1) as { report?: { items?: unknown[] } };
    expect(result.report?.items?.length).toBeGreaterThan(0);
    expect(JSON.stringify(lines)).not.toContain(
      'K9x2mP7qR4tY8wZ3vN6bH1jF5dS0aLcE2',
    );
  }, 300_000);
});
