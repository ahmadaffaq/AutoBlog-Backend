import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env, isServerless } from '../config/env.js';
import { extensionFor } from '../middleware/upload.js';

/**
 * File storage. Uses Supabase Storage when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
 * are configured (required in production: container disks are wiped on redeploy),
 * otherwise writes to ./uploads for local development.
 */
export const LOCAL_UPLOAD_DIR = path.resolve(__dirname, '../../uploads');

let supabase: SupabaseClient | null = null;
if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
  supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
} else if (env.NODE_ENV === 'production') {
  console.warn('⚠️  Supabase Storage is not configured; uploads go to local disk and will be lost on redeploy.');
}

export const usingSupabaseStorage = () => supabase !== null;

/**
 * Stores an image and returns its public URL.
 * @param folder logical folder, e.g. "post-images/<userId>"
 */
export async function storeImage(folder: string, file: { buffer: Buffer; mimetype: string }): Promise<string> {
  const safeFolder = folder.replace(/[^a-zA-Z0-9/_-]/g, '');
  const filename = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}${extensionFor(file.mimetype)}`;
  const objectPath = `${safeFolder}/${filename}`;

  if (supabase) {
    const bucket = supabase.storage.from(env.SUPABASE_STORAGE_BUCKET);
    const { error } = await bucket.upload(objectPath, file.buffer, {
      contentType: file.mimetype,
      upsert: false,
    });
    if (error) throw new Error(`Storage upload failed: ${error.message}`);
    return bucket.getPublicUrl(objectPath).data.publicUrl;
  }

  if (isServerless) {
    // Serverless filesystems are read-only (and per-instance), so local uploads can't work there.
    throw new Error('Image uploads need Supabase Storage: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  }

  const target = path.join(LOCAL_UPLOAD_DIR, objectPath);
  if (!target.startsWith(LOCAL_UPLOAD_DIR)) throw new Error('Invalid upload path');
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, file.buffer);
  return `${env.PUBLIC_API_URL.replace(/\/$/, '')}/uploads/${objectPath}`;
}

/** Resolves a stored image reference (absolute URL or legacy "/uploads/..." path) to an absolute URL. */
export function resolveImageUrl(ref: string): string {
  if (ref.startsWith('/')) return `${env.PUBLIC_API_URL.replace(/\/$/, '')}${ref}`;
  return ref;
}
