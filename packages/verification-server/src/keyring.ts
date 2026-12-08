import {
  createPrivateKey,
  createPublicKey,
  sign as cryptoSign,
  type JsonWebKey,
  type KeyObject,
} from 'node:crypto';

export interface PublicJwk {
  readonly kty: 'OKP';
  readonly crv: 'Ed25519';
  readonly x: string;
  readonly kid: string;
  readonly use: 'sig';
  readonly alg: 'EdDSA';
}

export interface Keyring {
  readonly activeKid: string;
  sign(input: string): Buffer;
  publicKey(kid: string): KeyObject | undefined;
  jwks(): readonly PublicJwk[];
}

export interface KeyringOptions {
  readonly privateKey: string;
  readonly activeKid: string;
  readonly publicKeys?: Readonly<Record<string, string>>;
}

export class KeyringError extends Error {
  override name = 'KeyringError';
}

function keyBytes(input: string): Buffer {
  const trimmed = input.trim();

  if (trimmed.includes('-----BEGIN')) {
    return Buffer.from(trimmed, 'utf8');
  }

  return Buffer.from(trimmed.replace(/\s+/g, ''), 'base64');
}

function parsePrivateKey(input: string): KeyObject {
  if (input.trim().length === 0) {
    throw new KeyringError('invalid private key');
  }

  try {
    const bytes = keyBytes(input);
    const key = input.includes('-----BEGIN')
      ? createPrivateKey({ key: bytes, format: 'pem' })
      : createPrivateKey({ key: bytes, format: 'der', type: 'pkcs8' });

    if (key.asymmetricKeyType !== 'ed25519') {
      throw new KeyringError('invalid private key');
    }

    return key;
  } catch (error) {
    if (error instanceof KeyringError) {
      throw error;
    }

    throw new KeyringError('invalid private key');
  }
}

function parsePublicKey(input: string): KeyObject {
  if (input.trim().length === 0) {
    throw new KeyringError('invalid public key');
  }

  try {
    const bytes = keyBytes(input);
    const key = input.includes('-----BEGIN')
      ? createPublicKey({ key: bytes, format: 'pem' })
      : createPublicKey({ key: bytes, format: 'der', type: 'spki' });

    if (key.asymmetricKeyType !== 'ed25519') {
      throw new KeyringError('invalid public key');
    }

    return key;
  } catch (error) {
    if (error instanceof KeyringError) {
      throw error;
    }

    throw new KeyringError('invalid public key');
  }
}

function publicJwk(kid: string, key: KeyObject): PublicJwk {
  let jwk: JsonWebKey;

  try {
    jwk = key.export({ format: 'jwk' });
  } catch {
    throw new KeyringError('cannot export public key');
  }

  if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.x !== 'string') {
    throw new KeyringError('invalid public key');
  }

  return {
    kty: 'OKP',
    crv: 'Ed25519',
    x: jwk.x,
    kid,
    use: 'sig',
    alg: 'EdDSA',
  };
}

/**
 * Builds an Ed25519 keyring from the active PKCS#8 key plus optional public
 * keys retained for rotation. Public JWKs never include private material.
 */
export function createKeyring(options: KeyringOptions): Keyring {
  if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(options.activeKid)) {
    throw new KeyringError('invalid active key id');
  }

  const privateKey = parsePrivateKey(options.privateKey);
  const publicKeys = new Map<string, KeyObject>();
  publicKeys.set(options.activeKid, createPublicKey(privateKey));

  for (const [kid, material] of Object.entries(options.publicKeys ?? {})) {
    if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(kid)) {
      throw new KeyringError('invalid public key id');
    }

    if (kid === options.activeKid) {
      continue;
    }

    if (publicKeys.has(kid)) {
      throw new KeyringError('duplicate public key id');
    }

    publicKeys.set(kid, parsePublicKey(material));
  }

  if (publicKeys.size > 32) {
    throw new KeyringError('too many public keys');
  }

  const published = [...publicKeys.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([kid, key]) => publicJwk(kid, key));

  return {
    activeKid: options.activeKid,
    sign(input: string): Buffer {
      return cryptoSign(null, Buffer.from(input, 'utf8'), privateKey);
    },
    publicKey(kid: string): KeyObject | undefined {
      return publicKeys.get(kid);
    },
    jwks(): readonly PublicJwk[] {
      return published;
    },
  };
}
