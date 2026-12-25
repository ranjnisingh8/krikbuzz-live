import { z } from 'zod';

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
  return result.data;
}
