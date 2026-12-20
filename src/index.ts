import { env, allowedOrigins, isServerless } from './config/env.js';
import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import axios from 'axios';
import { prisma } from './lib/prisma.js';
import { dbErrorCode } from './lib/dbError.js';
import { requireAuth } from './middleware/auth.js';
import { postsRouter } from './routes/posts.js';
import { sitesRouter } from './routes/sites.js';
import { workflowsRouter } from './routes/workflows.js';
import { dashboardRouter } from './routes/dashboard.js';
import { authRouter } from './routes/auth.js';
import { settingsRouter } from './routes/settings.js';
import { socialRouter } from './routes/social.js';
import { startScheduler, stopScheduler, runSchedulerTick } from './jobs/scheduler.js';
import { LOCAL_UPLOAD_DIR } from './services/storage.service.js';

// Never let a slow third-party API hang a request forever.
axios.defaults.timeout = 30_000;

const app = express();

// Behind Railway/Render/Fly proxies: trust the first hop so rate limiting sees real client IPs.
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(
  helmet({
    // Allow images in /uploads to be embedded by the frontend on another origin.
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

app.use(
  cors({
    origin(origin, callback) {
      // Non-browser requests (curl, health checks) have no Origin header.
      if (!origin || allowedOrigins.includes(origin.replace(/\/$/, ''))) return callback(null, true);
      callback(null, false);
    },
    credentials: false,
    maxAge: 86_400,
  })
);

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false, limit: '2mb' }));
app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// Local uploads (development fallback when Supabase Storage is not configured)
app.use('/uploads', express.static(LOCAL_UPLOAD_DIR, { fallthrough: false, index: false, dotfiles: 'deny' }));

// Health check (used by the hosting platform)
app.get('/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok', database: 'ok' });
  } catch (error) {
    console.error('[health] Database check failed:', error);
    res.status(503).json({ status: 'degraded', database: 'unreachable', code: dbErrorCode(error) });
  }
});

// ── Rate limiting ────────────────────────────────────────────
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many attempts. Please wait a few minutes and try again.' },
});
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests. Please slow down.' },
});
// AI generation is expensive: cap per user/IP
const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'AI generation limit reached. Please try again later.' },
});

app.use('/api/auth/login', authLimiter);
app.use('/api/auth/signup', authLimiter);
app.use('/api', apiLimiter);
app.use(/^\/api\/(posts|workflows)\/(generate|[^/]+\/improve-readability)/, aiLimiter);

// ── Routes ───────────────────────────────────────────────────
app.use('/api/auth', authRouter);
app.use('/api/posts', requireAuth, postsRouter);
app.use('/api/sites', requireAuth, sitesRouter);
app.use('/api/workflows', requireAuth, workflowsRouter);
app.use('/api/dashboard', requireAuth, dashboardRouter);
app.use('/api/settings', requireAuth, settingsRouter);
app.use('/api/social', requireAuth, socialRouter);

// ── Scheduler tick (Vercel Cron or any external cron) ───────
// Vercel Cron sends "Authorization: Bearer <CRON_SECRET>". External cron
// services (e.g. on Vercel Hobby, where Vercel Cron runs only daily) must send the same header.
app.get('/api/cron/tick', async (req, res) => {
  if (!env.CRON_SECRET || req.headers.authorization !== `Bearer ${env.CRON_SECRET}`) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  const result = await runSchedulerTick();
  res.status(result.ok ? 200 : 500).json({ success: result.ok, ...result });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ success: false, error: 'Not found' });
});

// ── Error handler ────────────────────────────────────────────
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'Image is too large (max 5 MB)' : err.field || err.message;
    return res.status(400).json({ success: false, error: message });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ success: false, error: 'Request is too large' });
  }
  const status = Number(err?.status) >= 400 && Number(err?.status) < 500 ? Number(err.status) : 500;
  if (status === 500) console.error(err);
  res.status(status).json({
    success: false,
    error: status === 500 ? 'Something went wrong. Please try again.' : err.message,
  });
});

// On Vercel the platform imports this default export and runs it as a function:
// there is no long-lived process, so no listener and no in-process scheduler
// (Vercel Cron calls /api/cron/tick instead).
export default app;

if (!isServerless) {
  const server = app.listen(env.PORT, '0.0.0.0', () => {
    console.log(`🚀 API server running on port ${env.PORT} (${env.NODE_ENV})`);
    startScheduler();
  });

  // ── Graceful shutdown ──────────────────────────────────────
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, shutting down...`);
    server.close();
    await stopScheduler();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled promise rejection:', reason);
  });
}
