/**
 * Test helpers. Import this FIRST in every test file: it points omnibots at a throwaway data
 * folder before any server module opens the database.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  AgentAdapter, AgentDescriptor, AgentEvent, ApprovalDecision, ApprovalRequest, CancelOutcome,
  RunningTurn, TurnOptions, TurnResult, TurnSink,
} from '../server/agents/types.ts';

if (!process.env.OMNIBOTS_TEST_HOME) {
  // Each test file gets its own data folder (child processes it starts share it), removed afterwards.
  const dir = mkdtempSync(join(tmpdir(), 'omnibots-test-'));
  process.env.OMNIBOTS_TEST_HOME = dir;
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
}
process.env.OMNIBOTS_HOME = process.env.OMNIBOTS_TEST_HOME;
process.env.OMNIBOTS_KEEP_AWAKE = '0';
process.env.OMNIBOTS_STOP_WAIT_MS ??= '300';

/** One turn of the fake agent, driven step by step from the test. */
export class FakeTurn {
  readonly opts: TurnOptions;
  private readonly sink: TurnSink;
  private resolveDone!: (r: TurnResult) => void;
  readonly done: Promise<TurnResult>;
  readonly abort = new AbortController();
  cancelRequests = 0;
  /** What the harness answers to a stop request. */
  cancelBehaviour: 'accept' | 'refuse' | 'ignore' = 'accept';

  constructor(opts: TurnOptions, sink: TurnSink) {
    this.opts = opts;
    this.sink = sink;
    this.done = new Promise((r) => (this.resolveDone = r));
  }

  emit(e: AgentEvent): void { this.sink.event(e); }
  ask(req: ApprovalRequest): Promise<ApprovalDecision> { return this.sink.requestApproval(req, this.abort.signal); }
  finish(result: TurnResult): void { this.resolveDone(result); }

  async cancel(): Promise<CancelOutcome> {
    this.cancelRequests++;
    this.abort.abort();
    if (this.cancelBehaviour === 'refuse') return { accepted: false, error: 'turn is not interruptible' };
    if (this.cancelBehaviour === 'accept') setTimeout(() => this.finish({ status: 'interrupted' }), 10);
    return { accepted: true }; // 'ignore': says yes, keeps going
  }
}

/** A scripted stand-in for Codex or Claude Code. */
export class FakeAdapter implements AgentAdapter {
  readonly id = 'codex' as const;
  turns: FakeTurn[] = [];
  forceStops = 0;
  throwOnStart: Error | null = null;

  async describe(): Promise<AgentDescriptor> {
    return { id: this.id, name: 'Fake', vendor: 'Test', available: true, models: [], defaultModel: '' };
  }

  startTurn(opts: TurnOptions, sink: TurnSink): RunningTurn {
    if (this.throwOnStart) throw this.throwOnStart;
    const t = new FakeTurn(opts, sink);
    this.turns.push(t);
    return { done: t.done, cancel: () => t.cancel() };
  }

  async forceStopAll(): Promise<void> {
    this.forceStops++;
    for (const t of this.turns) t.finish({ status: 'interrupted', error: 'Force-stopped' });
  }

  get last(): FakeTurn { return this.turns[this.turns.length - 1]; }
}

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** Waits until `fn` returns a truthy value (or fails the test after `ms`). */
export async function until<T>(fn: () => T, ms = 2_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error('Timed out waiting for a condition');
    await tick(5);
  }
}
