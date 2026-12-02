// Regression: with two overlapping runs of one automation, the older run finishing last
// overwrote the newer run's status.
import { FakeAdapter, until } from './helpers.ts';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const runs = await import('../server/runs.ts');
const auto = await import('../server/automations.ts');
const { db } = await import('../server/db.ts');
const fake = new FakeAdapter();
runs.adapters.codex = fake;
auto.startScheduler();
after(() => db.close());

test('only the latest run of an automation sets its status', async () => {
  const a = auto.createAutomation({
    name: 'Nightly', prompt: 'summarise', agent: 'codex', cwd: process.env.OMNIBOTS_HOME!, access: 'ask',
    computerUse: false, schedule: { type: 'daily', time: '08:00' }, enabled: true,
  });
  const first = auto.runAutomation(a.id, 'manual');
  const older = fake.last;
  const second = auto.runAutomation(a.id, 'manual');
  const newer = fake.last;
  assert.equal(auto.getAutomation(a.id)!.last_conversation_id, second);

  newer.finish({ status: 'completed' });
  await until(() => auto.getAutomation(a.id)!.last_status === 'completed');

  older.finish({ status: 'failed', error: 'late failure' });
  await until(() => runs.getConversation(first)!.status === 'error');
  assert.equal(auto.getAutomation(a.id)!.last_status, 'completed');
  assert.equal(auto.getAutomation(a.id)!.last_conversation_id, second);
});

test('schedules compute the next run in local time', () => {
  const from = new Date(2026, 11, 4, 9, 0).getTime(); // Friday 09:00
  assert.equal(new Date(auto.nextRun({ type: 'daily', time: '08:30' }, from)).getDate(), 5);
  const wk = new Date(auto.nextRun({ type: 'weekdays', time: '08:30' }, from));
  assert.equal(wk.getDay(), 1, 'skips the weekend');
  assert.equal(auto.nextRun({ type: 'interval', hours: 3 }, from), from + 3 * 3_600_000);
  assert.throws(() => auto.validSchedule({ type: 'daily', time: '25:00' }));
});
