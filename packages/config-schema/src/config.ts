import { z } from 'zod';
import { buildSchema } from './build.js';
import { runtimeSchema } from './runtime.js';
import { shieldTargetSchema } from './targets.js';
import { verificationSchema } from './verification.js';

export const shieldConfigSchema = z
  .object({
    $schema: z.string().max(500).optional(),
    schemaVersion: z.literal(1),
    targets: z.array(shieldTargetSchema).min(1).max(64),
    runtime: runtimeSchema,
    verification: verificationSchema.optional(),
    build: buildSchema.optional(),
  })
  .strict()
  .superRefine((config, ctx) => {
    const seenNames = new Set<string>();
    const seenPatterns = new Map<string, string>();

    config.targets.forEach((target, targetIndex) => {
      if (seenNames.has(target.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['targets', targetIndex, 'name'],
          message: 'target names must be unique',
        });
      } else {
        seenNames.add(target.name);
      }

      target.files.forEach((pattern, fileIndex) => {
        const owner = seenPatterns.get(pattern);

        if (owner !== undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['targets', targetIndex, 'files', fileIndex],
            message: `allowlist pattern is already used by target "${owner}"`,
          });
        } else {
          seenPatterns.set(pattern, target.name);
        }
      });
    });

    if (config.verification?.enabled === true && !config.runtime.enabled) {
      ctx.addIssue({
        code: 'custom',
        path: ['verification', 'enabled'],
        message: 'verification requires runtime.enabled to be true',
      });
    }
  });

export type ShieldConfig = z.output<typeof shieldConfigSchema>;
export type ShieldConfigInput = z.input<typeof shieldConfigSchema>;
