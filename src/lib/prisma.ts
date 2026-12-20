import { PrismaClient } from '@prisma/client';
import { env, isServerless } from '../config/env.js';

/**
 * Supabase's transaction pooler (pgbouncer/Supavisor, port 6543) can't keep
 * prepared statements between queries. Without ?pgbouncer=true Prisma reuses
 * them and concurrent queries fail with Postgres 42P05 ("prepared statement
 * already exists"). Add the flag when it's missing, and on serverless keep each
 * function instance to a single connection so many instances don't exhaust the pool.
 */
export function withPoolerParams(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return rawUrl; // leave unusual URLs for Prisma to report
  }
  if (url.port !== '6543') return rawUrl;
  if (!url.searchParams.has('pgbouncer')) url.searchParams.set('pgbouncer', 'true');
  if (isServerless && !url.searchParams.has('connection_limit')) url.searchParams.set('connection_limit', '1');
  return url.toString();
}

export const prisma = new PrismaClient({
  datasources: { db: { url: withPoolerParams(env.DATABASE_URL) } },
  log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});
