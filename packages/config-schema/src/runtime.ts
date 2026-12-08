import { z } from 'zod';
import { validateRedirectUrl } from './url-guard.js';

export const scoreSchema = z.number().int().min(0).max(100);
export const probabilitySchema = z.number().min(0).max(1);

const maxPerSessionSchema = z.number().int().min(1).max(100);

const noopActionSchema = z
  .object({
    type: z.literal('noop'),
    atScore: scoreSchema,
    probability: probabilitySchema.default(1),
  })
  .strict();

const reloadActionSchema = z
  .object({
    type: z.literal('reload'),
    atScore: scoreSchema,
    probability: probabilitySchema.default(1),
    maxPerSession: maxPerSessionSchema.default(1),
  })
  .strict();

const overlayActionSchema = z
  .object({
    type: z.literal('overlay'),
    atScore: scoreSchema,
    probability: probabilitySchema.default(1),
    maxPerSession: maxPerSessionSchema.default(1),
    title: z.string().min(1).max(200).optional(),
    message: z.string().min(1).max(2000),
  })
  .strict();

const redirectActionSchema = z
  .object({
    type: z.literal('redirect'),
    atScore: scoreSchema,
    probability: probabilitySchema.default(1),
    maxPerSession: maxPerSessionSchema.default(1),
    url: z
      .string()
      .min(1)
      .max(2048)
      .superRefine((value, ctx) => {
        const reason = validateRedirectUrl(value);
        if (reason !== null) {
          ctx.addIssue({ code: 'custom', message: reason });
        }
      }),
  })
  .strict();

export const responseActionSchema = z.discriminatedUnion('type', [
  noopActionSchema,
  reloadActionSchema,
  overlayActionSchema,
  redirectActionSchema,
]);

const responseDelaySchema = z
  .object({
    minMs: z.number().int().min(500).max(600_000),
    maxMs: z.number().int().min(500).max(600_000),
  })
  .strict()
  .superRefine((delay, ctx) => {
    if (delay.minMs > delay.maxMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxMs'],
        message: 'maxMs must be greater than or equal to minMs',
      });
    }
  });

export const responseSchema = z
  .object({
    mode: z.literal('deferred'),
    delay: responseDelaySchema,
    cooldownMs: z
      .number()
      .int()
      .min(0)
      .max(2_592_000_000)
      .default(21_600_000),
    actions: z.array(responseActionSchema).min(1),
  })
  .strict();

const probesSchema = z
  .object({
    devtools: z.boolean().default(true),
    timing: z.boolean().default(true),
    integrity: z.boolean().default(true),
    automation: z.boolean().default(false),
    decoys: z.number().int().min(0).max(32).default(3),
  })
  .strict();

const defaultProbes = {
  devtools: true,
  timing: true,
  integrity: true,
  automation: false,
  decoys: 3,
};

export const runtimeSchema = z
  .object({
    enabled: z.boolean(),
    injection: z.enum(['external', 'inline']).default('external'),
    probes: probesSchema.default(defaultProbes),
    response: responseSchema,
  })
  .strict();

export type RuntimeConfig = z.output<typeof runtimeSchema>;
export type ResponseConfig = z.output<typeof responseSchema>;
export type ResponseAction = z.output<typeof responseActionSchema>;
