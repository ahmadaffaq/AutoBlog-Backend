import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import type { RequestWithAuth } from '../types.js';
import { imageUpload } from '../middleware/upload.js';
import { storeImage } from '../services/storage.service.js';
import { generateDescription, generateWorkflowPlan } from '../services/groq.service.js';
import { buildCronExpression, computeNextRun, isValidTimezone } from '../services/schedule.service.js';
import { runWorkflow } from '../services/workflowRunner.service.js';
import { describeError } from '../services/publisher.service.js';

const router: Router = Router();

const scheduleDataSchema = z
  .object({
    type: z.string().optional(),
    time: z.string().regex(/^\d{1,2}:\d{2}$/).optional(),
    days: z.array(z.union([z.string(), z.number()])).optional(),
    cronExpression: z.string().max(100).optional(),
  })
  .passthrough();

const optionalText = (max: number) => z.string().max(max).optional().nullable();

const workflowBodySchema = z.object({
  siteId: z.string().min(1),
  name: z.string().trim().min(1, 'Name is required').max(200),
  tone: z.string().max(50).default('Professional'),
  wordCount: z.coerce.number().int().min(100).max(5000).default(1000),
  timezone: z.string().max(64).optional(),
  scheduleData: scheduleDataSchema,
  referenceContent: optionalText(20000),
  contactPhone: optionalText(50),
  contactEmail: optionalText(254),
  contactWebsite: optionalText(500),
  targetAudience: optionalText(500),
  blogGoal: optionalText(50),
});

const updateWorkflowSchema = workflowBodySchema.partial();

const firstIssue = (error: z.ZodError) => error.issues[0]?.message || 'Invalid input';

async function findOwnedWorkflow(id: string, userId: string) {
  return prisma.workflow.findFirst({ where: { id, userId } });
}

// List workflows
router.get('/', async (req: RequestWithAuth, res, next) => {
  try {
    const workflows = await prisma.workflow.findMany({
      where: { userId: req.auth!.userId },
      include: { site: { select: { name: true, url: true } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ success: true, data: workflows });
  } catch (error) {
    next(error);
  }
});

// Upload an image for a planned day
router.post('/upload-image', imageUpload.single('image'), async (req: RequestWithAuth, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'No image provided' });
    const url = await storeImage(`workflow-images/${req.auth!.userId}`, req.file);
    res.json({ success: true, data: { url } });
  } catch (error) {
    next(error);
  }
});

// AI: plan titles for a workflow
router.post('/generate-plan', async (req: RequestWithAuth, res) => {
  try {
    const { name, count, tone = 'Professional', language = 'English', wordCount = 1000 } = req.body ?? {};
    if (!name || typeof name !== 'string') return res.status(400).json({ success: false, error: 'Name is required' });
    const countNum = Number(count);
    const safeCount = Number.isInteger(countNum) && countNum > 0 && countNum <= 60 ? countNum : 7;
    const plan = await generateWorkflowPlan({
      userId: req.auth!.userId,
      workflowName: name.slice(0, 300),
      count: safeCount,
      tone,
      language,
      wordCount,
    });
    res.json({ success: true, data: plan });
  } catch (error: any) {
    console.error('Error generating plan:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to generate plan' });
  }
});

// AI: description for a planned post
router.post('/generate-description', async (req: RequestWithAuth, res) => {
  try {
    const {
      title,
      keywords = [],
      categories = '',
      tags = '',
      wordCount = 1000,
      tone = 'Professional',
      language = 'English',
      descriptionFormat = 'articleBody',
    } = req.body ?? {};
    if (!title) return res.status(400).json({ success: false, error: 'Title is required' });
    const description = await generateDescription({
      userId: req.auth!.userId,
      title,
      keywords,
      categories,
      tags,
      wordCount,
      tone,
      language,
      descriptionFormat,
    });
    res.json({ success: true, data: { description } });
  } catch (error: any) {
    console.error('Error generating description:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to generate description' });
  }
});

// Create workflow
router.post('/', async (req: RequestWithAuth, res, next) => {
  try {
    const userId = req.auth!.userId;
    const parsed = workflowBodySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: firstIssue(parsed.error) });
    const data = parsed.data;

    const site = await prisma.site.findFirst({ where: { id: data.siteId, userId } });
    if (!site) return res.status(404).json({ success: false, error: 'Site not found' });

    const schedule = buildCronExpression(data.scheduleData as any);
    const timezone = isValidTimezone(data.timezone) ? data.timezone : 'UTC';

    const workflow = await prisma.workflow.create({
      data: {
        userId,
        siteId: data.siteId,
        name: data.name,
        schedule,
        timezone,
        topic: 'Custom Workflow',
        keywords: [],
        tone: data.tone,
        wordCount: data.wordCount,
        scheduleData: data.scheduleData as any,
        isActive: true,
        nextRunAt: computeNextRun(schedule, timezone),
        referenceContent: data.referenceContent ?? null,
        contactPhone: data.contactPhone ?? null,
        contactEmail: data.contactEmail ?? null,
        contactWebsite: data.contactWebsite ?? null,
        targetAudience: data.targetAudience ?? null,
        blogGoal: data.blogGoal ?? 'rank',
      },
    });

    res.status(201).json({ success: true, data: workflow });
  } catch (error) {
    next(error);
  }
});

// Toggle active
router.patch('/:id/toggle', async (req: RequestWithAuth, res, next) => {
  try {
    const workflow = await findOwnedWorkflow(req.params.id, req.auth!.userId);
    if (!workflow) return res.status(404).json({ success: false, error: 'Workflow not found' });

    const isActive = !workflow.isActive;
    const updated = await prisma.workflow.update({
      where: { id: workflow.id },
      data: {
        isActive,
        // Re-arm from "now" so re-activating doesn't fire a backlog of missed runs.
        nextRunAt: isActive ? computeNextRun(workflow.schedule, workflow.timezone) : null,
        ...(isActive ? { lastError: null } : {}),
      },
    });
    res.json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
});

// Run now (manual trigger) — publishes today's planned post immediately
router.post('/:id/run', async (req: RequestWithAuth, res) => {
  const workflow = await prisma.workflow.findFirst({
    where: { id: req.params.id, userId: req.auth!.userId },
    include: { site: true },
  });
  if (!workflow) return res.status(404).json({ success: false, error: 'Workflow not found' });

  try {
    const { dayOfWeek, weekNumber, force } = req.body ?? {};
    const result = await runWorkflow(workflow, new Date(), {
      dayOfWeek: typeof dayOfWeek === 'string' ? dayOfWeek : undefined,
      weekNumber: Number.isInteger(weekNumber) ? weekNumber : undefined,
      force: force === true,
    });
    await prisma.workflow.update({ where: { id: workflow.id }, data: { lastRunAt: new Date(), lastError: null } });
    res.json({ success: true, data: result });
  } catch (error) {
    const message = describeError(error);
    await prisma.workflow.update({ where: { id: workflow.id }, data: { lastError: message } });
    res.status(502).json({ success: false, error: message });
  }
});

// Delete
router.delete('/:id', async (req: RequestWithAuth, res, next) => {
  try {
    const workflow = await findOwnedWorkflow(req.params.id, req.auth!.userId);
    if (!workflow) return res.status(404).json({ success: false, error: 'Workflow not found' });
    await prisma.workflow.delete({ where: { id: workflow.id } });
    res.json({ success: true, message: 'Workflow deleted' });
  } catch (error) {
    next(error);
  }
});

// Get one
router.get('/:id', async (req: RequestWithAuth, res, next) => {
  try {
    const workflow = await prisma.workflow.findFirst({
      where: { id: req.params.id, userId: req.auth!.userId },
      include: { site: { select: { name: true, url: true } } },
    });
    if (!workflow) return res.status(404).json({ success: false, error: 'Workflow not found' });
    res.json({ success: true, data: workflow });
  } catch (error) {
    next(error);
  }
});

// Update
router.put('/:id', async (req: RequestWithAuth, res, next) => {
  try {
    const userId = req.auth!.userId;
    const workflow = await findOwnedWorkflow(req.params.id, userId);
    if (!workflow) return res.status(404).json({ success: false, error: 'Workflow not found' });

    const parsed = updateWorkflowSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: firstIssue(parsed.error) });
    const data = parsed.data;

    if (data.siteId && data.siteId !== workflow.siteId) {
      const site = await prisma.site.findFirst({ where: { id: data.siteId, userId } });
      if (!site) return res.status(404).json({ success: false, error: 'Site not found' });
    }

    const schedule = data.scheduleData ? buildCronExpression(data.scheduleData as any) : workflow.schedule;
    const timezone = isValidTimezone(data.timezone) ? data.timezone : workflow.timezone;
    const scheduleChanged = schedule !== workflow.schedule || timezone !== workflow.timezone;

    const updated = await prisma.workflow.update({
      where: { id: workflow.id },
      data: {
        name: data.name ?? workflow.name,
        siteId: data.siteId ?? workflow.siteId,
        schedule,
        timezone,
        tone: data.tone ?? workflow.tone,
        wordCount: data.wordCount ?? workflow.wordCount,
        ...(data.scheduleData ? { scheduleData: data.scheduleData as any } : {}),
        ...(scheduleChanged && workflow.isActive ? { nextRunAt: computeNextRun(schedule, timezone) } : {}),
        ...(data.referenceContent !== undefined ? { referenceContent: data.referenceContent } : {}),
        ...(data.contactPhone !== undefined ? { contactPhone: data.contactPhone } : {}),
        ...(data.contactEmail !== undefined ? { contactEmail: data.contactEmail } : {}),
        ...(data.contactWebsite !== undefined ? { contactWebsite: data.contactWebsite } : {}),
        ...(data.targetAudience !== undefined ? { targetAudience: data.targetAudience } : {}),
        ...(data.blogGoal !== undefined ? { blogGoal: data.blogGoal } : {}),
      },
    });
    res.json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
});

// Update only the content plan
router.put('/:id/schedule', async (req: RequestWithAuth, res, next) => {
  try {
    const workflow = await findOwnedWorkflow(req.params.id, req.auth!.userId);
    if (!workflow) return res.status(404).json({ success: false, error: 'Workflow not found' });

    const parsed = scheduleDataSchema.safeParse(req.body?.scheduleData);
    if (!parsed.success) return res.status(400).json({ success: false, error: 'Invalid schedule data' });

    const updated = await prisma.workflow.update({
      where: { id: workflow.id },
      data: { scheduleData: parsed.data as any },
    });
    res.json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
});

export { router as workflowsRouter };
