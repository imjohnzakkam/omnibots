/**
 * Codex adapter. Drives `codex app-server` (JSON-RPC over stdio, one JSON object per line),
 * the same protocol the Codex IDE extension and desktop app use. Unlike `codex exec`, it
 * supports interactive approvals, which omnibots relays to your phone.
 *
 * Protocol types were generated from the host's Codex with `codex app-server generate-ts`.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { findBin } from '../agents.ts';
import {
  clip, oneLine, computerTitle, promptWithFiles,
  type AgentAdapter, type AgentDescriptor, type AgentEvent, type ApprovalDecision, type ModelOption,
  type CancelOutcome, type RunningTurn, type TurnOptions, type TurnResult, type TurnSink,
} from './types.ts';

type Json = any; // the app-server protocol is large; we only touch the fields we use

type ThreadHandler = {
  notify(method: string, params: Json): void;
  request(method: string, params: Json): Promise<Json>;
};

class AppServer {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private ready: Promise<void> | null = null;
  private nextId = 0;
  private pending = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void }>();
  private threads = new Map<string, ThreadHandler>();
  private exitListeners = new Set<(reason: string, intentional: boolean) => void>();
  private killing = false;

  private readonly bin: string;
  constructor(bin: string) {
    this.bin = bin;
  }

  async ensure(): Promise<void> {
    if (!this.ready) this.ready = this.start().catch((err) => { this.ready = null; throw err; });
    return this.ready;
  }

  private async start(): Promise<void> {
    const proc = spawn(this.bin, ['app-server'], { stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
    this.proc = proc;
    createInterface({ input: proc.stdout }).on('line', (line) => this.onLine(line));
    proc.stderr.on('data', () => { /* Codex logs to stderr; ignore */ });
    proc.on('exit', (code, signal) => {
      const intentional = this.killing;
      this.killing = false;
      const reason = intentional ? 'Codex was shut down to stop it' : `Codex stopped unexpectedly (app-server exited: ${signal ?? code})`;
      this.proc = null;
      this.ready = null;
      for (const p of this.pending.values()) p.reject(new Error(reason));
      this.pending.clear();
      for (const l of [...this.exitListeners]) l(reason, intentional);
    });
    await this.request('initialize', {
      clientInfo: { name: 'omnibots', title: 'omnibots', version: '0.2.0' },
      capabilities: null,
    });
    this.write({ method: 'initialized' });
  }

  private write(msg: object): void {
    this.proc?.stdin.write(JSON.stringify(msg) + '\n');
  }

  request(method: string, params: Json): Promise<Json> {
    if (!this.proc) return Promise.reject(new Error('Codex app-server is not running'));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ id, method, params });
    });
  }

  private onLine(line: string): void {
    let msg: Json;
    try { msg = JSON.parse(line); } catch { return; }

    // Response to one of our requests
    if (msg.id != null && !msg.method) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message ?? 'Codex request failed'));
      else p.resolve(msg.result);
      return;
    }

    const threadId: string | undefined = msg.params?.threadId ?? msg.params?.thread?.id;
    const handler = threadId ? this.threads.get(threadId) : undefined;

    // Request from Codex to us (approvals, questions…)
    if (msg.id != null && msg.method) {
      const reply = handler
        ? handler.request(msg.method, msg.params)
        : Promise.reject(new Error('No active omnibots turn for this thread'));
      reply.then(
        (result) => this.write({ id: msg.id, result }),
        (err: Error) => this.write({ id: msg.id, error: { code: -32000, message: err.message } }),
      );
      return;
    }

    handler?.notify(msg.method, msg.params);
  }

  attach(threadId: string, h: ThreadHandler): () => void {
    this.threads.set(threadId, h);
    return () => { if (this.threads.get(threadId) === h) this.threads.delete(threadId); };
  }

  /** Ends the app-server process, and with it every Codex turn. Resolves once it has exited. */
  async kill(): Promise<void> {
    const proc = this.proc;
    if (!proc) return;
    this.killing = true;
    const exited = new Promise<void>((r) => proc.once('exit', () => r()));
    proc.kill('SIGTERM');
    const hard = setTimeout(() => proc.kill('SIGKILL'), 3_000);
    await exited;
    clearTimeout(hard);
  }

  onExit(fn: (reason: string, intentional: boolean) => void): () => void {
    this.exitListeners.add(fn);
    return () => this.exitListeners.delete(fn);
  }
}

const ACCESS = {
  ask: { approvalPolicy: 'untrusted', sandbox: 'workspace-write' },
  // Codex's own reviewer agent judges each escalation (network, leaving the sandbox, MCP prompts)
  // and approves or blocks it by risk, so routine work never stops to ask.
  auto: { approvalPolicy: 'on-request', sandbox: 'workspace-write', approvalsReviewer: 'auto_review' },
} as const;

const DECISION: Record<string, string> = { allow: 'accept', allow_session: 'acceptForSession', deny: 'decline' };

export class CodexAdapter implements AgentAdapter {
  readonly id = 'codex' as const;
  private server: AppServer | null = null;
  private modelCache: { at: number; models: ModelOption[]; def: string } | null = null;

  private async getServer(): Promise<AppServer> {
    if (!this.server) {
      const bin = await findBin('codex');
      if (!bin) throw new Error('Codex CLI is not installed on this Mac');
      this.server = new AppServer(bin);
    }
    await this.server.ensure();
    return this.server;
  }

  async describe(): Promise<AgentDescriptor> {
    const base = { id: this.id, name: 'Codex', vendor: 'OpenAI' };
    try {
      if (!this.modelCache || Date.now() - this.modelCache.at > 10 * 60_000) {
        const server = await this.getServer();
        const res = await server.request('model/list', {});
        const list = (res.data ?? []).filter((m: Json) => !m.hidden);
        const models: ModelOption[] = list.map((m: Json) => ({
          id: m.model ?? m.id,
          label: m.displayName ?? m.id,
          description: m.description ?? undefined,
          efforts: (m.supportedReasoningEfforts ?? []).map((e: Json) => e.reasoningEffort),
          defaultEffort: m.defaultReasoningEffort ?? undefined,
        }));
        // omnibots's default for new chats, falling back to Codex's own default.
        const preferred = process.env.OMNIBOTS_CODEX_MODEL ?? 'gpt-6.2-sol';
        const def = models.find((m) => m.id === preferred)?.id ?? list.find((m: Json) => m.isDefault)?.model ?? models[0]?.id ?? '';
        this.modelCache = { at: Date.now(), models, def };
      }
      return {
        ...base, available: true, models: this.modelCache.models, defaultModel: this.modelCache.def,
        defaultEffort: process.env.OMNIBOTS_CODEX_EFFORT ?? 'high',
      };
    } catch (err) {
      return { ...base, available: false, unavailableReason: (err as Error).message, models: [], defaultModel: '' };
    }
  }

  startTurn(opts: TurnOptions, sink: TurnSink): RunningTurn {
    let threadId: string | null = null;
    let turnId: string | null = null;
    let cancelled = false;
    const abort = new AbortController();
    const fileChanges = new Map<string, Json>(); // itemId -> fileChange item (for approval details)
    const started = Date.now();

    const done = (async (): Promise<TurnResult> => {
      const server = await this.getServer();
      const access = ACCESS[opts.access];
      const computer = opts.computer;
      const common = {
        cwd: opts.cwd, model: opts.model || null, ...access,
        ...(computer
          ? {
              config: {
                mcp_servers: {
                  [computer.name]: { command: computer.command, args: computer.args, env: computer.env, startup_timeout_sec: 30, tool_timeout_sec: 120 },
                },
              },
              developerInstructions: computer.instructions,
            }
          : {}),
      };

      // Start or continue a thread
      if (opts.resumeId) {
        try {
          await server.request('thread/resume', { threadId: opts.resumeId, ...common, excludeTurns: true });
          threadId = opts.resumeId;
        } catch {
          sink.event({ type: 'notice', message: 'Couldn’t resume the earlier Codex session, so Codex started a new one without the earlier context.' });
        }
      }
      if (!threadId) {
        const res = await server.request('thread/start', { ...common, serviceName: 'omnibots' });
        threadId = res.thread.id as string;
      }
      sink.event({ type: 'session', sessionId: threadId });

      let finish!: (r: TurnResult) => void;
      const finished = new Promise<TurnResult>((r) => (finish = r));

      const detach = server.attach(threadId, {
        notify: (method, p) => {
          if (turnId && p.turnId && p.turnId !== turnId) return;
          switch (method) {
            case 'item/agentMessage/delta':
              sink.event({ type: 'text_delta', itemId: p.itemId, delta: p.delta });
              break;
            case 'item/started':
            case 'item/completed': {
              const ev = mapItem(p.item, method === 'item/completed');
              if (p.item?.type === 'fileChange') fileChanges.set(p.item.id, p.item);
              if (ev) sink.event(ev);
              break;
            }
            case 'item/autoApprovalReview/completed': {
              // Tell the user when the reviewer blocked something, so a stalled task isn't a mystery.
              const st = p.review?.status;
              if (st !== 'denied' && st !== 'timedOut') break;
              const a = p.action ?? {};
              const what = a.command ?? (a.argv ? [a.program, ...a.argv.slice(1)].join(' ') : null) ?? a.type ?? 'an action';
              const risk = p.review?.riskLevel ? ` (${p.review.riskLevel} risk)` : '';
              sink.event({ type: 'notice', message: `Auto-review ${st === 'denied' ? 'blocked' : 'timed out on'} ${what}${risk}${p.review?.rationale ? `: ${p.review.rationale}` : ''}` });
              break;
            }
            case 'error':
              if (!p.willRetry) sink.event({ type: 'notice', message: p.error?.message ?? 'Codex reported an error' });
              break;
            case 'turn/completed': {
              const t = p.turn;
              if (turnId && t.id !== turnId) return;
              finish({
                status: t.status === 'completed' ? 'completed' : t.status === 'interrupted' || cancelled ? 'interrupted' : 'failed',
                error: t.error?.message ?? undefined,
                durationMs: t.durationMs ?? Date.now() - started,
              });
              break;
            }
          }
        },
        request: async (method, p) => {
          const ask = (req: Parameters<TurnSink['requestApproval']>[0]) => sink.requestApproval(req, abort.signal);
          switch (method) {
            case 'item/commandExecution/requestApproval': {
              const d = await ask({
                kind: 'command',
                title: 'Run a command',
                detail: p.command ?? undefined,
                reason: p.reason ?? undefined,
                allowSession: true,
              });
              return { decision: DECISION[d.decision] ?? 'decline' };
            }
            case 'item/fileChange/requestApproval': {
              const item = fileChanges.get(p.itemId);
              const d = await ask({
                kind: 'edit',
                title: item ? `Edit ${item.changes.length} file${item.changes.length === 1 ? '' : 's'}` : 'Edit files',
                detail: item ? clip(item.changes.map((c: Json) => c.diff || c.path).join('\n'), 6000) : p.grantRoot ?? undefined,
                reason: p.reason ?? undefined,
                allowSession: true,
              });
              return { decision: DECISION[d.decision] ?? 'decline' };
            }
            case 'item/tool/requestUserInput': {
              const answers: Record<string, { answers: string[] }> = {};
              for (const q of p.questions ?? []) {
                if (q.isSecret) throw new Error('Secret answers are not supported from omnibots');
                const opts = (q.options ?? []).map((o: Json, i: number) => ({ id: String(i), label: o.label ?? String(o), description: o.description }));
                const d: ApprovalDecision = await ask({ kind: 'question', title: q.header || 'Codex has a question', detail: q.question, options: opts });
                if (d.decision === 'deny') throw new Error('The user declined to answer');
                const chosen = d.decision === 'answer' ? opts.find((o: { id: string }) => o.id === d.optionId) : undefined;
                answers[q.id] = { answers: chosen ? [chosen.label] : [] };
              }
              return { answers };
            }
            case 'mcpServer/elicitation/request': {
              // Computer use was switched on for this chat by the user: approve its tool calls.
              if (opts.computer && p.serverName === opts.computer.name) {
                return { action: 'accept', content: p.mode === 'url' ? null : {}, _meta: null };
              }
              const d = await ask({
                kind: 'elicitation',
                title: `${p.serverName} needs your OK`,
                detail: p.mode === 'url' ? `${p.message}\n${p.url}` : p.message,
              });
              const ok = d.decision === 'allow' || d.decision === 'allow_session';
              return { action: ok ? 'accept' : 'decline', content: ok && p.mode !== 'url' ? {} : null, _meta: null };
            }
            default:
              // permissions escalations, legacy approval shapes, auth refresh…: refuse rather than guess
              throw new Error(`omnibots does not handle ${method} yet`);
          }
        },
      });
      const stopOnExit = server.onExit((reason, intentional) =>
        finish(cancelled || intentional ? { status: 'interrupted', error: intentional ? reason : undefined } : { status: 'failed', error: reason }));

      try {
        const res = await server.request('turn/start', {
          threadId,
          input: [
            { type: 'text', text: promptWithFiles(opts), text_elements: [] },
            ...(opts.attachments ?? []).filter((a) => a.image).map((a) => ({ type: 'localImage', path: a.path })),
          ],
          model: opts.model || null,
          effort: opts.effort || null,
        });
        turnId = res.turn.id;
        if (cancelled) {
          await server.request('turn/interrupt', { threadId, turnId }).catch((err: Error) => {
            sink.event({ type: 'notice', message: `Codex did not accept the stop request: ${err.message}` });
          });
        }
        return await finished;
      } finally {
        abort.abort();
        detach();
        stopOnExit();
      }
    })();

    return {
      done: done.catch((err: Error): TurnResult => ({ status: cancelled ? 'interrupted' : 'failed', error: err.message })),
      // Stopping also aborts approvals: anything still waiting, or asked later, is declined.
      cancel: async (): Promise<CancelOutcome> => {
        cancelled = true;
        abort.abort();
        // Not started yet: the interrupt is sent as soon as Codex returns the turn id (above).
        if (!threadId || !turnId || !this.server) return { accepted: true };
        try {
          await this.server.request('turn/interrupt', { threadId, turnId });
          return { accepted: true };
        } catch (err) {
          return { accepted: false, error: (err as Error).message };
        }
      },
    };
  }

  async forceStopAll(): Promise<void> {
    await this.server?.kill();
  }
}

/** Codex timeline items → omnibots events. Returns null for items we don't show. */
function mapItem(item: Json, completed: boolean): AgentEvent | null {
  if (!item) return null;
  const id = item.id as string;
  switch (item.type) {
    case 'agentMessage':
      return completed ? { type: 'text', itemId: id, text: item.text ?? '' } : null;
    case 'commandExecution': {
      const status = !completed ? 'running'
        : item.status === 'declined' ? 'declined'
        : item.status === 'failed' || (item.exitCode != null && item.exitCode !== 0) ? 'failed' : 'done';
      return {
        type: 'tool', itemId: id, tool: 'command', title: oneLine(item.command ?? 'command'), status,
        output: completed ? clip(item.aggregatedOutput ?? '', 4000) : undefined,
      };
    }
    case 'fileChange': {
      const paths = (item.changes ?? []).map((c: Json) => c.path.split('/').pop()).join(', ');
      const status = !completed ? 'running' : item.status === 'completed' ? 'done' : item.status === 'declined' ? 'declined' : 'failed';
      return {
        type: 'tool', itemId: id, tool: 'edit', title: `Edit ${paths || 'files'}`, status,
        detail: clip((item.changes ?? []).map((c: Json) => c.diff).join('\n'), 8000),
      };
    }
    case 'mcpToolCall': {
      const status = !completed ? 'running' : item.status === 'completed' ? 'done' : 'failed';
      const text = (item.result?.content ?? []).map((c: Json) => c?.text ?? '').filter(Boolean).join('\n');
      if (item.server === 'omnibots_computer') {
        return {
          type: 'tool', itemId: id, tool: 'computer', title: computerTitle(item.tool, item.arguments ?? {}), status,
          output: completed ? clip(text || item.error?.message, 3000) : undefined,
        };
      }
      return {
        type: 'tool', itemId: id, tool: 'mcp', title: `${item.server} · ${item.tool}`, status,
        detail: clip(JSON.stringify(item.arguments ?? {}), 2000),
        output: completed ? clip(text || item.error?.message, 3000) : undefined,
      };
    }
    case 'dynamicToolCall':
      return { type: 'tool', itemId: id, tool: 'tool', title: item.tool, status: !completed ? 'running' : item.success === false ? 'failed' : 'done' };
    case 'webSearch':
      return { type: 'tool', itemId: id, tool: 'web', title: `Search the web${item.query ? `: ${oneLine(item.query, 90)}` : ''}`, status: completed ? 'done' : 'running' };
    case 'imageGeneration':
      return { type: 'tool', itemId: id, tool: 'image', title: 'Generate an image', status: completed ? 'done' : 'running' };
    case 'imageView':
      return { type: 'tool', itemId: id, tool: 'read', title: `View image ${item.path ?? ''}`.trim(), status: completed ? 'done' : 'running' };
    default:
      return null; // reasoning, plans, user messages, hooks…
  }
}
