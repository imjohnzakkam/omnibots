/**
 * Automations: an agent task on a schedule ("every weekday at 8:00, summarise …").
 * Each run is an ordinary chat, so you can read it, follow up, or approve from your phone.
 * Times are in the host Mac's time zone. Missed runs (Mac off) run once when it is back.
 */
import { randomUUID } from 'node:crypto';
import { db, logEvent } from './db.ts';
import { createConversation, startTurn, runningCount, MAX_CONCURRENT_RUNS, deleteConversation, bus } from './runs.ts';
import type { AccessLevel, AgentId } from './agents/types.ts';
import { EventEmitter } from 'node:events';

export type Schedule =
  | { type: 'daily'; time: string }
  | { type: 'weekdays'; time: string }
  | { type: 'weekly'; day: number; time: string } // 0 = Sunday
  | { type: 'interval'; hours: number };

export type Automation = {
  id: string; name: string; prompt: string; agent: AgentId; model: string | null; effort: string | null;
  cwd: string; access: AccessLevel; computer_use: number; schedule: Schedule; enabled: number;
  created_at: number; updated_at: number; last_run_at: number | null; next_run_at: number | null;
  last_status: string | null; last_conversation_id: string | null;
};

db.exec(`
  CREATE TABLE IF NOT EXISTS automations (
    id                    TEXT PRIMARY KEY,
    name                  TEXT NOT NULL,
    prompt                TEXT NOT NULL,
    agent                 TEXT NOT NULL,
    model                 TEXT,
    effort                TEXT,
    cwd                   TEXT NOT NULL,
    access                TEXT NOT NULL,
    computer_use          INTEGER NOT NULL DEFAULT 0,
    schedule              TEXT NOT NULL,
    enabled               INTEGER NOT NULL DEFAULT 1,
    created_at            INTEGER NOT NULL,
    updated_at            INTEGER NOT NULL,
    last_run_at           INTEGER,
    next_run_at           INTEGER,
    last_status           TEXT,
    last_conversation_id  TEXT
  );
`);

export const automationEvents = new EventEmitter();

const row = (r: any): Automation => ({ ...r, schedule: JSON.parse(r.schedule) });
const q = {
  all: db.prepare('SELECT * FROM automations ORDER BY created_at'),
  one: db.prepare('SELECT * FROM automations WHERE id = ?'),
  insert: db.prepare(`INSERT INTO automations (id, name, prompt, agent, model, effort, cwd, access, computer_use, schedule, enabled, created_at, updated_at, next_run_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  update: db.prepare(`UPDATE automations SET name = ?, prompt = ?, agent = ?, model = ?, effort = ?, cwd = ?, access = ?, computer_use = ?,
                      schedule = ?, enabled = ?, updated_at = ?, next_run_at = ? WHERE id = ?`),
  ran: db.prepare('UPDATE automations SET last_run_at = ?, next_run_at = ?, last_status = ?, last_conversation_id = ? WHERE id = ?'),
  del: db.prepare('DELETE FROM automations WHERE id = ?'),
  due: db.prepare('SELECT * FROM automations WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at'),
};

export const listAutomations = () => (q.all.all() as any[]).map(row);
export const getAutomation = (id: string) => { const r = q.one.get(id); return r ? row(r) : null; };

// ---------- schedules ----------

function parseTime(t: string): [number, number] {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(t);
  if (!m) throw Object.assign(new Error('Enter a time like 08:30.'), { status: 400 });
  return [Number(m[1]), Number(m[2])];
}

export function validSchedule(s: any): Schedule {
  switch (s?.type) {
    case 'daily': case 'weekdays': parseTime(s.time); return { type: s.type, time: s.time };
    case 'weekly': {
      parseTime(s.time);
      const day = Number(s.day);
      if (!Number.isInteger(day) || day < 0 || day > 6) throw Object.assign(new Error('Choose a day of the week.'), { status: 400 });
      return { type: 'weekly', day, time: s.time };
    }
    case 'interval': {
      const hours = Number(s.hours);
      if (!Number.isInteger(hours) || hours < 1 || hours > 168) throw Object.assign(new Error('Repeat every 1 to 168 hours.'), { status: 400 });
      return { type: 'interval', hours };
    }
    default: throw Object.assign(new Error('Choose how often it repeats.'), { status: 400 });
  }
}

/** The next run strictly after `from`, in the host's local time. */
export function nextRun(s: Schedule, from = Date.now()): number {
  if (s.type === 'interval') return from + s.hours * 3_600_000;
  const [h, m] = parseTime(s.time);
  const d = new Date(from);
  for (let i = 0; i < 8; i++) {
    const c = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, h, m, 0, 0);
    if (c.getTime() <= from) continue;
    const day = c.getDay();
    if (s.type === 'weekdays' && (day === 0 || day === 6)) continue;
    if (s.type === 'weekly' && day !== s.day) continue;
    return c.getTime();
  }
  throw new Error('Could not compute the next run');
}

// ---------- CRUD ----------

export type AutomationInput = {
  name: string; prompt: string; agent: AgentId; model?: string | null; effort?: string | null; cwd: string;
  access: AccessLevel; computerUse: boolean; schedule: Schedule; enabled: boolean;
};

export function createAutomation(a: AutomationInput): Automation {
  const id = randomUUID(), now = Date.now();
  q.insert.run(id, a.name, a.prompt, a.agent, a.model ?? null, a.effort ?? null, a.cwd, a.access, a.computerUse ? 1 : 0,
    JSON.stringify(a.schedule), a.enabled ? 1 : 0, now, now, a.enabled ? nextRun(a.schedule) : null);
  logEvent('automation', `Automation created: ${a.name}`);
  automationEvents.emit('changed');
  return getAutomation(id)!;
}

export function updateAutomation(id: string, a: AutomationInput): Automation | null {
  const old = getAutomation(id);
  if (!old) return null;
  const scheduleChanged = JSON.stringify(old.schedule) !== JSON.stringify(a.schedule);
  const next = !a.enabled ? null : scheduleChanged || !old.enabled || !old.next_run_at ? nextRun(a.schedule) : old.next_run_at;
  q.update.run(a.name, a.prompt, a.agent, a.model ?? null, a.effort ?? null, a.cwd, a.access, a.computerUse ? 1 : 0,
    JSON.stringify(a.schedule), a.enabled ? 1 : 0, Date.now(), next, id);
  automationEvents.emit('changed');
  return getAutomation(id);
}

export function deleteAutomation(id: string): boolean {
  const a = getAutomation(id);
  if (!a) return false;
  q.del.run(id);
  logEvent('automation', `Automation deleted: ${a.name}`);
  automationEvents.emit('changed');
  return true;
}

// ---------- running ----------

/** Starts one run now. Returns the new chat's id. */
export function runAutomation(id: string, reason: 'schedule' | 'manual'): string {
  const a = getAutomation(id);
  if (!a) throw Object.assign(new Error('That automation no longer exists.'), { status: 404 });
  if (runningCount() >= MAX_CONCURRENT_RUNS) {
    throw Object.assign(new Error(`${MAX_CONCURRENT_RUNS} agents are already running, which is the limit. Wait for one to finish, or stop one.`), { status: 429 });
  }
  const conv = createConversation({
    agent: a.agent, model: a.model ?? undefined, effort: a.effort ?? undefined, cwd: a.cwd, access: a.access,
    prompt: a.prompt, computerUse: !!a.computer_use, title: `⏱ ${a.name}`, automationId: a.id,
  });
  try {
    startTurn(conv.id, a.prompt);
  } catch (err) {
    deleteConversation(conv.id);
    throw err;
  }
  const now = Date.now();
  q.ran.run(now, a.enabled ? nextRun(a.schedule, now) : null, 'started', conv.id, a.id);
  logEvent('automation', `Automation ${reason === 'manual' ? 'run by hand' : 'started'}: ${a.name}`);
  automationEvents.emit('changed');
  return conv.id;
}

/**
 * Called after each run finishes, to record how it went. Only the automation's latest run may set
 * its status: when runs overlap, an older run that finishes last must not overwrite the newer one's.
 */
export function recordAutomationResult(automationId: string, conversationId: string, status: string): boolean {
  const res = db.prepare('UPDATE automations SET last_status = ? WHERE id = ? AND last_conversation_id = ?').run(status, automationId, conversationId);
  if (!Number(res.changes)) return false;
  automationEvents.emit('changed');
  return true;
}

let timer: NodeJS.Timeout | null = null;
export function startScheduler(): void {
  if (timer) return;
  bus.on('turn-finished', (e: { conversationId: string; automationId: string | null; status: string }) => {
    if (e.automationId) recordAutomationResult(e.automationId, e.conversationId, e.status);
  });
  const tick = () => {
    for (const r of q.due.all(Date.now()) as any[]) {
      const a = row(r);
      if (runningCount() >= MAX_CONCURRENT_RUNS) return; // try again on the next tick
      try {
        runAutomation(a.id, 'schedule');
      } catch (err) {
        logEvent('automation', `Automation could not start: ${a.name} (${(err as Error).message})`);
        q.ran.run(Date.now(), nextRun(a.schedule), 'failed to start', a.last_conversation_id, a.id);
      }
    }
  };
  timer = setInterval(tick, 30_000);
  timer.unref();
  setTimeout(tick, 5_000).unref();
}

export function describeSchedule(s: Schedule): string {
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  switch (s.type) {
    case 'daily': return `Every day at ${s.time}`;
    case 'weekdays': return `Weekdays at ${s.time}`;
    case 'weekly': return `${days[s.day]}s at ${s.time}`;
    case 'interval': return s.hours === 1 ? 'Every hour' : `Every ${s.hours} hours`;
  }
}
