/**
 * Attachments: photos and files sent from a device are saved on the host under
 * ~/.omnibots/uploads and handed to the agent (images as images, other files by path).
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';
import { db } from './db.ts';
import { HOME } from './config.ts';

export const UPLOADS_DIR = join(HOME, 'uploads');
mkdirSync(UPLOADS_DIR, { recursive: true, mode: 0o700 });

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
/** Image types both agents can look at directly. */
export const VISION_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

db.exec(`
  CREATE TABLE IF NOT EXISTS uploads (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    mime        TEXT NOT NULL,
    size        INTEGER NOT NULL,
    path        TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  );
`);

export type Upload = { id: string; name: string; mime: string; size: number; path: string; created_at: number };
export type PublicUpload = { id: string; name: string; mime: string; size: number; image: boolean };

const insert = db.prepare('INSERT INTO uploads (id, name, mime, size, path, created_at) VALUES (?, ?, ?, ?, ?, ?)');
const getOne = db.prepare('SELECT * FROM uploads WHERE id = ?');

export const toPublic = (u: Upload): PublicUpload => ({ id: u.id, name: u.name, mime: u.mime, size: u.size, image: VISION_TYPES.has(u.mime) });

function safeName(name: string): string {
  const cleaned = name.normalize('NFC').replace(/[\/\\\0:]/g, '_').replace(/^\.+/, '').trim().slice(0, 120);
  return cleaned || 'file';
}

export function saveUpload(name: string, mime: string, base64: string): Upload {
  const data = Buffer.from(base64, 'base64');
  if (!data.length) throw Object.assign(new Error('Empty file'), { status: 400 });
  if (data.length > MAX_UPLOAD_BYTES) throw Object.assign(new Error('Files can be at most 20 MB'), { status: 413 });
  const id = randomUUID();
  const clean = safeName(name);
  const ext = extname(clean).toLowerCase();
  const dir = join(UPLOADS_DIR, id);
  mkdirSync(dir, { mode: 0o700 });
  const path = join(dir, clean);
  writeFileSync(path, data, { mode: 0o600 });
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(mime) ? mime.toLowerCase() : 'application/octet-stream';
  const upload: Upload = { id, name: clean || `file${ext}`, mime: type, size: data.length, path, created_at: Date.now() };
  insert.run(upload.id, upload.name, upload.mime, upload.size, upload.path, upload.created_at);
  return upload;
}

export function getUpload(id: string): Upload | null {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  return (getOne.get(id) as Upload | undefined) ?? null;
}
