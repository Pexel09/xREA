import { describe, expect, it } from 'vitest';
import { readJsonBody } from './body.js';

function jsonRequest(body: ReadableStream<Uint8Array>): Request {
  return new Request('http://localhost/v1/report', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    duplex: 'half',
  });
}

function streamOf(chunks: string[], onCancel?: () => void): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let index = 0;

  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[index];

      if (chunk === undefined) {
        controller.close();
        return;
      }

      index += 1;
      controller.enqueue(encoder.encode(chunk));
    },
    cancel() {
      onCancel?.();
    },
  });
}

describe('readJsonBody', () => {
  it('parses a streamed JSON body', async () => {
    const result = await readJsonBody(jsonRequest(streamOf(['{"a":', '1}'])), 1024);

    expect(result).toEqual({ ok: true, value: { a: 1 } });
  });

  it('cancels the reader and returns 413 once streamed bytes exceed the limit', async () => {
    let cancelled = false;
    const body = streamOf(['{"a":"', 'x'.repeat(64), '"}'], () => {
      cancelled = true;
    });
    const result = await readJsonBody(jsonRequest(body), 16);

    expect(result).toEqual({
      ok: false,
      status: 413,
      error: 'payload_too_large',
    });
    expect(cancelled).toBe(true);
  });

  it('counts multibyte characters by original bytes', async () => {
    const result = await readJsonBody(jsonRequest(streamOf(['{"é":"éééé"}'])), 12);

    expect(result.ok).toBe(false);
  });
});
