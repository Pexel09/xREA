import { createHash } from 'node:crypto';
import type { ShieldConfig } from '@xrea/config-schema';

function serialize(value: unknown): string {
  if (value === null) {
    return 'null';
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : serialize(item))).join(',')}]`;
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${serialize(item)}`);

    return `{${entries.join(',')}}`;
  }

  if (typeof value === 'number' && !Number.isFinite(value)) {
    return 'null';
  }

  const json = JSON.stringify(value);

  return json === undefined ? 'null' : json;
}

export function stableStringify(value: unknown): string {
  return serialize(value);
}

export function hashText(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function hashConfig(config: ShieldConfig): string {
  return hashText(stableStringify(config));
}

export function buildIdFrom(configHash: string, seed: number, toolVersion: string): string {
  return hashText(`${configHash}:${seed}:${toolVersion}`).slice(0, 16);
}
