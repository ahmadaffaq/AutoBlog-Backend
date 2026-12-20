import fs from 'fs/promises';
import path from 'path';
import axios from 'axios';
import type { Site } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { assertPublicUrl } from '../lib/safeUrl.js';
import { env } from '../config/env.js';
import { publishToWordPress, uploadMediaToWordPress } from './wordpress.service.js';
import { LOCAL_UPLOAD_DIR } from './storage.service.js';

export function assertPublishable(site: Site) {
  if (site.platform !== 'WORDPRESS') {
    throw new Error('Publishing is currently supported for WordPress sites only.');
  }
}

/**
 * Publishes a stored post to its site and records the result.
 * Throws on failure after marking the post FAILED.
 */
export async function publishPost(postId: string, opts: { featuredMediaId?: number } = {}) {
  const post = await prisma.post.findUnique({ where: { id: postId }, include: { site: true } });
  if (!post) throw new Error('Post not found');

  try {
    assertPublishable(post.site);
    const featuredMediaId = opts.featuredMediaId ?? post.featuredMediaId ?? undefined;
    const result = await publishToWordPress(post.site, {
      title: post.title,
      content: post.content,
      excerpt: post.metaDescription || post.excerpt || undefined,
      slug: post.slug,
      categories: post.categories,
      tags: post.tags,
      featuredMediaId,
      metaDescription: post.metaDescription || undefined,
      seoTitle: post.seoTitle || undefined,
      focusKeyword: post.focusKeyword || undefined,
      schemaMarkup: post.schemaMarkup || undefined,
    });

    return await prisma.post.update({
      where: { id: postId },
      data: {
        status: 'PUBLISHED',
        publishedAt: new Date(),
        wpPostId: result.id,
        errorLog: null,
        ...(featuredMediaId ? { featuredMediaId } : {}),
      },
    });
  } catch (error) {
    await prisma.post.update({
      where: { id: postId },
      data: { status: 'FAILED', errorLog: describeError(error) },
    });
    throw error;
  }
}

/** Loads an image from our own storage (local disk or Supabase public URL) or a public URL. */
export async function loadImage(ref: string): Promise<{ buffer: Buffer; mimetype: string; filename: string }> {
  const apiBase = env.PUBLIC_API_URL.replace(/\/$/, '');
  let localPath: string | null = null;
  if (ref.startsWith('/uploads/')) localPath = ref.slice('/uploads/'.length);
  else if (ref.startsWith(`${apiBase}/uploads/`)) localPath = ref.slice(`${apiBase}/uploads/`.length);

  if (localPath !== null) {
    const full = path.resolve(LOCAL_UPLOAD_DIR, localPath);
    if (!full.startsWith(LOCAL_UPLOAD_DIR)) throw new Error('Invalid image path');
    const buffer = await fs.readFile(full);
    const ext = path.extname(full).toLowerCase();
    const mimetype = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
    return { buffer, mimetype, filename: path.basename(full) };
  }

  await assertPublicUrl(ref);
  const response = await axios.get(ref, {
    responseType: 'arraybuffer',
    timeout: 20_000,
    maxContentLength: 10 * 1024 * 1024,
    maxRedirects: 2,
  });
  const header = response.headers['content-type'];
  const mimetype = (Array.isArray(header) ? header[0] : String(header || 'image/jpeg')).split(';')[0];
  if (!mimetype.startsWith('image/')) throw new Error('URL did not return an image');
  return {
    buffer: Buffer.from(response.data),
    mimetype,
    filename: `image_${Date.now()}.${mimetype.split('/')[1] || 'jpg'}`,
  };
}

export async function uploadImageRefToSite(site: Site, ref: string): Promise<number> {
  const img = await loadImage(ref);
  return uploadMediaToWordPress(site, { buffer: img.buffer, originalname: img.filename, mimetype: img.mimetype });
}

export function describeError(error: unknown): string {
  const anyErr = error as any;
  const wpMessage = anyErr?.response?.data?.message;
  const status = anyErr?.response?.status;
  const base = wpMessage || anyErr?.message || 'Unknown error';
  return (status ? `[${status}] ${base}` : base).slice(0, 1000);
}
