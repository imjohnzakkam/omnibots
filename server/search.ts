/**
 * Search for the ⌘K palette: chats, message history, automations, and files on the host
 * (via macOS Spotlight, so it's fast and needs no index of our own).
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { stat, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, sep } from 'node:path';
import { db } from './db.ts';
import { listAutomations, describeSchedule } from './automations.ts';

const run = promisify(execFile);
const HOME = homedir();

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** A short excerpt of `text` around the first match of `q`. */
function snippet(text: string, q: string, width = 120): string | null {
  const flat = text.replace(/\s+/g, ' ');
  const i = flat.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return null;
  const start = Math.max(0, i - Math.floor((width - q.length) / 2));
  const end = Math.min(flat.length, start + width);
  return (start > 0 ? '…' : '') + flat.slice(start, end).trim() + (end < flat.length ? '…' : '');
}

const qChats = db.prepare(`SELECT id, title, agent, automation_id, updated_at FROM conversations
                           WHERE title LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT 12`);
const qMessages = db.prepare(`SELECT i.conversation_id AS cid, i.kind, i.data, i.ts, c.title, c.agent
                              FROM items i JOIN conversations c ON c.id = i.conversation_id
                              WHERE i.kind IN ('user', 'assistant') AND i.data LIKE ? ESCAPE '\\'
                              ORDER BY i.ts DESC LIMIT 60`);

export function searchLocal(raw: string) {
  const q = raw.trim().slice(0, 200);
  if (!q) return { chats: [], messages: [], automations: [] };
  const like = `%${likeEscape(q)}%`;

  const chats = qChats.all(like) as any[];
  const seenMsgChat = new Set<string>();
  const messages: any[] = [];
  for (const r of qMessages.all(like) as any[]) {
    const text = (() => { try { return String(JSON.parse(r.data).text ?? ''); } catch { return ''; } })();
    const s = snippet(text, q); // the LIKE also matches JSON keys/escapes, so confirm on the real text
    if (!s || seenMsgChat.has(r.cid)) continue;
    seenMsgChat.add(r.cid);
    messages.push({ conversationId: r.cid, title: r.title, agent: r.agent, who: r.kind, snippet: s, ts: r.ts });
    if (messages.length >= 10) break;
  }
  const ql = q.toLowerCase();
  const automations = listAutomations()
    .filter((a) => a.name.toLowerCase().includes(ql) || a.prompt.toLowerCase().includes(ql))
    .slice(0, 8)
    .map((a) => ({ id: a.id, name: a.name, scheduleText: describeSchedule(a.schedule), enabled: !!a.enabled }));
  return { chats, messages, automations };
}

// ---------- files (Spotlight) ----------

const SKIP = [
  /\/node_modules\//, /\/Library\//, /\/\.[^/]+/, /\.omnibots/,
  /\/(dist|build|\.next|target|__pycache__|venv|\.venv|site-packages|Pods|DerivedData|vendor)\//,
  /\/(mini|ana)conda\d*\/(pkgs|lib|envs)\//,
];

export async function searchFiles(raw: string) {
  const q = raw.trim().slice(0, 100);
  if (q.length < 2) return [];
  let out = '';
  try {
    ({ stdout: out } = await run('/usr/bin/mdfind', ['-onlyin', HOME, '-name', q], { timeout: 3_000, maxBuffer: 4 * 1024 * 1024 }));
  } catch (err) {
    out = (err as { stdout?: string }).stdout ?? ''; // a timeout still returns what it found
  }
  const paths = out.split('\n').filter((p) => p && !SKIP.some((re) => re.test(p.slice(HOME.length)))).slice(0, 300);
  const ql = q.toLowerCase();
  const scored = await Promise.all(paths.slice(0, 150).map(async (p) => {
    const s = await stat(p).catch(() => null);
    if (!s) return null;
    const name = basename(p);
    const n = name.toLowerCase();
    const depth = p.split(sep).length;
    const ageDays = (Date.now() - s.mtimeMs) / 86_400_000;
    const score = (n === ql ? 50 : n.startsWith(ql) ? 25 : 0) + (s.isDirectory() ? 6 : 0) - depth * 2 - Math.min(20, ageDays / 30);
    return { path: p, name, dir: dirname(p).replace(HOME, '~'), isDir: s.isDirectory(), size: s.size, mtime: s.mtimeMs, score };
  }));
  return scored.filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => b.score - a.score).slice(0, 12).map(({ score, ...r }) => r);
}

/** Resolves a path the user may download: a regular, non-hidden file inside home, outside ~/Library. */
export async function downloadablePath(p: string): Promise<{ path: string; size: number } | null> {
  if (typeof p !== 'string' || !p.startsWith('/')) return null;
  let real: string;
  try { real = await realpath(p); } catch { return null; }
  if (!real.startsWith(HOME + sep)) return null;
  const rel = real.slice(HOME.length);
  if (SKIP.some((re) => re.test(rel)) || /\/\.ssh\/|\/\.omnibots\//.test(rel)) return null;
  const s = await stat(real).catch(() => null);
  if (!s?.isFile() || s.size > 200 * 1024 * 1024) return null;
  return { path: real, size: s.size };
}
