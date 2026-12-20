import 'dotenv/config';
import { z } from 'zod';

const isProd = process.env.NODE_ENV === 'production';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),

  // Supabase Postgres (via Prisma)
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DIRECT_URL: z.string().optional(),

  // Supabase Storage (optional — falls back to local disk in development)
  SUPABASE_URL: z.string().url().optional().or(z.literal('')),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_STORAGE_BUCKET: z.string().default('autoblog-uploads'),

  // Comma-separated list of allowed browser origins
  WEB_URL: z.string().default('http://localhost:5173'),
  // Public base URL of this API (used for links to locally stored uploads)
  PUBLIC_API_URL: z.string().default('http://localhost:3001'),

  JWT_SECRET: isProd
    ? z.string().min(32, 'JWT_SECRET must be at least 32 characters in production')
    : z.string().min(1).default('dev-only-insecure-jwt-secret-change-me'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  ENCRYPTION_KEY: isProd
    ? z.string().regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_KEY must be 64 hex characters (32 bytes)')
    : z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),

  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().default('qwen/qwen3.8-27b'),

  // Built-in scheduler (replaces n8n)
  SCHEDULER_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  SCHEDULER_INTERVAL_SECONDS: z.coerce.number().int().min(15).default(60),

  // Secret that cron callers send as "Authorization: Bearer <CRON_SECRET>" to /api/cron/tick
  // (Vercel Cron sends it automatically when this variable is set in the project).
  CRON_SECRET: z.string().min(16, 'CRON_SECRET must be at least 16 characters').optional().or(z.literal('')),

  // Set to "true" only in development to allow sites on private/local networks
  ALLOW_PRIVATE_SITE_URLS: z
    .enum(['true', 'false'])
    .default(isProd ? 'false' : 'true')
    .transform((v) => v === 'true'),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues.map((issue) => `   - ${issue.path.join('.')}: ${issue.message}`).join('\n');
  console.error(`❌ Invalid environment configuration:\n${details}`);
  // Throw rather than process.exit so serverless hosts log the reason with the failed invocation.
  throw new Error(`Invalid environment configuration:\n${details}`);
}

export const env = parsed.data;

/** True when running as a serverless function (Vercel sets VERCEL=1). */
export const isServerless = Boolean(process.env.VERCEL);

export const allowedOrigins = env.WEB_URL.split(',')
  .map((o) => o.trim().replace(/\/$/, ''))
  .filter(Boolean);
