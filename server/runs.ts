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
import { toPublic, VISION_TYPES, pruneUploads, type Upload } from './uploads.ts';
import { ClaudeAdapter } from './agents/claude.ts';
import type {
  AccessLevel, AgentAdapter, AgentEvent, AgentId, ApprovalDecision, ApprovalRequest, CancelOutcome, RunningTurn, TurnResult,
} from './agents/types.ts';

export const MAX_CONCURRENT_RUNS = Number(process.env.OMNIBOTS_MAX_RUNS ?? 2); // 8 GB RAM: keep it modest
const APPROVAL_TIMEOUT_MS = 30 * 60_000;
/** How long a stop request waits for the harness to confirm the run really ended. */
const STOP_WAIT_MS = Number(process.env.OMNIBOTS_STOP_WAIT_MS ?? 15_000);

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
  /** Resolves once the turn has ended and omnibots has recorded it. */
  finished: Promise<TurnResult>;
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
  const title = (input.title ?? input.prompt).replace(/\s+/g, ' ').trim().slice(0, 80) || 'New chat';
  q.insertConv.run(id, title, input.agent, input.model ?? null, input.effort ?? null, input.cwd, input.access, input.computerUse ? 1 : 0, input.automationId ?? null, now, now);
  const conv = getConversation(id)!;
  bus.emit('conversation', conv);
  return conv;
}

export function deleteConversation(id: string): boolean {
  if (active.has(id)) return false;
  const files = getItems(id).flatMap((i) => (i.kind === 'user' ? (i.data.attachments ?? []).map((a: { id: string }) => a.id) : []));
  q.delConv.run(id);
  if (files.length) pruneUploads(0, files); // remove its attachments (unless another chat still uses them)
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
  if (!conv) throw Object.assign(new Error('That chat no longer exists.'), { status: 404 });
  if (active.has(conversationId)) throw Object.assign(new Error('This chat is already running. Wait for it to finish, or stop it first.'), { status: 409 });
  if (active.size >= MAX_CONCURRENT_RUNS) {
    throw Object.assign(new Error(`${MAX_CONCURRENT_RUNS} agents are already running, which is the limit. Wait for one to finish, or stop one.`), { status: 429 });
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

  const run: ActiveRun = {
    conversationId, turn: null as unknown as RunningTurn, partial: new Map(), startedAt: Date.now(),
    finished: null as unknown as Promise<TurnResult>,
  };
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
        agent: agentName(conv!.agent), action: 'needs your OK',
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

  try {
    run.turn = adapter.startTurn(
      {
        prompt, cwd: conv.cwd, model, effort, access: conv.access, resumeId: conv.agent_session_id,
        attachments: attachments.map((u) => ({ path: u.path, name: u.name, mime: u.mime, image: VISION_TYPES.has(u.mime) })),
        computer: conv.computer_use ? { ...computerMcp(conversationId), instructions: COMPUTER_INSTRUCTIONS } : null,
      },
      { event: onEvent, requestApproval },
    );
  } catch (err) {
    // The adapter failed before the turn began: free the run slot instead of leaking it.
    active.delete(conversationId);
    const error = (err as Error).message;
    saveItem(conversationId, `t-${randomUUID()}`, 'turn', { status: 'failed', error, durationMs: Date.now() - run.startedAt });
    setStatus(conversationId, 'error', { error });
    logEvent('agent', `${agentName(conv.agent)} could not start: ${conv.title.slice(0, 60)} (${error})`);
    throw Object.assign(new Error(error), { status: 500 });
  }

  const recordEnd = (result: TurnResult): TurnResult => {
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
    const action = result.status === 'failed' ? 'stopped with an error' : result.status === 'interrupted' ? 'stopped' : 'finished';
    bus.emit('notify', {
      agent: agentName(conv.agent), action,
      title: `${agentName(conv.agent)} ${action}`,
      body: `${done?.title ?? conv.title}${result.error ? ` · ${result.error}` : lastText ? ` · ${lastText.replace(/\s+/g, ' ')}` : ''}`.slice(0, 200),
      url: `/#c=${conversationId}`,
      tag: `done-${conversationId}`,
    });
    bus.emit('turn-finished', { conversationId, automationId: done?.automation_id ?? null, status: result.status });
    return result;
  };

  run.finished = run.turn.done
    .catch((err: Error): TurnResult => ({ status: 'failed', error: err?.message ?? String(err) }))
    .then((result) => {
      try {
        return recordEnd(result);
      } catch (err) {
        // Recording failed (disk full, a bug…). Never leave the chat stuck as "running".
        active.delete(conversationId);
        const error = `omnibots couldn’t save the end of this run: ${(err as Error).message}`;
        try { setStatus(conversationId, 'error', { error }); } catch { /* nothing more we can do */ }
        logEvent('agent', error);
        return { status: 'failed', error } satisfies TurnResult;
      }
    });
}

// ---------- stopping ----------

/**
 * What actually happened after a stop request. Only 'stopped' means the harness ended the run early;
 * 'finished' and 'failed' mean it ended on its own first; 'refused' and 'stopping' mean it is still going.
 */
export type StopOutcome = 'stopped' | 'finished' | 'failed' | 'refused' | 'stopping' | 'not_running';
export type StopResult = { conversationId: string; outcome: StopOutcome; error?: string };

const within = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, () => { clearTimeout(t); resolve(null); });
  });

const outcomeOf = (r: TurnResult | null): StopOutcome =>
  r == null ? 'stopping' : r.status === 'interrupted' ? 'stopped' : r.status === 'completed' ? 'finished' : 'failed';

/** Asks the harness to stop one run, then waits (up to `waitMs`) for it to confirm. */
export async function cancelTurn(conversationId: string, waitMs = 5_000): Promise<StopResult> {
  const run = active.get(conversationId);
  if (!run) return { conversationId, outcome: 'not_running' };
  const conv = getConversation(conversationId)!;
  const answer: CancelOutcome = await run.turn.cancel().catch((err: Error) => ({ accepted: false, error: err.message }));
  if (!answer.accepted) {
    const error = answer.error ?? 'no reason given';
    if (active.get(conversationId) === run) {
      saveItem(conversationId, `n-${randomUUID()}`, 'notice', { text: `${agentName(conv.agent)} didn’t accept the stop request (${error}) and is still running.` });
    }
    logEvent('security', `Stop refused by ${agentName(conv.agent)}: ${conv.title.slice(0, 60)} (${error})`);
    return { conversationId, outcome: active.get(conversationId) === run ? 'refused' : outcomeOf(await within(run.finished, 0)), error };
  }
  return { conversationId, outcome: outcomeOf(await within(run.finished, waitMs)) };
}

export type StopAllSummary = {
  requested: number; stopped: number; finished: number; failed: number; stillRunning: number; results: StopResult[];
};

/**
 * The kill switch. Asks every run to stop; any run whose harness refuses or doesn't end in time is
 * force-stopped through its adapter. Counts reflect what really happened, not what was asked.
 */
export async function cancelAll(waitMs = STOP_WAIT_MS): Promise<StopAllSummary> {
  const runs = [...active.values()];
  if (runs.length) logEvent('security', `Emergency stop requested for ${runs.length} agent run(s)`);
  let results = await Promise.all(runs.map((r) => cancelTurn(r.conversationId, waitMs)));

  const stuck = results.filter((r) => r.outcome === 'refused' || r.outcome === 'stopping');
  if (stuck.length) {
    const agents = new Set(stuck.map((r) => getConversation(r.conversationId)?.agent).filter(Boolean) as AgentId[]);
    for (const id of agents) {
      logEvent('security', `Force-stopping ${agentName(id)}: it did not stop when asked`);
      await adapters[id].forceStopAll?.().catch((err: Error) => logEvent('security', `Force stop of ${agentName(id)} failed: ${err.message}`));
    }
    const byId = new Map(runs.map((r) => [r.conversationId, r]));
    results = await Promise.all(results.map(async (r) => {
      if (r.outcome !== 'refused' && r.outcome !== 'stopping') return r;
      const ended = await within(byId.get(r.conversationId)!.finished, 5_000);
      return { ...r, outcome: outcomeOf(ended) };
    }));
  }

  const count = (o: StopOutcome) => results.filter((r) => r.outcome === o).length;
  const summary: StopAllSummary = {
    requested: runs.length,
    stopped: count('stopped'),
    finished: count('finished') + count('not_running'),
    failed: count('failed'),
    stillRunning: count('refused') + count('stopping'),
    results,
  };
  if (runs.length) {
    const parts = [`${summary.stopped} stopped`];
    if (summary.finished) parts.push(`${summary.finished} finished on their own first`);
    if (summary.failed) parts.push(`${summary.failed} ended with an error`);
    if (summary.stillRunning) parts.push(`${summary.stillRunning} still running`);
    logEvent('security', `Emergency stop: ${parts.join(', ')}`);
  }
  return summary;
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

// ---------- recovery after a restart ----------

/** A crash or restart leaves nothing running, and no approval can still be answered: the agent that asked is gone. */
function recoverAfterRestart(): void {
  const interrupted = db.prepare("SELECT id FROM conversations WHERE status = 'running'").all() as { id: string }[];
  db.prepare("UPDATE conversations SET status = 'idle' WHERE status = 'running'").run();
  const stale = db.prepare(`UPDATE items SET data = json_set(data, '$.status', 'cancelled')
                            WHERE kind = 'approval' AND json_extract(data, '$.status') = 'pending'`).run();
  for (const { id } of interrupted) {
    saveItem(id, `n-${randomUUID()}`, 'notice', { text: 'omnibots restarted while this was running, so the run stopped. Send a message to continue.' });
  }
  if (interrupted.length || Number(stale.changes)) {
    logEvent('agent', `Recovered after restart: ${interrupted.length} run(s) marked stopped, ${Number(stale.changes)} approval(s) cancelled`);
  }
}
recoverAfterRestart();
