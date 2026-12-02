/**
 * Conversations and runs. Persists every conversation as a timeline of items in SQLite,
 * runs agent turns in the background (they keep going when the browser closes),
 * relays approvals to whoever is connected, and broadcasts live updates.
 */
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { db, logEvent } from './db.ts';
import { CodexAdapter } from './agents/codex.ts';
import { computerMcp, COMPUTER_INSTRUCTIONS } from './computer/index.ts';
import { toPublic, VISION_TYPES, type Upload } from './uploads.ts';
import { ClaudeAdapter } from './agents/claude.ts';
import type {
  AccessLevel, AgentAdapter, AgentEvent, AgentId, ApprovalDecision, ApprovalRequest, RunningTurn, TurnResult,
} from './agents/types.ts';

export const MAX_CONCURRENT_RUNS = Number(process.env.OMNIBOTS_MAX_RUNS ?? 2); // 8 GB RAM: keep it modest
const APPROVAL_TIMEOUT_MS = 30 * 60_000;

export const adapters: Record<AgentId, AgentAdapter> = {
  codex: new CodexAdapter(),
  claude: new ClaudeAdapter(),
};

db.exec(`
  CREATE TABLE IF NOT EXISTS conversations (
    id                TEXT PRIMARY KEY,
    title             TEXT NOT NULL,
    agent             TEXT NOT NULL,
    model             TEXT,
    effort            TEXT,
    cwd               TEXT NOT NULL,
    access            TEXT NOT NULL,
    agent_session_id  TEXT,
    status            TEXT NOT NULL DEFAULT 'idle',
    last_error        TEXT,
    created_at        INTEGER NOT NULL,
    updated_at        INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS items (
    conversation_id  TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    id               TEXT NOT NULL,
    seq              INTEGER NOT NULL,
    ts               INTEGER NOT NULL,
    kind             TEXT NOT NULL,
    data             TEXT NOT NULL,
    PRIMARY KEY (conversation_id, id)
  );
  CREATE INDEX IF NOT EXISTS items_by_seq ON items (conversation_id, seq);
`);
// Migrations
const cols = (db.prepare('PRAGMA table_info(conversations)').all() as { name: string }[]).map((c) => c.name);
if (!cols.includes('computer_use')) db.exec('ALTER TABLE conversations ADD COLUMN computer_use INTEGER NOT NULL DEFAULT 0');
if (!cols.includes('automation_id')) db.exec('ALTER TABLE conversations ADD COLUMN automation_id TEXT');
// A crash or restart leaves nothing running.
db.prepare("UPDATE conversations SET status = 'idle' WHERE status = 'running'").run();

export type Conversation = {
  id: string; title: string; agent: AgentId; model: string | null; effort: string | null; cwd: string;
  access: AccessLevel; agent_session_id: string | null; status: 'idle' | 'running' | 'error'; computer_use: number;
  automation_id: string | null;
  last_error: string | null; created_at: number; updated_at: number;
};
export type Item = { id: string; seq: number; ts: number; kind: string; data: Record<string, any> };

const q = {
  insertConv: db.prepare(`INSERT INTO conversations (id, title, agent, model, effort, cwd, access, computer_use, automation_id, status, created_at, updated_at)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', ?, ?)`),
  setComputer: db.prepare('UPDATE conversations SET computer_use = ? WHERE id = ?'),
  setAccess: db.prepare('UPDATE conversations SET access = ? WHERE id = ?'),
  getConv: db.prepare('SELECT * FROM conversations WHERE id = ?'),
  listConv: db.prepare('SELECT * FROM conversations ORDER BY updated_at DESC LIMIT ?'),
  updConv: db.prepare(`UPDATE conversations SET status = ?, last_error = ?, agent_session_id = COALESCE(?, agent_session_id),
                       model = COALESCE(?, model), effort = COALESCE(?, effort), updated_at = ? WHERE id = ?`),
  delConv: db.prepare('DELETE FROM conversations WHERE id = ?'),
  getItem: db.prepare('SELECT * FROM items WHERE conversation_id = ? AND id = ?'),
  nextSeq: db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM items WHERE conversation_id = ?'),
  upsertItem: db.prepare(`INSERT INTO items (conversation_id, id, seq, ts, kind, data) VALUES (?, ?, ?, ?, ?, ?)
                          ON CONFLICT (conversation_id, id) DO UPDATE SET data = excluded.data`),
  listItems: db.prepare('SELECT id, seq, ts, kind, data FROM items WHERE conversation_id = ? ORDER BY seq'),
};

/** Live updates for connected clients. Events: 'conversation', 'item', 'delta'. */
export const bus = new EventEmitter();

type ActiveRun = {
  conversationId: string;
  turn: RunningTurn;
  partial: Map<string, string>; // itemId -> streamed text not yet finalized
  startedAt: number;
};
const active = new Map<string, ActiveRun>();
const approvals = new Map<string, { conversationId: string; itemId: string; resolve: (d: ApprovalDecision) => void }>();

// ---------- reads ----------

export function getConversation(id: string): Conversation | null {
  return (q.getConv.get(id) as Conversation | undefined) ?? null;
}
export function listConversations(limit = 100): Conversation[] {
  return q.listConv.all(limit) as Conversation[];
}
export function getItems(conversationId: string): Item[] {
  return (q.listItems.all(conversationId) as any[]).map((r) => ({ ...r, data: JSON.parse(r.data) }));
}
export function snapshot(conversationId: string) {
  const run = active.get(conversationId);
  return {
    conversation: getConversation(conversationId),
    items: getItems(conversationId),
    partial: run ? Object.fromEntries(run.partial) : {},
  };
}
export function runningCount(): number {
  return active.size;
}
export function activeRuns() {
  return [...active.values()].map((r) => {
    const c = getConversation(r.conversationId)!;
    const waiting = [...approvals.values()].filter((a) => a.conversationId === c.id).length;
    return { conversationId: c.id, title: c.title, agent: c.agent, model: c.model, startedAt: r.startedAt, waiting };
  });
}

// ---------- writes ----------

function saveItem(conversationId: string, id: string, kind: string, patch: Record<string, any>): Item {
  const existing = q.getItem.get(conversationId, id) as any;
  let item: Item;
  if (existing) {
    const data = JSON.parse(existing.data);
    // Merge only meaningful values, so a "finished" event doesn't blank out the title.
    for (const [k, v] of Object.entries(patch)) if (v !== undefined && v !== '') data[k] = v;
    item = { id, seq: existing.seq, ts: existing.ts, kind: existing.kind, data };
  } else {
    const seq = (q.nextSeq.get(conversationId) as { n: number }).n;
    item = { id, seq, ts: Date.now(), kind, data: patch };
  }
  q.upsertItem.run(conversationId, id, item.seq, item.ts, item.kind, JSON.stringify(item.data));
  bus.emit('item', { conversationId, item });
  return item;
}

function setStatus(id: string, status: Conversation['status'], extra: { error?: string | null; sessionId?: string; model?: string; effort?: string } = {}) {
  q.updConv.run(status, extra.error ?? null, extra.sessionId ?? null, extra.model ?? null, extra.effort ?? null, Date.now(), id);
  bus.emit('conversation', getConversation(id));
}

export type NewConversation = {
  agent: AgentId; model?: string; effort?: string; cwd: string; access: AccessLevel; prompt: string; computerUse?: boolean;
  title?: string; automationId?: string;
};

export const agentName = (id: AgentId) => (id === 'codex' ? 'Codex' : 'Claude Code');

export function createConversation(input: NewConversation): Conversation {
  const id = randomUUID();
  const now = Date.now();
  const title = (input.title ?? input.prompt).replace(/\s+/g, ' ').trim().slice(0, 80) || 'New conversation';
  q.insertConv.run(id, title, input.agent, input.model ?? null, input.effort ?? null, input.cwd, input.access, input.computerUse ? 1 : 0, input.automationId ?? null, now, now);
  const conv = getConversation(id)!;
  bus.emit('conversation', conv);
  return conv;
}

export function deleteConversation(id: string): boolean {
  if (active.has(id)) return false;
  q.delConv.run(id);
  bus.emit('conversation', { id, deleted: true });
  return true;
}

/** Starts an agent turn in the background. Throws if the conversation is busy or limits are hit. */
export function startTurn(
  conversationId: string,
  prompt: string,
  overrides: { model?: string; effort?: string; computerUse?: boolean; access?: AccessLevel; attachments?: Upload[] } = {},
): void {
  let conv = getConversation(conversationId);
  if (!conv) throw Object.assign(new Error('Conversation not found'), { status: 404 });
  if (active.has(conversationId)) throw Object.assign(new Error('This conversation is already running'), { status: 409 });
  if (active.size >= MAX_CONCURRENT_RUNS) {
    throw Object.assign(new Error(`${MAX_CONCURRENT_RUNS} agents are already running. Wait for one to finish or stop it.`), { status: 429 });
  }

  if (overrides.computerUse != null && Boolean(conv.computer_use) !== overrides.computerUse) {
    q.setComputer.run(overrides.computerUse ? 1 : 0, conversationId);
    conv = getConversation(conversationId)!;
    logEvent('security', `Computer use ${overrides.computerUse ? 'turned on' : 'turned off'} for: ${conv.title.slice(0, 60)}`);
  }
  if (overrides.access && conv.access !== overrides.access) {
    q.setAccess.run(overrides.access, conversationId);
    conv = getConversation(conversationId)!;
    logEvent('security', `Auto-approve ${overrides.access === 'auto' ? 'turned on' : 'turned off'} for: ${conv.title.slice(0, 60)}`);
  }
  const adapter = adapters[conv.agent];
  const model = overrides.model ?? conv.model ?? undefined;
  const effort = overrides.effort ?? conv.effort ?? undefined;

  const attachments = overrides.attachments ?? [];
  saveItem(conversationId, `u-${randomUUID()}`, 'user', { text: prompt, attachments: attachments.length ? attachments.map(toPublic) : undefined });
  setStatus(conversationId, 'running', { model, effort });
  logEvent('agent', `${adapter.id === 'codex' ? 'Codex' : 'Claude Code'} started: ${conv.title.slice(0, 60)}`);

  const run: ActiveRun = { conversationId, turn: null as unknown as RunningTurn, partial: new Map(), startedAt: Date.now() };
  active.set(conversationId, run);

  const onEvent = (e: AgentEvent) => {
    switch (e.type) {
      case 'session':
        setStatus(conversationId, 'running', { sessionId: e.sessionId });
        break;
      case 'text_delta': {
        run.partial.set(e.itemId, (run.partial.get(e.itemId) ?? '') + e.delta);
        bus.emit('delta', { conversationId, itemId: e.itemId, delta: e.delta });
        break;
      }
      case 'text':
        run.partial.delete(e.itemId);
        if (e.text.trim()) saveItem(conversationId, e.itemId, 'assistant', { text: e.text });
        break;
      case 'tool': {
        // Computer-use screenshots are referenced as [shot:NAME] in the tool output.
        const shot = [...(e.output ?? '').matchAll(/\[shot:([\w.-]+\.jpg)\]/g)].pop()?.[1];
        saveItem(conversationId, e.itemId, 'tool', { tool: e.tool, title: e.title, status: e.status, detail: e.detail, output: e.output?.replace(/\s*\[shot:[\w.-]+\]/g, ''), shot });
        if (shot) bus.emit('shot', { conversationId, name: shot, ts: Date.now() });
        break;
      }
      case 'notice':
        saveItem(conversationId, `n-${randomUUID()}`, 'notice', { text: e.message });
        break;
    }
  };

  const requestApproval = (req: ApprovalRequest, signal: AbortSignal) =>
    new Promise<ApprovalDecision>((resolve) => {
      const id = `a-${randomUUID()}`;
      saveItem(conversationId, id, 'approval', { ...req, status: 'pending' });
      logEvent('approval', `Waiting for approval: ${req.title}`);
      bus.emit('notify', {
        title: `${agentName(conv!.agent)} needs your OK`,
        body: [req.title, req.detail?.split('\n')[0]].filter(Boolean).join(' · ').slice(0, 180),
        url: `/#c=${conversationId}`,
        tag: `approval-${conversationId}`,
      });
      const timer = setTimeout(() => finish({ decision: 'deny' }, 'expired'), APPROVAL_TIMEOUT_MS);
      const finish = (d: ApprovalDecision, status: string) => {
        if (!approvals.has(id)) return;
        clearTimeout(timer);
        approvals.delete(id);
        saveItem(conversationId, id, 'approval', { status, decision: d.decision, optionId: 'optionId' in d ? d.optionId : undefined });
        bus.emit('conversation', getConversation(conversationId));
        resolve(d);
      };
      approvals.set(id, {
        conversationId,
        itemId: id,
        resolve: (d) => finish(d, d.decision === 'deny' ? 'denied' : d.decision === 'answer' ? 'answered' : 'allowed'),
      });
      bus.emit('conversation', getConversation(conversationId));
      signal.addEventListener('abort', () => finish({ decision: 'deny' }, 'cancelled'), { once: true });
      if (signal.aborted) finish({ decision: 'deny' }, 'cancelled');
    });

  run.turn = adapter.startTurn(
    {
      prompt, cwd: conv.cwd, model, effort, access: conv.access, resumeId: conv.agent_session_id,
      attachments: attachments.map((u) => ({ path: u.path, name: u.name, mime: u.mime, image: VISION_TYPES.has(u.mime) })),
      computer: conv.computer_use ? { ...computerMcp(conversationId), instructions: COMPUTER_INSTRUCTIONS } : null,
    },
    { event: onEvent, requestApproval },
  );

  void run.turn.done.then((result: TurnResult) => {
    // Keep any text that streamed but never got a final message.
    for (const [itemId, text] of run.partial) if (text.trim()) saveItem(conversationId, itemId, 'assistant', { text });
    for (const [id, a] of approvals) if (a.conversationId === conversationId) a.resolve({ decision: 'deny' });
    // Claude reports a running total for the whole session; show each turn's own share.
    let costUsd = result.costUsd;
    if (result.costUsd != null && result.costIsCumulative) {
      const prev = getItems(conversationId).filter((i) => i.kind === 'turn' && i.data.costTotalUsd != null).pop();
      costUsd = Math.max(0, result.costUsd - (prev?.data.costTotalUsd ?? 0));
    }
    saveItem(conversationId, `t-${randomUUID()}`, 'turn', {
      status: result.status, error: result.error, costUsd,
      costTotalUsd: result.costIsCumulative ? result.costUsd : undefined,
      durationMs: result.durationMs ?? Date.now() - run.startedAt,
    });
    active.delete(conversationId);
    setStatus(conversationId, result.status === 'failed' ? 'error' : 'idle', { error: result.error ?? null });
    logEvent('agent', `${adapter.id === 'codex' ? 'Codex' : 'Claude Code'} ${result.status}: ${conv.title.slice(0, 60)}`);
    const done = getConversation(conversationId);
    const lastText = getItems(conversationId).filter((i) => i.kind === 'assistant').pop()?.data.text as string | undefined;
    bus.emit('notify', {
      title: result.status === 'failed' ? `${agentName(conv.agent)} hit a problem` : result.status === 'interrupted' ? `${agentName(conv.agent)} stopped` : `${agentName(conv.agent)} finished`,
      body: `${done?.title ?? conv.title}${result.error ? ` · ${result.error}` : lastText ? ` · ${lastText.replace(/\s+/g, ' ')}` : ''}`.slice(0, 200),
      url: `/#c=${conversationId}`,
      tag: `done-${conversationId}`,
    });
    bus.emit('turn-finished', { conversationId, automationId: done?.automation_id ?? null, status: result.status });
  });
}

export async function cancelTurn(conversationId: string): Promise<boolean> {
  const run = active.get(conversationId);
  if (!run) return false;
  await run.turn.cancel();
  return true;
}

export async function cancelAll(): Promise<number> {
  const runs = [...active.values()];
  await Promise.all(runs.map((r) => r.turn.cancel()));
  if (runs.length) logEvent('security', `Emergency stop: ${runs.length} agent run(s) stopped`);
  return runs.length;
}

export function answerApproval(id: string, decision: ApprovalDecision): boolean {
  const a = approvals.get(id);
  if (!a) return false;
  logEvent('approval', `${decision.decision === 'deny' ? 'Denied' : 'Approved'} from omnibots`);
  a.resolve(decision);
  return true;
}

export function pendingApprovalCount(): number {
  return approvals.size;
}
