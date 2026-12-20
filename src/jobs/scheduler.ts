import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { publishPost, describeError } from '../services/publisher.service.js';
import { runWorkflow } from '../services/workflowRunner.service.js';
import { computeNextRun } from '../services/schedule.service.js';

/**
 * In-process scheduler (replaces n8n + Redis/BullMQ).
 *
 * Every tick it:
 *  1. publishes posts whose scheduledAt has passed
 *  2. runs active workflows whose nextRunAt has passed
 *
 * Work is "claimed" with a conditional UPDATE, so running several API
 * instances never publishes the same post or workflow run twice.
 */

const MAX_PUBLISH_ATTEMPTS = 3;
const STUCK_PUBLISHING_MINUTES = 15;

let timer: NodeJS.Timeout | null = null;
let running = false;
let stopping = false;

async function publishDuePosts() {
  const now = new Date();
  const due = await prisma.post.findMany({
    where: { status: 'SCHEDULED', scheduledAt: { lte: now } },
    select: { id: true, publishAttempts: true },
    take: 20,
    orderBy: { scheduledAt: 'asc' },
  });

  for (const candidate of due) {
    if (stopping) return;
    const claimed = await prisma.post.updateMany({
      where: { id: candidate.id, status: 'SCHEDULED' },
      data: { status: 'PUBLISHING', publishAttempts: { increment: 1 } },
    });
    if (claimed.count === 0) continue; // another instance took it

    try {
      await publishPost(candidate.id);
      console.log(`[scheduler] Published scheduled post ${candidate.id}`);
    } catch (error) {
      const attempts = candidate.publishAttempts + 1;
      if (attempts < MAX_PUBLISH_ATTEMPTS) {
        // Retry with backoff: 2, 4 minutes...
        await prisma.post.update({
          where: { id: candidate.id },
          data: {
            status: 'SCHEDULED',
            scheduledAt: new Date(Date.now() + 2 ** attempts * 60_000),
          },
        });
        console.warn(`[scheduler] Publish failed for ${candidate.id} (attempt ${attempts}), will retry: ${describeError(error)}`);
      } else {
        console.error(`[scheduler] Giving up on post ${candidate.id}: ${describeError(error)}`);
      }
    }
  }
}

async function runDueWorkflows() {
  const now = new Date();

  // Initialise nextRunAt for workflows that don't have one yet.
  const uninitialised = await prisma.workflow.findMany({
    where: { isActive: true, nextRunAt: null },
    select: { id: true, schedule: true, timezone: true },
  });
  for (const wf of uninitialised) {
    try {
      await prisma.workflow.update({ where: { id: wf.id }, data: { nextRunAt: computeNextRun(wf.schedule, wf.timezone, now) } });
    } catch (error) {
      await prisma.workflow.update({ where: { id: wf.id }, data: { isActive: false, lastError: `Invalid schedule: ${describeError(error)}` } });
    }
  }

  const due = await prisma.workflow.findMany({
    where: { isActive: true, nextRunAt: { lte: now } },
    include: { site: true },
    take: 10,
    orderBy: { nextRunAt: 'asc' },
  });

  for (const workflow of due) {
    if (stopping) return;
    const scheduledFor = workflow.nextRunAt!;
    const nextRunAt = computeNextRun(workflow.schedule, workflow.timezone, now);

    const claimed = await prisma.workflow.updateMany({
      where: { id: workflow.id, isActive: true, nextRunAt: scheduledFor },
      data: { nextRunAt, lastRunAt: now },
    });
    if (claimed.count === 0) continue;

    // Skip runs that were missed by more than an hour (e.g. after downtime) instead of flooding the site.
    if (now.getTime() - scheduledFor.getTime() > 60 * 60_000) {
      console.warn(`[scheduler] Skipping stale run of workflow ${workflow.id} scheduled for ${scheduledFor.toISOString()}`);
      continue;
    }

    try {
      const result = await runWorkflow(workflow, scheduledFor);
      await prisma.workflow.update({ where: { id: workflow.id }, data: { lastError: null } });
      console.log(`[scheduler] Workflow ${workflow.id}: ${result.message}`);
    } catch (error) {
      const message = describeError(error);
      await prisma.workflow.update({ where: { id: workflow.id }, data: { lastError: message } });
      console.error(`[scheduler] Workflow ${workflow.id} failed: ${message}`);
    }
  }
}

async function recoverStuckPosts() {
  // Posts left in PUBLISHING (e.g. the server restarted mid-publish) are marked FAILED so the user can retry.
  const cutoff = new Date(Date.now() - STUCK_PUBLISHING_MINUTES * 60_000);
  await prisma.post.updateMany({
    where: { status: 'PUBLISHING', updatedAt: { lt: cutoff } },
    data: { status: 'FAILED', errorLog: 'Publishing was interrupted. Please try again.' },
  });
}

async function tick() {
  if (stopping) return;
  await runSchedulerTick();
}

/**
 * Runs one scheduler pass and waits for it to finish. Used on serverless hosts
 * (Vercel), where a cron request triggers each tick instead of setInterval.
 */
export async function runSchedulerTick(): Promise<{ ok: boolean; error?: string }> {
  if (running) return { ok: true, error: 'A tick is already running' };
  running = true;
  try {
    await recoverStuckPosts();
    await publishDuePosts();
    await runDueWorkflows();
    return { ok: true };
  } catch (error) {
    const message = describeError(error);
    console.error('[scheduler] Tick failed:', message);
    return { ok: false, error: message };
  } finally {
    running = false;
  }
}

export function startScheduler() {
  if (!env.SCHEDULER_ENABLED) {
    console.log('⏸️  Scheduler disabled (SCHEDULER_ENABLED=false)');
    return;
  }
  const intervalMs = env.SCHEDULER_INTERVAL_SECONDS * 1000;
  timer = setInterval(tick, intervalMs);
  setTimeout(tick, 5_000);
  console.log(`⏱️  Scheduler started (every ${env.SCHEDULER_INTERVAL_SECONDS}s)`);
}

export async function stopScheduler() {
  stopping = true;
  if (timer) clearInterval(timer);
  // Wait (briefly) for an in-flight tick to finish.
  for (let i = 0; i < 50 && running; i++) {
    await new Promise((r) => setTimeout(r, 200));
  }
}
