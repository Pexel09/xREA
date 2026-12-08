import { z } from 'zod';

export const buildSchema = z
  .object({
    seed: z
      .union([z.literal('random'), z.number().int().min(0).max(4_294_967_295)])
      .default('random'),
    failOnUnmatchedTarget: z.boolean().default(true),
  })
  .strict();

export type BuildConfig = z.output<typeof buildSchema>;
