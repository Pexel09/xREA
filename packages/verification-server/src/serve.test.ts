import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import { serve, type RunningServer } from './serve.js';

let running: RunningServer | undefined;

afterEach(async () => {
  await running?.close();
  running = undefined;
});

function app(): Hono {
  const instance = new Hono();

  instance.get('/healthz', (c) => c.json({ status: 'ok' }));
  instance.get('/cookies', (c) => {
    c.header('Set-Cookie', 'a=1; Path=/', { append: true });
    c.header('Set-Cookie', 'b=2; Path=/', { append: true });

    return c.json({ ok: true });
  });
  instance.post('/echo', async (c) => {
    const body = (await c.req.json()) as Record<string, unknown>;

    return c.json({ echoed: body, authorization: c.req.header('authorization') ?? null });
  });
  instance.notFound((c) => c.json({ error: 'not_found' }, 404));

  return instance;
}

describe('serve', () => {
  it('serves GET requests over TCP and resolves the bound port', async () => {
    running = await serve(app(), { port: 0, hostname: '127.0.0.1' });

    expect(running.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const response = await fetch(`${running.url}/healthz`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('streams POST bodies and forwards headers', async () => {
    running = await serve(app(), { port: 0, hostname: '127.0.0.1' });

    const response = await fetch(`${running.url}/echo`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer test-token',
      },
      body: JSON.stringify({ hello: 'world' }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      echoed: { hello: 'world' },
      authorization: 'Bearer test-token',
    });
  });

  it('preserves every Set-Cookie header', async () => {
    running = await serve(app(), { port: 0, hostname: '127.0.0.1' });

    const response = await fetch(`${running.url}/cookies`);

    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
  });

  it('brackets IPv6 hostname literals in the URL', async () => {
    running = await serve(app(), { port: 0, hostname: '::1' });

    expect(running.url).toMatch(/^http:\/\/\[::1\]:\d+$/);

    const response = await fetch(`${running.url}/healthz`);

    expect(response.status).toBe(200);
  });

  it('returns Hono 404 responses through the adapter', async () => {
    running = await serve(app(), { port: 0, hostname: '127.0.0.1' });

    const response = await fetch(`${running.url}/missing`);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_found' });
  });

  it('rejects startup when the requested port is occupied', async () => {
    running = await serve(app(), { port: 0, hostname: '127.0.0.1' });
    const address = running.server.address();

    if (typeof address !== 'object' || address === null) {
      throw new Error('expected a bound TCP address');
    }

    await expect(serve(app(), { port: address.port, hostname: '127.0.0.1' })).rejects.toThrow();
  });

  it('stops accepting connections after close', async () => {
    const instance = await serve(app(), { port: 0, hostname: '127.0.0.1' });
    const url = instance.url;

    await instance.close();

    await expect(fetch(`${url}/healthz`)).rejects.toThrow();
  });
});
