import { unlink } from 'fs/promises';
import { basename, join, resolve, sep } from 'path';

const PUBLIC_DIR = resolve(process.cwd(), 'public');

/**
 * Deletes an uploaded file from /public. Only bare file names are accepted:
 * anything containing a path separator or `..` is ignored, so a stored value
 * can never point outside the upload directory.
 */
export async function deleteFile(
  filename: string | null | undefined,
): Promise<void> {
  if (!filename || typeof filename !== 'string') return;
  if (basename(filename) !== filename || filename.includes('..')) return;
  const filePath = join(PUBLIC_DIR, filename);
  if (!filePath.startsWith(PUBLIC_DIR + sep)) return;
  try {
    await unlink(filePath);
  } catch {
    // File may not exist — non-critical
  }
}

export const MAX_PAGE_LIMIT = 100;
export const DEFAULT_PAGE_LIMIT = 10;

export function clampLimit(limit?: number): number {
  const val = limit ?? DEFAULT_PAGE_LIMIT;
  return Math.min(Math.max(val, 1), MAX_PAGE_LIMIT);
}

export const encodeBase64 = (value: string) =>
  Buffer.from(value).toString('base64');

export const decodeBase64 = (value: string) =>
  Buffer.from(value, 'base64').toString('utf-8');
