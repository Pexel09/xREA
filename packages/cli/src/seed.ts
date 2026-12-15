import { createHash, randomBytes } from 'node:crypto';

const MAX_UINT32 = 4_294_967_295;

export function resolveMasterSeed(seed: 'random' | number): number {
  if (seed !== 'random') {
    return seed;
  }

  return randomBytes(4).readUInt32BE(0) % (MAX_UINT32 + 1);
}

export function deriveModuleSeed(
  masterSeed: number,
  targetName: string,
  moduleId: string,
): number {
  const digest = createHash('sha256')
    .update(`${masterSeed}\0${targetName}\0${moduleId}`, 'utf8')
    .digest();

  return digest.readUInt32BE(0);
}

export function seedFingerprint(seed: number): string {
  return createHash('sha256').update(String(seed), 'utf8').digest('hex').slice(0, 16);
}
