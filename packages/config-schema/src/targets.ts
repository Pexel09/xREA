import { z } from 'zod';
import { validateAllowlistPattern } from './path-guard.js';

const allowlistPatternSchema = z
  .string()
  .min(1)
  .max(512)
  .superRefine((value, ctx) => {
    const reason = validateAllowlistPattern(value);
    if (reason !== null) {
      ctx.addIssue({ code: 'custom', message: reason });
    }
  });

const thresholdSchema = z.number().min(0).max(1);

const stringArrayEncodingSchema = z
  .array(z.enum(['none', 'base64', 'rc4']))
  .min(1)
  .max(3)
  .superRefine((values, ctx) => {
    if (new Set(values).size !== values.length) {
      ctx.addIssue({
        code: 'custom',
        message: 'must not contain duplicate encodings',
      });
    }
  });

export const obfuscationOverridesSchema = z
  .object({
    stringArray: z.boolean().optional(),
    stringArrayThreshold: thresholdSchema.optional(),
    stringArrayEncoding: stringArrayEncodingSchema.optional(),
    controlFlowFlattening: z.boolean().optional(),
    controlFlowFlatteningThreshold: thresholdSchema.optional(),
    deadCodeInjection: z.boolean().optional(),
    deadCodeInjectionThreshold: thresholdSchema.optional(),
    identifierNamesGenerator: z
      .enum(['hexadecimal', 'mangled', 'mangled-shuffled'])
      .optional(),
    numbersToExpressions: z.boolean().optional(),
    splitStrings: z.boolean().optional(),
  })
  .strict();

export const shieldTargetSchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(64)
      .regex(
        /^[a-z0-9][a-z0-9-]*$/,
        'must contain only lowercase letters, numbers, and hyphens',
      ),
    files: z.array(allowlistPatternSchema).min(1).max(64),
    preset: z.enum(['light', 'balanced', 'aggressive']).default('balanced'),
    overrides: obfuscationOverridesSchema.optional(),
  })
  .strict();

export type ShieldTarget = z.output<typeof shieldTargetSchema>;
export type ObfuscationOverrides = z.output<typeof obfuscationOverridesSchema>;
