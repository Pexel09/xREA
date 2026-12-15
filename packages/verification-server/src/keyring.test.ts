import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createKeyring, KeyringError } from './keyring.js';

interface TestKeyPair {
  readonly privatePem: string;
  readonly publicPem: string;
  readonly privateDerBase64: string;
  readonly publicDerBase64: string;
}

function generate(): TestKeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');

  return {
    privatePem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicPem: publicKey.export({ format: 'pem', type: 'spki' }).toString(),
    privateDerBase64: privateKey
      .export({ format: 'der', type: 'pkcs8' })
      .toString('base64'),
    publicDerBase64: publicKey
      .export({ format: 'der', type: 'spki' })
      .toString('base64'),
  };
}

describe('createKeyring', () => {
  it('publishes public-only Ed25519 JWKs', () => {
    const keys = generate();
    const keyring = createKeyring({ privateKey: keys.privatePem, activeKid: 'kid-1' });
    const jwks = keyring.jwks();

    expect(keyring.activeKid).toBe('kid-1');
    expect(jwks).toHaveLength(1);
    expect(jwks[0]).toMatchObject({
      kty: 'OKP',
      crv: 'Ed25519',
      kid: 'kid-1',
      use: 'sig',
      alg: 'EdDSA',
    });
    expect(typeof jwks[0]?.x).toBe('string');
    expect(JSON.stringify(jwks)).not.toContain('"d"');
  });

  it('signs input that the published key verifies', () => {
    const keys = generate();
    const keyring = createKeyring({ privateKey: keys.privatePem, activeKid: 'kid-1' });
    const jwk = keyring.jwks()[0];

    if (jwk === undefined) {
      throw new Error('missing JWK');
    }

    const publicKey = createPublicKey({
      key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x },
      format: 'jwk',
    });
    const signature = keyring.sign('payload');

    expect(signature).toHaveLength(64);
    expect(verify(null, Buffer.from('payload'), publicKey, signature)).toBe(true);
    expect(verify(null, Buffer.from('other'), publicKey, signature)).toBe(false);
  });

  it('accepts base64 DER keys', () => {
    const keys = generate();
    const keyring = createKeyring({
      privateKey: keys.privateDerBase64,
      activeKid: 'kid-1',
      publicKeys: { 'kid-2': keys.publicDerBase64 },
    });

    expect(keyring.jwks().map((jwk) => jwk.kid)).toEqual(['kid-1', 'kid-2']);
  });

  it('supports rotation keys without exposing private material', () => {
    const active = generate();
    const old = generate();
    const keyring = createKeyring({
      privateKey: active.privatePem,
      activeKid: 'kid-new',
      publicKeys: { 'kid-old': old.publicPem },
    });
    const oldPublicKey = keyring.publicKey('kid-old');

    if (oldPublicKey === undefined) {
      throw new Error('missing rotation key');
    }

    const oldRing = createKeyring({ privateKey: old.privatePem, activeKid: 'kid-old' });
    const signature = oldRing.sign('payload');

    expect(verify(null, Buffer.from('payload'), oldPublicKey, signature)).toBe(true);
    expect(keyring.jwks().map((jwk) => jwk.kid)).toEqual(['kid-new', 'kid-old']);
    expect(JSON.stringify(keyring.jwks())).not.toContain(old.privatePem);
  });

  it('rejects invalid keys and key identifiers', () => {
    const keys = generate();

    expect(() => createKeyring({ privateKey: '', activeKid: 'kid-1' })).toThrow(KeyringError);
    expect(() => createKeyring({ privateKey: 'not a key', activeKid: 'kid-1' })).toThrow(
      KeyringError,
    );
    expect(() => createKeyring({ privateKey: keys.privatePem, activeKid: 'bad kid' })).toThrow(
      KeyringError,
    );
    expect(() =>
      createKeyring({
        privateKey: keys.privatePem,
        activeKid: 'kid-1',
        publicKeys: { 'kid-2': 'not a key' },
      }),
    ).toThrow(KeyringError);
  });
});
