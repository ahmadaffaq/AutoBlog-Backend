/**
 * Extracts a short, non-sensitive code from a database error, for API responses
 * and logs: a Prisma code (e.g. "P2024" pool timeout, "P1001" unreachable) or a
 * Postgres SQLSTATE from a raw driver error (e.g. "42P05" prepared statement
 * already exists — the classic sign of a pgbouncer URL missing ?pgbouncer=true).
 */
export function dbErrorCode(error: unknown): string | undefined {
  const err = error as { code?: unknown; errorCode?: unknown; name?: unknown; message?: unknown; meta?: { code?: unknown } } | null;
  if (!err) return undefined;
  // P2010 ("raw query failed") wraps the underlying Postgres SQLSTATE in meta.code.
  if (typeof err.code === 'string' && typeof err.meta?.code === 'string') return `${err.code}/PG_${err.meta.code}`;
  if (typeof err.code === 'string') return err.code;
  if (typeof err.errorCode === 'string') return err.errorCode;
  if (typeof err.message === 'string') {
    const sqlState = err.message.match(/code: "([0-9A-Z]{5})"/);
    if (sqlState) return `PG_${sqlState[1]}`;
  }
  return typeof err.name === 'string' && err.name.startsWith('Prisma') ? err.name : undefined;
}
