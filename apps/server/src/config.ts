import { z } from 'zod';
import type { ProviderSettings } from './ai/model.ts';

/** An empty value in .env means "not set". */
const optional = <T extends z.ZodType>(type: T) => z.preprocess((v) => (v === '' ? undefined : v), type.optional());

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'must be at least 32 characters; run `npm run setup`'),
  ADMIN_EMAIL: z.string().trim().toLowerCase().pipe(z.email()).optional(),
  ADMIN_PASSWORD: z.string().min(12).optional(),
  REDIS_URL: z.string().optional(),
  // The problem statement requires a ball at least every 3 s.
  BALL_INTERVAL_MS: z.coerce.number().int().min(50).max(2800).default(2500),
  FIRST_BALL_DELAY_MS: z.coerce.number().int().min(0).default(30_000),
  // Two model providers with an OpenAI-compatible API. Each needs all three values, or none.
  AI_PRIMARY_URL: optional(z.url()),
  AI_PRIMARY_KEY: optional(z.string()),
  AI_PRIMARY_MODEL: optional(z.string()),
  AI_PRIMARY_REASONING: optional(z.string()),
  AI_PRIMARY_PER_MINUTE: z.coerce.number().int().positive().default(30),
  AI_PRIMARY_PER_DAY: z.coerce.number().int().positive().default(1000),
  AI_BACKUP_URL: optional(z.url()),
  AI_BACKUP_KEY: optional(z.string()),
  AI_BACKUP_MODEL: optional(z.string()),
  AI_BACKUP_REASONING: optional(z.string()),
  AI_BACKUP_PER_MINUTE: z.coerce.number().int().positive().default(30),
  AI_BACKUP_PER_DAY: z.coerce.number().int().positive().default(1000),
  LOG_LEVEL: z.string().default('info'),
});
export type Config = z.infer<typeof schema>;

/** Reads settings once at startup and stops with a clear message if any are wrong. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    // Names and reasons only. Never print the values: they include secrets.
    const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${problems.join('\n')}`);
  }
  for (const which of ['PRIMARY', 'BACKUP'] as const) {
    const set = (['URL', 'KEY', 'MODEL'] as const).filter((part) => result.data[`AI_${which}_${part}`]);
    if (set.length % 3) throw new Error(`Invalid configuration:\n  AI_${which}: set URL, KEY and MODEL, or none of them`);
  }
  return result.data;
}

/** The configured model providers, best first. Empty if there are none. */
export function modelProviders(config: Config): ProviderSettings[] {
  return (['PRIMARY', 'BACKUP'] as const).flatMap((which) => {
    const url = config[`AI_${which}_URL`];
    const key = config[`AI_${which}_KEY`];
    const model = config[`AI_${which}_MODEL`];
    if (!url || !key || !model) return [];
    return [{
      url, key, model, reasoning: config[`AI_${which}_REASONING`],
      perMinute: config[`AI_${which}_PER_MINUTE`], perDay: config[`AI_${which}_PER_DAY`],
    }];
  });
}
