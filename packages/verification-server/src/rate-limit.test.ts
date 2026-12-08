import { describe, expect, it } from 'vitest';
import { hashedClientKey } from './rate-limit.js';

const SALT = 'test-salt';

function headers(values: Record<string, string>): Headers {
  return new Headers(values);
}

describe('hashedClientKey', () => {
  it('keys by the adapter-stamped address by default', () => {
    const first = hashedClientKey(
      headers({ 'x-xrea-remote-address': '198.51.100.1', 'x-forwarded-for': '203.0.113.1' }),
      SALT,
    );
    const second = hashedClientKey(
      headers({ 'x-xrea-remote-address': '198.51.100.1', 'x-forwarded-for': '203.0.113.2' }),
      SALT,
    );
    const other = hashedClientKey(
      headers({ 'x-xrea-remote-address': '198.51.100.2' }),
      SALT,
    );

    expect(first).toBe(second);
    expect(first).not.toBe(other);
  });

  it('ignores authorization material entirely', () => {
    const first = hashedClientKey(
      headers({ 'x-xrea-remote-address': '198.51.100.1', authorization: 'Bearer one' }),
      SALT,
    );
    const second = hashedClientKey(
      headers({ 'x-xrea-remote-address': '198.51.100.1', authorization: 'bearer two' }),
      SALT,
    );

    expect(first).toBe(second);
  });

  it('uses the rightmost forwarded hop only when trust-proxy is enabled', () => {
    const options = { trustProxy: true };
    const first = hashedClientKey(
      headers({
        'x-xrea-remote-address': '192.0.2.1',
        'x-forwarded-for': '203.0.113.1, 198.51.100.1',
      }),
      SALT,
      options,
    );
    const sameRightmost = hashedClientKey(
      headers({
        'x-xrea-remote-address': '192.0.2.1',
        'x-forwarded-for': '198.51.100.99, 198.51.100.1',
      }),
      SALT,
      options,
    );
    const otherRightmost = hashedClientKey(
      headers({
        'x-xrea-remote-address': '192.0.2.1',
        'x-forwarded-for': '198.51.100.2',
      }),
      SALT,
      options,
    );

    expect(first).toBe(sameRightmost);
    expect(first).not.toBe(otherRightmost);
  });

  it('does not collapse missing addresses into one shared bucket', () => {
    const first = hashedClientKey(headers({}), SALT);
    const second = hashedClientKey(headers({}), SALT);

    expect(first).not.toBe(second);
  });
});
