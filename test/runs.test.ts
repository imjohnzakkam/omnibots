import { FakeAdapter, until, tick } from './helpers.ts';
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

const runs = await import('../server/runs.ts');
const { db } = await import('../server/db.ts');
const fake = new FakeAdapter();
runs.adapters.codex = fake;

const newChat = (prompt = 'do the thing') =>
  runs.createConversation({ agent: 'codex', cwd: process.env.OMNIBOTS_HOME!, access: 'ask', prompt });
const kinds = (id: string) => runs.getItems(id).map((i) => i.kind);
const status = (id: string) => runs.getConversation(id)!.status;

beforeEach(async () => {
  // Leave nothing running between tests.
  for (const t of fake.turns) t.finish({ status: 'completed' });
  await until(() => runs.runningCount() === 0);
  fake.turns = [];
  fake.forceStops = 0;
  fake.throwOnStart = null;
});
after(() => db.close());

test('a run streams, asks for approval, and finishes', async () => {
  const c = newChat();
  runs.startTurn(c.id, 'do the thing');
  assert.equal(status(c.id), 'running');

  fake.last.emit({ type: 'text', itemId: 'm1', text: 'Working on it' });
  const decision = fake.last.ask({ kind: 'command', title: 'Run a command', detail: 'ls' });
  const approval = await until(() => runs.getItems(c.id).find((i) => i.kind === 'approval'));
  assert.equal(approval.data.status, 'pending');
  assert.equal(runs.pendingApprovalCount(), 1);

  assert.ok(runs.answerApproval(approval.id, { decision: 'allow' }));
  assert.deepEqual(await decision, { decision: 'allow' });

  fake.last.finish({ status: 'completed' });
  await until(() => status(c.id) === 'idle');
  assert.deepEqual(kinds(c.id), ['user', 'assistant', 'approval', 'turn']);
  assert.equal(runs.getItems(c.id).at(-1)!.data.status, 'completed');
});

test('stop: reports "stopped" only once the harness confirms', async () => {
  const c = newChat();
  runs.startTurn(c.id, 'go');
  const r = await runs.cancelTurn(c.id, 1_000);
  assert.equal(r.outcome, 'stopped');
  assert.equal(status(c.id), 'idle');
  assert.equal(runs.getItems(c.id).at(-1)!.data.status, 'interrupted');
});

test('stop: a refused interrupt is reported as refused, and the run keeps going', async () => {
  const c = newChat();
  runs.startTurn(c.id, 'go');
  fake.last.cancelBehaviour = 'refuse';

  const r = await runs.cancelTurn(c.id, 200);
  assert.equal(r.outcome, 'refused');
  assert.match(r.error ?? '', /not interruptible/);
  assert.equal(status(c.id), 'running');
  assert.ok(runs.getItems(c.id).some((i) => i.kind === 'notice' && /did not accept the stop request/.test(i.data.text)));

  // The harness carries on and completes: the record must say "completed", not "stopped".
  fake.last.finish({ status: 'completed' });
  await until(() => status(c.id) === 'idle');
  assert.equal(runs.getItems(c.id).at(-1)!.data.status, 'completed');
});

test('stop all: force-stops a run whose harness refused, and counts it truthfully', async () => {
  const c = newChat();
  runs.startTurn(c.id, 'go');
  fake.last.cancelBehaviour = 'refuse';

  const s = await runs.cancelAll(200);
  assert.equal(fake.forceStops, 1);
  assert.deepEqual({ requested: s.requested, stopped: s.stopped, stillRunning: s.stillRunning }, { requested: 1, stopped: 1, stillRunning: 0 });
  assert.equal(status(c.id), 'idle');
});

test('stop all: a run that says yes but keeps going is force-stopped too', async () => {
  const c = newChat();
  runs.startTurn(c.id, 'go');
  fake.last.cancelBehaviour = 'ignore';

  const s = await runs.cancelAll(200);
  assert.equal(fake.forceStops, 1);
  assert.equal(s.stopped, 1);
  assert.equal(s.stillRunning, 0);
});

test('stop all: a run that completes on its own is not counted as stopped', async () => {
  const c = newChat();
  runs.startTurn(c.id, 'go');
  fake.last.cancelBehaviour = 'ignore';
  const turn = fake.last;
  setTimeout(() => turn.finish({ status: 'completed' }), 20);

  const s = await runs.cancelAll(500);
  assert.equal(s.stopped, 0);
  assert.equal(s.finished, 1);
  assert.equal(fake.forceStops, 0);
});

test('the concurrency limit refuses a third run', async () => {
  const a = newChat(), b = newChat(), c = newChat();
  runs.startTurn(a.id, 'one');
  runs.startTurn(b.id, 'two');
  assert.throws(() => runs.startTurn(c.id, 'three'), (e: any) => e.status === 429);
});

test('an adapter that throws on start does not leak the run slot', async () => {
  fake.throwOnStart = new Error('CLI missing');
  const c = newChat();
  assert.throws(() => runs.startTurn(c.id, 'go'), /CLI missing/);
  assert.equal(runs.runningCount(), 0);
  assert.equal(status(c.id), 'error');
  fake.throwOnStart = null;
  runs.startTurn(c.id, 'again'); // the chat is usable again
  assert.equal(status(c.id), 'running');
});

test('approvals still waiting when a run ends are closed', async () => {
  const c = newChat();
  runs.startTurn(c.id, 'go');
  const decision = fake.last.ask({ kind: 'edit', title: 'Edit files' });
  await until(() => runs.pendingApprovalCount() === 1);
  fake.last.finish({ status: 'failed', error: 'boom' });
  assert.deepEqual(await decision, { decision: 'deny' });
  await tick(5);
  assert.equal(runs.pendingApprovalCount(), 0);
  assert.equal(status(c.id), 'error');
});
