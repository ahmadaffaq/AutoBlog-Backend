import type { Workflow, Site } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { generateBlogPostNonStream } from './groq.service.js';
import { generateSEOData, calculateReadability } from './seo.service.js';
import { publishPost, uploadImageRefToSite, describeError } from './publisher.service.js';
import { dayNameInTimezone } from './schedule.service.js';

type WorkflowWithSite = Workflow & { site: Site };

const splitList = (value: unknown, stripHash = false): string[] => {
  const arr = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  return arr
    .map((v) => String(v).trim())
    .map((v) => (stripHash ? v.replace(/^#/, '') : v))
    .filter(Boolean);
};

/** Week number (1-based) since the workflow was created. */
function weekNumberFor(workflow: Workflow, at: Date): number {
  const days = Math.floor((at.getTime() - new Date(workflow.createdAt).getTime()) / 86_400_000);
  return Math.floor(Math.max(0, days) / 7) + 1;
}

export interface RunResult {
  status: 'published' | 'skipped';
  message: string;
  postId?: string;
}

/**
 * Generates (if needed) and publishes the post planned for the given moment.
 * This is what n8n used to trigger via webhook; it now runs in-process.
 */
export async function runWorkflow(
  workflow: WorkflowWithSite,
  at: Date = new Date(),
  overrides: { dayOfWeek?: string; weekNumber?: number; force?: boolean } = {}
): Promise<RunResult> {
  const dayOfWeek = overrides.dayOfWeek || dayNameInTimezone(at, workflow.timezone);
  const weekNumber = overrides.weekNumber || weekNumberFor(workflow, at);

  const scheduleData =
    typeof workflow.scheduleData === 'string' ? JSON.parse(workflow.scheduleData) : (workflow.scheduleData as any);
  const dayData = scheduleData?.plan?.[`week${weekNumber}`]?.[dayOfWeek];

  if (!dayData || !(dayData.title || dayData.baseTopic)) {
    return { status: 'skipped', message: `Nothing planned for ${dayOfWeek} of week ${weekNumber}` };
  }

  const title: string = dayData.title || `${dayData.baseTopic} — ${dayOfWeek} Edition`;
  // Guard against publishing the same planned post twice (e.g. a schedule that fires several times a day).
  if (!overrides.force) {
    const duplicate = await prisma.post.findFirst({
      where: {
        workflowId: workflow.id,
        title,
        status: { in: ['PUBLISHING', 'PUBLISHED'] },
        createdAt: { gte: new Date(at.getTime() - 20 * 60 * 60 * 1000) },
      },
      select: { id: true },
    });
    if (duplicate) {
      return { status: 'skipped', message: `"${title}" was already published today` };
    }
  }

  const keywords = splitList(dayData.keywords);
  const categories = splitList(dayData.categories);
  const tags = splitList(dayData.tags, true);
  const tone = workflow.tone || 'Professional';

  const content: string =
    dayData.description && String(dayData.description).trim()
      ? String(dayData.description)
      : await generateBlogPostNonStream({
          userId: workflow.userId,
          topic: title,
          keywords,
          tone,
          wordCount: workflow.wordCount || 1000,
          language: scheduleData?.language || 'English',
          description: undefined,
        });

  // Reuse SEO data prepared in the planner when available; otherwise generate it.
  const hasPlannedSeo = Boolean(dayData.seoTitle && dayData.metaDescription && dayData.slug);
  const seo = hasPlannedSeo
    ? {
        slug: String(dayData.slug),
        seoTitle: String(dayData.seoTitle),
        metaDescription: String(dayData.metaDescription),
        selectedKeyword: String(dayData.focusKeyword || keywords[0] || ''),
        schemaMarkup: dayData.schemaMarkup ? String(dayData.schemaMarkup) : undefined,
      }
    : await generateSEOData(workflow.userId, { postTitle: title, content, keywords, tone });

  const post = await prisma.post.create({
    data: {
      userId: workflow.userId,
      siteId: workflow.siteId,
      workflowId: workflow.id,
      title,
      slug: seo.slug,
      content,
      excerpt: seo.metaDescription,
      keywords,
      categories,
      tags,
      tone,
      wordCount: workflow.wordCount || 1000,
      status: 'PUBLISHING',
      metaDescription: seo.metaDescription,
      seoTitle: seo.seoTitle,
      focusKeyword: seo.selectedKeyword || null,
      schemaMarkup: seo.schemaMarkup || null,
      readabilityScore: calculateReadability(content).score,
      featuredImageUrl: dayData.imageUrl || null,
    },
  });

  let featuredMediaId: number | undefined;
  if (dayData.imageUrl) {
    try {
      featuredMediaId = await uploadImageRefToSite(workflow.site, String(dayData.imageUrl));
    } catch (imgError) {
      console.warn(`[workflow ${workflow.id}] Featured image upload failed: ${describeError(imgError)}`);
    }
  }

  await publishPost(post.id, { featuredMediaId });
  return { status: 'published', message: `Published "${title}"`, postId: post.id };
}
