import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const MAX_CUSTOM_AVATAR_BYTES = 8 * 1024 * 1024;
export const AVATAR_MIME_MAP: Readonly<Record<string, string>> = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
});

export type AvatarValidator = (bytes: Buffer) => boolean | Promise<boolean>;

export function selectCaptureSource<T extends { id: string }>(sources: T[], preferredId: string | null): T | undefined {
  // A missing explicit choice must not silently expose another window or screen.
  if (preferredId !== null) return sources.find(source => source.id === preferredId);
  return sources.find(source => source.id.startsWith('screen:')) ?? sources[0];
}

function ownedAvatarPath(userData: string, fileName?: string): string | null {
  if (typeof fileName !== 'string') return null;
  const ext = path.extname(fileName).toLowerCase();
  if (!AVATAR_MIME_MAP[ext]) return null;
  const stem = fileName.slice(0, -ext.length);
  if (!/^custom-avatar(?:-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})?$/.test(stem)) return null;
  return path.join(userData, fileName);
}

function readAvatarBytes(filePath: string): Buffer {
  const descriptor = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || !Number.isSafeInteger(stat.size) || stat.size <= 0) {
      throw new Error('所选图片文件无效');
    }
    if (stat.size > MAX_CUSTOM_AVATAR_BYTES) {
      throw new Error('图片超过 8MB，请压缩后再导入');
    }

    // Bound the read even if the selected file grows after the size check.
    const bytes = Buffer.allocUnsafe(stat.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = fs.readSync(descriptor, bytes, length, bytes.length - length, null);
      if (read === 0) break;
      length += read;
    }
    if (length !== stat.size) throw new Error('图片在读取期间发生变化，请重试');
    return bytes.subarray(0, length);
  } finally {
    fs.closeSync(descriptor);
  }
}

function toDataUrl(fileName: string, bytes: Buffer): string {
  return `data:${AVATAR_MIME_MAP[path.extname(fileName).toLowerCase()]};base64,${bytes.toString('base64')}`;
}

export async function readCustomAvatarDataUrl(userData: string, fileName?: string, validate?: AvatarValidator): Promise<string | null> {
  const filePath = ownedAvatarPath(userData, fileName);
  if (!filePath || !fileName) return null;
  try {
    // Do not follow a reserved-looking symlink into an unrelated user file.
    if (!fs.lstatSync(filePath).isFile()) return null;
    const bytes = readAvatarBytes(filePath);
    if (validate && await validate(bytes) !== true) return null;
    return toDataUrl(fileName, bytes);
  } catch {
    return null;
  }
}

export function removeCustomAvatar(userData: string, fileName?: string): boolean {
  const filePath = ownedAvatarPath(userData, fileName);
  if (!filePath) return false;
  try {
    if (!fs.lstatSync(filePath).isFile()) return false;
    fs.unlinkSync(filePath);
    return true;
  } catch {
    // Missing or locked old files do not invalidate an already committed config.
    return false;
  }
}

export async function importCustomAvatar(userData: string, sourcePath: string, validate: AvatarValidator): Promise<{ fileName: string; dataUrl: string }> {
  const ext = path.extname(sourcePath).toLowerCase();
  if (!AVATAR_MIME_MAP[ext]) throw new Error('仅支持 PNG / WebP / GIF / JPG 格式图片');
  const bytes = readAvatarBytes(sourcePath);
  if (await validate(bytes) !== true) throw new Error('所选图片无法解码，请选择有效的图片文件');

  // Keep the original bytes, including animation. The decoder is only a validator.
  const fileName = `custom-avatar-${randomUUID()}${ext}`;
  const filePath = path.join(userData, fileName);
  const dataUrl = toDataUrl(fileName, bytes);
  fs.mkdirSync(userData, { recursive: true });
  let descriptor: number | undefined;
  let created = false;
  try {
    descriptor = fs.openSync(filePath, 'wx', 0o600);
    created = true;
    fs.writeFileSync(descriptor, bytes);
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    return { fileName, dataUrl };
  } catch (error) {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch { /* Preserve the original error. */ }
    }
    if (created) {
      try { fs.unlinkSync(filePath); } catch { /* Never delete any previous avatar. */ }
    }
    throw error;
  }
}
