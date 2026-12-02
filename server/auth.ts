import { scrypt as scryptCb, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { db } from './db.ts';
import { paths, SESSION_TTL_MS } from './config.ts';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const AUTH_FILE = join(paths.config, 'auth.json');

type AuthFile = { v: 1; salt: string; hash: string };

// ---------- Passcode ----------

export function hasPasscode(): boolean {
  return existsSync(AUTH_FILE);
}

export async function setPasscode(passcode: string): Promise<void> {
  const salt = randomBytes(16);
  const hash = await scrypt(passcode, salt, 64, SCRYPT);
  const data: AuthFile = { v: 1, salt: salt.toString('base64'), hash: hash.toString('base64') };
  writeFileSync(AUTH_FILE, JSON.stringify(data), { mode: 0o600 });
}

export async function verifyPasscode(passcode: string): Promise<boolean> {
  if (!hasPasscode()) return false;
  const data = JSON.parse(readFileSync(AUTH_FILE, 'utf8')) as AuthFile;
  const expected = Buffer.from(data.hash, 'base64');
  const actual = await scrypt(passcode, Buffer.from(data.salt, 'base64'), expected.length, SCRYPT);
  return timingSafeEqual(expected, actual);
}

// ---------- Brute-force protection ----------
// Every request arrives from localhost (tailscale serve proxies it), so the limit is global:
// 5 free attempts, then a lockout that doubles each time (1 min, 2 min, 4 min ... capped at 1 h).

let failures = 0;
let lockedUntil = 0;

export function loginLockRemainingMs(): number {
  return Math.max(0, lockedUntil - Date.now());
}

export function recordLoginResult(ok: boolean): void {
  if (ok) {
    failures = 0;
    lockedUntil = 0;
    return;
  }
  failures++;
  if (failures >= 5) {
    const minutes = Math.min(60, 2 ** (failures - 5));
    lockedUntil = Date.now() + minutes * 60_000;
  }
}

// ---------- Sessions ----------

export type Session = { id: string; created_at: number; last_seen: number; expires_at: number; device: string; ip: string | null };

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const insertSession = db.prepare(
  'INSERT INTO sessions (id, created_at, last_seen, expires_at, device, ip) VALUES (?, ?, ?, ?, ?, ?)',
);
const getSession = db.prepare('SELECT * FROM sessions WHERE id = ?');
const touchSession = db.prepare('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE id = ?');
const deleteSessionStmt = db.prepare('DELETE FROM sessions WHERE id = ?');
const listSessionsStmt = db.prepare('SELECT * FROM sessions WHERE expires_at > ? ORDER BY last_seen DESC');
const purgeExpired = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');

/** Creates a session and returns the raw token for the cookie. Only its hash is stored. */
export function createSession(device: string, ip: string | null): { token: string; session: Session } {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const session: Session = { id: hashToken(token), created_at: now, last_seen: now, expires_at: now + SESSION_TTL_MS, device, ip };
  insertSession.run(session.id, session.created_at, session.last_seen, session.expires_at, device, ip);
  return { token, session };
}

/** Looks up a session from a cookie token, sliding its expiry forward. */
export function sessionFromToken(token: string | undefined): Session | null {
  if (!token) return null;
  const row = getSession.get(hashToken(token)) as Session | undefined;
  if (!row) return null;
  const now = Date.now();
  if (row.expires_at <= now) {
    deleteSessionStmt.run(row.id);
    return null;
  }
  // Only write when it matters, to keep SQLite writes rare.
  if (now - row.last_seen > 60_000) {
    row.last_seen = now;
    row.expires_at = now + SESSION_TTL_MS;
    touchSession.run(row.last_seen, row.expires_at, row.id);
  }
  return row;
}

export function deleteSession(id: string): boolean {
  return Number(deleteSessionStmt.run(id).changes) > 0;
}

export function listSessions(): Session[] {
  purgeExpired.run(Date.now());
  return listSessionsStmt.all(Date.now()) as Session[];
}

/** "Safari on iPhone", "Chrome on Mac" ... from a User-Agent header. Good enough for a device list. */
export function describeDevice(ua: string | undefined): string {
  if (!ua) return 'Unknown device';
  const os = /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) ? 'iPad'
    : /Android/.test(ua) ? 'Android'
    : /Macintosh|Mac OS X/.test(ua) ? 'Mac'
    : /Windows/.test(ua) ? 'Windows'
    : /Linux/.test(ua) ? 'Linux'
    : 'Unknown OS';
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /Firefox\//.test(ua) ? 'Firefox'
    : /CriOS|Chrome\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari'
    : 'Browser';
  return `${browser} on ${os}`;
}
