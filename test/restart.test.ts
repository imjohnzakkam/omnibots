// Regression: after a restart, a chat that was running went back to idle but its approval card
// stayed "pending" forever (the agent that asked was gone). Each "boot" is a fresh process.
import './helpers.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const boot = () =>
  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e',
    `await import(${JSON.stringify(new URL('../server/runs.ts', import.meta.url).href)});`], { env: process.env, stdio: 'pipe' });

test('a restart stops interrupted runs and cancels their pending approvals', () => {
  boot(); // creates the schema
  const db = new DatabaseSync(join(process.env.OMNIBOTS_HOME!, 'database', 'omnibots.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO conversations (id, title, agent, cwd, access, status, created_at, updated_at)
              VALUES ('c1', 'Was running', 'codex', '/tmp', 'ask', 'running', ?, ?)`).run(now, now);
  const item = db.prepare('INSERT INTO items (conversation_id, id, seq, ts, kind, data) VALUES (?, ?, ?, ?, ?, ?)');
  item.run('c1', 'u1', 1, now, 'user', JSON.stringify({ text: 'go' }));
  item.run('c1', 'a1', 2, now, 'approval', JSON.stringify({ kind: 'command', title: 'Run a command', status: 'pending' }));
  item.run('c1', 'a0', 3, now, 'approval', JSON.stringify({ kind: 'command', title: 'Earlier', status: 'allowed' }));

  boot(); // the "restart"

  const conv = db.prepare("SELECT status FROM conversations WHERE id = 'c1'").get() as { status: string };
  assert.equal(conv.status, 'idle');
  const data = (id: string) => JSON.parse((db.prepare("SELECT data FROM items WHERE conversation_id = 'c1' AND id = ?").get(id) as { data: string }).data);
  assert.equal(data('a1').status, 'cancelled');
  assert.equal(data('a0').status, 'allowed', 'answered approvals are left alone');
  const notices = db.prepare("SELECT data FROM items WHERE conversation_id = 'c1' AND kind = 'notice'").all() as { data: string }[];
  assert.equal(notices.length, 1);
  assert.match(JSON.parse(notices[0].data).text, /restarted while this was running/);
  db.close();
});
