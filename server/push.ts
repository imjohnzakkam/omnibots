/**
 * Web Push notifications. Each signed-in device can subscribe; omnibots then notifies it when an
 * agent needs approval or finishes, unless that device has omnibots open and visible right now.
 *
 * iPhone/iPad: works only when omnibots is added to the Home Screen (iOS 16.4+), which is
 * how Safari allows web apps to receive pushes.
 */
import webpush from 'web-push';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { Agent } from 'node:https';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { db, logEvent } from './db.ts';
import { paths } from './config.ts';

const VAPID_FILE = join(paths.config, 'vapid.json');

// Node races IPv6/IPv4 addresses with a 250 ms limit per attempt. Over a slower link (the Air
// takes ~265 ms to reach Apple's push service) every attempt gets cut off, so allow longer.
setDefaultAutoSelectFamilyAttemptTimeout(2_000);
const agent = new Agent({ keepAlive: true, timeout: 15_000 });

function vapid(): { publicKey: string; privateKey: string } {
  if (existsSync(VAPID_FILE)) return JSON.parse(readFileSync(VAPID_FILE, 'utf8'));
  const keys = webpush.generateVAPIDKeys();
  writeFileSync(VAPID_FILE, JSON.stringify(keys), { mode: 0o600 });
  return keys;
}
const keys = vapid();
// The push services want a contact for the sender; a neutral placeholder keeps personal details out.
webpush.setVapidDetails(process.env.OMNIBOTS_PUSH_SUBJECT ?? 'mailto:omnibots@example.com', keys.publicKey, keys.privateKey);
export const VAPID_PUBLIC_KEY = keys.publicKey;

db.exec(`
  CREATE TABLE IF NOT EXISTS push_subs (
    endpoint    TEXT PRIMARY KEY,
    session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    p256dh      TEXT NOT NULL,
    auth        TEXT NOT NULL,
    device      TEXT,
    created_at  INTEGER NOT NULL
  );
`);

const q = {
  upsert: db.prepare(`INSERT INTO push_subs (endpoint, session_id, p256dh, auth, device, created_at) VALUES (?, ?, ?, ?, ?, ?)
                      ON CONFLICT (endpoint) DO UPDATE SET session_id = excluded.session_id, p256dh = excluded.p256dh, auth = excluded.auth`),
  del: db.prepare('DELETE FROM push_subs WHERE endpoint = ?'),
  delForSession: db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND session_id = ?'),
  all: db.prepare('SELECT * FROM push_subs'),
  forSession: db.prepare('SELECT * FROM push_subs WHERE session_id = ?'),
};

type Sub = { endpoint: string; session_id: string; p256dh: string; auth: string; device: string | null };

export function addSubscription(sessionId: string, device: string, sub: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }): boolean {
  const { endpoint } = sub;
  const p256dh = sub.keys?.p256dh, auth = sub.keys?.auth;
  if (typeof endpoint !== 'string' || !/^https:\/\//.test(endpoint) || endpoint.length > 2048) return false;
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 200 || auth.length > 100) return false;
  q.upsert.run(endpoint, sessionId, p256dh, auth, device, Date.now());
  return true;
}

export function removeSubscription(sessionId: string, endpoint: string): void {
  q.delForSession.run(endpoint, sessionId);
}

export function sessionHasPush(sessionId: string): boolean {
  return (q.forSession.all(sessionId) as Sub[]).length > 0;
}

/** Set by the server: is this session looking at omnibots right now? */
let isWatching: (sessionId: string) => boolean = () => false;
export function setWatchingCheck(fn: (sessionId: string) => boolean): void {
  isWatching = fn;
}

export type Notice = { title: string; body: string; url?: string; tag?: string };

async function sendTo(sub: Sub, n: Notice): Promise<boolean> {
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(n),
      { TTL: 60 * 60, urgency: 'high', topic: n.tag?.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || undefined, agent, timeout: 15_000 },
    );
    return true;
  } catch (err) {
    const e = err as { statusCode?: number; body?: string; code?: string; message?: string };
    if (e.statusCode === 404 || e.statusCode === 410) q.del.run(sub.endpoint); // the device unsubscribed or reset
    else {
      const why = e.statusCode ? `HTTP ${e.statusCode}${e.body ? ` ${String(e.body).slice(0, 120)}` : ''}` : e.code || e.message || 'network error';
      logEvent('system', `Push to ${sub.device ?? 'a device'} failed (${why})`);
    }
    return false;
  }
}

/** Notify every subscribed device that isn't currently looking at omnibots. */
export async function notify(n: Notice): Promise<void> {
  const subs = (q.all.all() as Sub[]).filter((s) => !isWatching(s.session_id));
  await Promise.all(subs.map((s) => sendTo(s, n)));
}

/** A test notification to one session's devices, even while it is watching. */
export async function notifySession(sessionId: string, n: Notice): Promise<number> {
  const subs = q.forSession.all(sessionId) as Sub[];
  const ok = await Promise.all(subs.map((s) => sendTo(s, n)));
  return ok.filter(Boolean).length;
}
