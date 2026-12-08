import type { ShieldConfig, ShieldConfigInput } from './config.js';
import { shieldConfigSchema } from './config.js';
import { ShieldConfigError } from './errors.js';

export function parseShieldConfig(value: unknown): ShieldConfig {
  const result = shieldConfigSchema.safeParse(value);

  if (!result.success) {
    throw new ShieldConfigError(result.error.issues);
  }

  return result.data;
}

export function defineConfig(input: ShieldConfigInput): ShieldConfig {
  return parseShieldConfig(input);
}
