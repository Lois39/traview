import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  APP_URL: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string(),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  APP_ENCRYPTION_KEY: z.string().min(16),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(30),
  QUEUE_DRIVER: z.enum(['db', 'bullmq']).default('db'),
  REDIS_URL: z.string().optional(),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_DIR: z.string().default('./storage'),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  EMAIL_DRIVER: z.enum(['console', 'resend']).default('console'),
  EMAIL_FROM: z.string().default('Traview <no-reply@example.com>'),
  RESEND_API_KEY: z.string().optional(),
  SMS_DRIVER: z.enum(['console', 'termii']).default('console'),
  TERMII_API_KEY: z.string().optional(),
  TERMII_SENDER_ID: z.string().default('Traview'),
  TERMII_BASE_URL: z.string().default('https://api.ng.termii.com'),
  PAYSTACK_SECRET_KEY: z.string().optional(),
  DISABLE_SCHEDULER: z.string().optional(),
});

export type AppConfig = z.infer<typeof schema>;

let cached: AppConfig | null = null;

export function config(): AppConfig {
  if (!cached) {
    const parsed = schema.safeParse(
      Object.fromEntries(Object.entries(process.env).map(([k, v]) => [k, v === '' ? undefined : v])),
    );
    if (!parsed.success) {
      throw new Error('Invalid environment configuration: ' + JSON.stringify(parsed.error.flatten().fieldErrors));
    }
    if (parsed.data.NODE_ENV === 'production') {
      for (const k of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'APP_ENCRYPTION_KEY'] as const) {
        if (parsed.data[k].startsWith('change-me')) throw new Error(`${k} must be set to a strong secret in production`);
      }
    }
    cached = parsed.data;
  }
  return cached;
}

export const isProd = () => config().NODE_ENV === 'production';
