import { z } from 'zod';
import { scoreSchema } from './runtime.js';
import { validateEndpointUrl } from './url-guard.js';

const endpointUrlSchema = z
  .string()
  .min(1)
  .max(2048)
  .superRefine((value, ctx) => {
    const reason = validateEndpointUrl(value);
    if (reason !== null) {
      ctx.addIssue({ code: 'custom', message: reason });
    }
  });

const reportSchema = z
  .object({
    enabled: z.boolean().default(false),
    minScore: scoreSchema.default(30),
    sampleRate: z.number().min(0).max(1).default(1),
    batchSize: z.number().int().min(1).max(100).default(20),
    intervalMs: z.number().int().min(1000).max(300_000).default(30_000),
  })
  .strict();

const licenseSchema = z
  .object({
    enabled: z.boolean().default(false),
    tokenSource: z.enum(['none', 'meta', 'cookie']).default('none'),
    tokenName: z.string().min(1).max(128).optional(),
    domainLock: z.boolean().default(true),
  })
  .strict()
  .superRefine((license, ctx) => {
    if (license.tokenSource !== 'none' && license.tokenName === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['tokenName'],
        message: 'tokenName is required when tokenSource is meta or cookie',
      });
    }

    if (license.tokenSource === 'none' && license.tokenName !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['tokenName'],
        message: 'tokenName must be omitted when tokenSource is none',
      });
    }
  });

export const verificationSchema = z
  .object({
    enabled: z.boolean(),
    endpoint: endpointUrlSchema.optional(),
    jwksUrl: endpointUrlSchema.optional(),
    report: reportSchema.optional(),
    license: licenseSchema.optional(),
  })
  .strict()
  .superRefine((verification, ctx) => {
    if (verification.enabled && verification.endpoint === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['endpoint'],
        message: 'endpoint is required when verification is enabled',
      });
    }

    if (!verification.enabled) {
      for (const field of ['endpoint', 'jwksUrl', 'report', 'license'] as const) {
        if (verification[field] !== undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [field],
            message: 'must be omitted when verification is disabled',
          });
        }
      }
    }
  });

export type VerificationConfig = z.output<typeof verificationSchema>;
