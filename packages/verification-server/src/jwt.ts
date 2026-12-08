import { verify as cryptoVerify } from 'node:crypto';
import { z } from 'zod';
import { normalizeDomainPattern } from './domain.js';
import type { Keyring } from './keyring.js';

export const TOKEN_MAX_LENGTH = 8192;

// Largest payload that always fits TOKEN_MAX_LENGTH once the header (kid up to
// 64 chars), separators, and the 86-character Ed25519 signature are accounted
// for: 5976 payload bytes -> 7968 base64url chars, leaving 224 chars of room.
const MAX_CLAIMS_BYTES = 5976;

const tokenClaimsSchema = z
  .object({
    iss: z.string().min(1).max(2048),
    sub: z.string().min(1).max(128),
    aud: z.string().min(1).max(128),
    iat: z.number().int().nonnegative(),
    exp: z.number().int().nonnegative(),
    nbf: z.number().int().nonnegative().optional(),
    jti: z.string().min(1).max(128),
    dom: z.array(z.string().min(1).max(253)).min(1).max(100),
    cap: z.array(z.string().min(1).max(64)).max(100),
    bid: z.string().min(1).max(128).optional(),
  })
  .strict()
  .superRefine((claims, ctx) => {
    if (claims.exp <= claims.iat) {
      ctx.addIssue({ code: 'custom', path: ['exp'], message: 'exp must be after iat' });
    }

    if (claims.nbf !== undefined && claims.nbf > claims.exp) {
      ctx.addIssue({ code: 'custom', path: ['nbf'], message: 'nbf must not be after exp' });
    }

    claims.dom.forEach((domain, index) => {
      if (normalizeDomainPattern(domain) === null) {
        ctx.addIssue({ code: 'custom', path: ['dom', index], message: 'invalid domain' });
      }
    });

    if (Buffer.byteLength(JSON.stringify(claims), 'utf8') > MAX_CLAIMS_BYTES) {
      ctx.addIssue({
        code: 'custom',
        message: 'claims exceed the maximum token size',
      });
    }
  });

export type TokenClaims = z.output<typeof tokenClaimsSchema>;

export type TokenFailure =
  | 'expired'
  | 'not_yet_valid'
  | 'unknown_key'
  | 'invalid';

export type TokenVerification =
  | { readonly ok: true; readonly claims: TokenClaims }
  | { readonly ok: false; readonly reason: TokenFailure };

export interface VerifyTokenOptions {
  readonly issuer: string;
  readonly audience: string;
  readonly nowSeconds: number;
  readonly skewSeconds: number;
}

function encodePart(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function decodePart(value: string): unknown {
  try {
    return JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Issues an EdDSA JWT using the active keyring key. Claims are validated before
 * signing so a malformed licence can never be emitted.
 */
export function issueToken(keyring: Keyring, claims: TokenClaims): string {
  const parsed = tokenClaimsSchema.parse(claims);
  const header = { alg: 'EdDSA', typ: 'JWT', kid: keyring.activeKid };
  const encodedHeader = encodePart(header);
  const encodedPayload = encodePart(parsed);
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = keyring.sign(signingInput);
  const token = `${signingInput}.${signature.toString('base64url')}`;

  if (token.length > TOKEN_MAX_LENGTH) {
    throw new Error('token exceeds the maximum length');
  }

  return token;
}

/**
 * Verifies signature, algorithm, claims, and time bounds. Revocation and domain
 * checks belong to the request layer.
 */
export function verifyToken(
  keyring: Keyring,
  token: string,
  options: VerifyTokenOptions,
): TokenVerification {
  if (typeof token !== 'string' || token.length === 0 || token.length > TOKEN_MAX_LENGTH) {
    return { ok: false, reason: 'invalid' };
  }

  const parts = token.split('.');

  if (parts.length !== 3) {
    return { ok: false, reason: 'invalid' };
  }

  const headerPart = parts[0] ?? '';
  const payloadPart = parts[1] ?? '';
  const signaturePart = parts[2] ?? '';
  const header = decodePart(headerPart);

  if (
    !isRecord(header) ||
    header.alg !== 'EdDSA' ||
    typeof header.kid !== 'string' ||
    header.kid.length === 0 ||
    header.kid.length > 64
  ) {
    return { ok: false, reason: 'invalid' };
  }

  const publicKey = keyring.publicKey(header.kid);

  if (publicKey === undefined) {
    return { ok: false, reason: 'unknown_key' };
  }

  const signature = Buffer.from(signaturePart, 'base64url');

  if (signature.length === 0) {
    return { ok: false, reason: 'invalid' };
  }

  let signatureValid = false;

  try {
    signatureValid = cryptoVerify(
      null,
      Buffer.from(`${headerPart}.${payloadPart}`, 'utf8'),
      publicKey,
      signature,
    );
  } catch {
    return { ok: false, reason: 'invalid' };
  }

  if (!signatureValid) {
    return { ok: false, reason: 'invalid' };
  }

  const parsed = tokenClaimsSchema.safeParse(decodePart(payloadPart));

  if (!parsed.success) {
    return { ok: false, reason: 'invalid' };
  }

  const claims = parsed.data;

  if (claims.iss !== options.issuer || claims.aud !== options.audience) {
    return { ok: false, reason: 'invalid' };
  }

  if (options.nowSeconds > claims.exp + options.skewSeconds) {
    return { ok: false, reason: 'expired' };
  }

  if (claims.nbf !== undefined && options.nowSeconds + options.skewSeconds < claims.nbf) {
    return { ok: false, reason: 'not_yet_valid' };
  }

  return { ok: true, claims };
}
