import crypto from 'crypto';
import { env } from '../config/env.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;

function getKey(): Buffer {
  if (env.ENCRYPTION_KEY) {
    return Buffer.from(env.ENCRYPTION_KEY, 'hex');
  }
  // Only reachable outside production (env validation requires the key in production).
  console.warn('⚠️  ENCRYPTION_KEY not set. Using a temporary key — stored credentials will not survive a restart.');
  return crypto.randomBytes(32);
}

const ENCRYPTION_KEY = getKey();

export function encrypt(text: string): string {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, ENCRYPTION_KEY, iv);
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted}`;
}

export function decrypt(encryptedData: string): string {
  const parts = encryptedData.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted data format');
  }
  const iv = Buffer.from(parts[0], 'hex');
  const tag = Buffer.from(parts[1], 'hex');
  const decipher = crypto.createDecipheriv(ALGORITHM, ENCRYPTION_KEY, iv);
  decipher.setAuthTag(tag);
  let decrypted = decipher.update(parts[2], 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

export function encryptObject(obj: Record<string, string | undefined>): Record<string, string> {
  const encrypted: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    encrypted[key] = encrypt(String(value));
  }
  return encrypted;
}

export function decryptObject(obj: unknown): Record<string, string> {
  const decrypted: Record<string, string> = {};
  if (!obj || typeof obj !== 'object') return decrypted;
  for (const [key, value] of Object.entries(obj as Record<string, string>)) {
    decrypted[key] = decrypt(value);
  }
  return decrypted;
}
