export type JsonBodyResult =
  | { readonly ok: true; readonly value: unknown }
  | {
      readonly ok: false;
      readonly status: 400 | 413 | 415;
      readonly error: 'invalid_request' | 'payload_too_large' | 'unsupported_media_type';
    };

function fail(
  status: 400 | 413 | 415,
  error: 'invalid_request' | 'payload_too_large' | 'unsupported_media_type',
): JsonBodyResult {
  return { ok: false, status, error };
}

/**
 * Reads a JSON request body with an explicit byte limit and content-type check.
 * Content-Length is checked first; the body is then streamed with the original
 * byte count enforced chunk by chunk, cancelling as soon as the limit is
 * exceeded so oversized payloads are never fully buffered.
 */
export async function readJsonBody(request: Request, maxBytes: number): Promise<JsonBodyResult> {
  const mediaType = (request.headers.get('content-type') ?? '')
    .split(';', 1)[0]
    ?.trim()
    .toLowerCase();

  if (mediaType !== 'application/json') {
    return fail(415, 'unsupported_media_type');
  }

  const lengthHeader = request.headers.get('content-length');

  if (lengthHeader !== null) {
    if (!/^\d+$/.test(lengthHeader)) {
      return fail(400, 'invalid_request');
    }

    const declaredLength = Number(lengthHeader);

    if (!Number.isSafeInteger(declaredLength)) {
      return fail(400, 'invalid_request');
    }

    if (declaredLength > maxBytes) {
      return fail(413, 'payload_too_large');
    }
  }

  if (request.body === null) {
    return fail(400, 'invalid_request');
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      totalBytes += value.byteLength;

      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {}

        return fail(413, 'payload_too_large');
      }

      chunks.push(value);
    }
  } catch {
    return fail(400, 'invalid_request');
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const text = new TextDecoder().decode(bytes);

  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return fail(400, 'invalid_request');
  }
}
