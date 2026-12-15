import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import type { Hono } from 'hono';

export interface ServeOptions {
  readonly port?: number;
  readonly hostname?: string;
}

export interface RunningServer {
  readonly server: Server;
  readonly url: string;
  close(): Promise<void>;
}

function headersFromNode(request: IncomingMessage): Headers {
  const headers = new Headers();

  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) {
      continue;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(name, item);
      }
    } else {
      headers.set(name, value);
    }
  }

  // Stamp the reliable socket address last, overwriting any client-supplied
  // value, so rate limiting has a per-client fallback behind no proxy headers.
  headers.set('x-xrea-remote-address', request.socket.remoteAddress ?? '');

  return headers;
}

function requestFromNode(request: IncomingMessage): Request {
  const host = request.headers.host ?? 'localhost';
  const origin = `http://${host}`;
  const method = request.method ?? 'GET';
  const init: RequestInit = {
    method,
    headers: headersFromNode(request),
  };

  if (method !== 'GET' && method !== 'HEAD') {
    init.body = Readable.toWeb(request) as unknown as ReadableStream;
    (init as { duplex?: 'half' }).duplex = 'half';
  }

  return new Request(new URL(request.url ?? '/', origin), init);
}

async function writeResponse(response: ServerResponse, webResponse: Response): Promise<void> {
  response.statusCode = webResponse.status;
  webResponse.headers.forEach((value, name) => {
    if (name.toLowerCase() !== 'set-cookie') {
      response.setHeader(name, value);
    }
  });

  const cookies = webResponse.headers.getSetCookie();

  if (cookies.length > 0) {
    response.setHeader('set-cookie', cookies);
  }

  if (webResponse.body === null) {
    response.end();
    return;
  }

  const reader = webResponse.body.getReader();
  const cancelOnClose = (): void => {
    if (!response.writableEnded) {
      void reader.cancel().catch(() => {});
    }
  };

  response.once('close', cancelOnClose);

  try {
    for (;;) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      if (value.byteLength === 0) {
        continue;
      }

      if (!response.write(value)) {
        await new Promise<void>((resolveDrain) => {
          response.once('drain', resolveDrain);
        });
      }
    }

    response.end();
  } finally {
    response.off('close', cancelOnClose);
    reader.releaseLock();
  }
}

async function handle(app: Hono, request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const webResponse = await app.fetch(requestFromNode(request));
    await writeResponse(response, webResponse);
  } catch {
    if (!response.headersSent) {
      for (const name of response.getHeaderNames()) {
        response.removeHeader(name);
      }

      response.statusCode = 500;
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ error: 'internal' }));
      return;
    }

    response.end();
  }
}

/**
 * Minimal Node/Bun HTTP adapter around the Hono fetch handler. TLS is expected
 * to be terminated by a trusted proxy in front of this listener. The adapter
 * stamps the socket address on every request; forwarding headers are only
 * honoured when the server config enables trust-proxy (XREA_TRUST_PROXY), in
 * which case the proxy must append the real client address as the rightmost
 * X-Forwarded-For hop.
 */
export function serve(app: Hono, options: ServeOptions = {}): Promise<RunningServer> {
  const hostname = options.hostname ?? '127.0.0.1';
  const port = options.port ?? 8787;
  const server = createHttpServer((request, response) => {
    void handle(app, request, response);
  });

  return new Promise<RunningServer>((resolve, reject) => {
    function onError(error: Error): void {
      reject(error);
    }

    server.once('error', onError);
    server.listen(port, hostname, () => {
      server.removeListener('error', onError);
      const address = server.address();
      const actualPort =
        typeof address === 'object' && address !== null ? address.port : port;
      const urlHost =
        hostname.includes(':') && !hostname.startsWith('[') ? `[${hostname}]` : hostname;

      resolve({
        server,
        url: `http://${urlHost}:${actualPort}`,
        close(): Promise<void> {
          return new Promise<void>((resolveClose, rejectClose) => {
            server.close((error) => {
              if (error) {
                rejectClose(error);
              } else {
                resolveClose();
              }
            });
          });
        },
      });
    });
  });
}
