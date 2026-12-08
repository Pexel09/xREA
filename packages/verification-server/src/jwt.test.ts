import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { issueToken, verifyToken, type TokenClaims } from './jwt.js';
import { createKeyring } from './keyring.js';

const ISSUER = 'https://verify.example.com';
const AUDIENCE = 'product-id';
const NOW = 1_700_000_000;

function keyPairPem(): string {
  const { privateKey } = generateKeyPairSync('ed25519');

  return privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
}

const keyring = createKeyring({ privateKey: keyPairPem(), activeKid: 'kid-1' });

function claims(overrides: Partial<TokenClaims> = {}): TokenClaims {
  return {
    iss: ISSUER,
    sub: 'lic_test',
    aud: AUDIENCE,
    iat: NOW,
    exp: NOW + 3600,
    jti: 'jti-1',
    dom: ['app.example.com'],
    cap: ['pro'],
    ...overrides,
  };
}

function verify(token: string, overrides: Partial<{ issuer: string; audience: string; nowSeconds: number; skewSeconds: number }> = {}) {
  return verifyToken(keyring, token, {
    issuer: ISSUER,
    audience: AUDIENCE,
    nowSeconds: NOW,
    skewSeconds: 5,
    ...overrides,
  });
}

describe('issueToken and verifyToken', () => {
  it('issues a three-part EdDSA token and verifies its claims', () => {
    const token = issueToken(keyring, claims());
    const result = verify(token);

    expect(token.split('.')).toHaveLength(3);
    expect(result.ok).toBe(true);

    if (result.ok) {
      expect(result.claims).toMatchObject({
        iss: ISSUER,
        sub: 'lic_test',
        aud: AUDIENCE,
        jti: 'jti-1',
        dom: ['app.example.com'],
        cap: ['pro'],
      });
    }
  });

  it('enforces expiry and not-before with clock skew', () => {
    expect(
      verify(issueToken(keyring, claims({ iat: NOW - 3600, exp: NOW - 6 }))),
    ).toEqual({
      ok: false,
      reason: 'expired',
    });
    expect(verify(issueToken(keyring, claims({ iat: NOW - 3600, exp: NOW - 4 }))).ok).toBe(
      true,
    );
    expect(verify(issueToken(keyring, claims({ nbf: NOW + 10 })))).toEqual({
      ok: false,
      reason: 'not_yet_valid',
    });
    expect(verify(issueToken(keyring, claims({ nbf: NOW + 4 }))).ok).toBe(true);
  });

  it('rejects wrong issuer and audience', () => {
    const token = issueToken(keyring, claims());

    expect(verify(token, { issuer: 'https://other.example.com' })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(verify(token, { audience: 'other-product' })).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('rejects tampered payloads and signatures', () => {
    const token = issueToken(keyring, claims());
    const [header, payload, signature] = token.split('.');

    if (header === undefined || payload === undefined || signature === undefined) {
      throw new Error('malformed test token');
    }

    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    decoded.cap = ['admin'];
    const tamperedPayload = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64url');

    expect(verify(`${header}.${tamperedPayload}.${signature}`)).toEqual({
      ok: false,
      reason: 'invalid',
    });
    const signatureBytes = Buffer.from(signature, 'base64url');
    signatureBytes[0] = (signatureBytes[0] ?? 0) ^ 0xff;
    const tamperedSignature = signatureBytes.toString('base64url');

    expect(tamperedSignature).not.toBe(signature);
    expect(verify(`${header}.${payload}.${tamperedSignature}`)).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('rejects alg none, HMAC headers, and malformed tokens', () => {
    const header = Buffer.from(
      JSON.stringify({ alg: 'none', typ: 'JWT', kid: 'kid-1' }),
      'utf8',
    ).toString('base64url');
    const payload = Buffer.from(JSON.stringify(claims()), 'utf8').toString('base64url');

    expect(verify(`${header}.${payload}.`)).toEqual({ ok: false, reason: 'invalid' });

    const hmacHeader = Buffer.from(
      JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: 'kid-1' }),
      'utf8',
    ).toString('base64url');
    expect(verify(`${hmacHeader}.${payload}.c2ln`)).toEqual({ ok: false, reason: 'invalid' });

    for (const token of ['', 'a.b', 'a.b.c', 'x'.repeat(9000)]) {
      expect(verify(token)).toEqual({ ok: false, reason: 'invalid' });
    }
  });

  it('rejects unknown kids and verifies retained rotation keys', () => {
    const old = generateKeyPairSync('ed25519');
    const oldPrivatePem = old.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    const oldPublicPem = old.publicKey.export({ format: 'pem', type: 'spki' }).toString();
    const oldRing = createKeyring({ privateKey: oldPrivatePem, activeKid: 'kid-old' });
    const oldToken = issueToken(oldRing, claims());

    expect(verify(oldToken)).toEqual({ ok: false, reason: 'unknown_key' });

    const rotating = createKeyring({
      privateKey: keyPairPem(),
      activeKid: 'kid-new',
      publicKeys: { 'kid-old': oldPublicPem },
    });
    const rotated = verifyToken(rotating, oldToken, {
      issuer: ISSUER,
      audience: AUDIENCE,
      nowSeconds: NOW,
      skewSeconds: 5,
    });

    expect(rotated.ok).toBe(true);
  });

  it('refuses to issue malformed claims', () => {
    expect(() => issueToken(keyring, claims({ dom: [] }))).toThrow();
    expect(() => issueToken(keyring, claims({ dom: ['*.com'] }))).toThrow();
    expect(() => issueToken(keyring, claims({ exp: NOW }))).toThrow();
  });

  it('never issues a token exceeding TOKEN_MAX_LENGTH', () => {
    expect(issueToken(keyring, claims()).length).toBeLessThanOrEqual(8192);

    const longDomain = (index: number): string =>
      `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${`d${index}`.padEnd(57, 'd')}`;

    expect(() =>
      issueToken(
        keyring,
        claims({
          dom: Array.from({ length: 100 }, (_, index) => longDomain(index)),
          cap: Array.from({ length: 100 }, () => 'c'.repeat(64)),
        }),
      ),
    ).toThrow();
  });
});
