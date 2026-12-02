// Project allowlist, sign-in lockout, and disk / audit-log housekeeping.
import './helpers.ts';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const home = process.env.OMNIBOTS_HOME!;
const root = join(home, 'projects-root'); // inside the test home, so it is cleaned up with it
mkdirSync(root);
mkdirSync(join(root, 'app'));
mkdirSync(join(root, 'app', 'nested'));
mkdirSync(join(root, '.secret'));
const outside = join(home, 'outside');
mkdirSync(outside);
symlinkSync(outside, join(root, 'sneaky'));
mkdirSync(join(home, 'config'), { recursive: true });
writeFileSync(join(home, 'config', 'projects.json'), JSON.stringify({ roots: [root] }));

const { resolveProject, listProjects } = await import('../server/projects.ts');
const auth = await import('../server/auth.ts');
const { db, logEvent, pruneEvents } = await import('../server/db.ts');
const uploads = await import('../server/uploads.ts');
const runs = await import('../server/runs.ts');
after(() => db.close());

test('project allowlist: only folders directly inside a root, plus the workspace', async () => {
  const { realpathSync } = await import('node:fs');
  assert.equal(await resolveProject(join(root, 'app')), realpathSync(join(root, 'app')));
  assert.equal(await resolveProject(join(root, 'app', 'nested')), null, 'not nested folders');
  assert.equal(await resolveProject(join(root, '.secret')), null, 'not hidden folders');
  assert.equal(await resolveProject(join(root, 'sneaky')), null, 'not symlinks leading outside');
  assert.equal(await resolveProject(join(root, 'app', '..', '..')), null, 'not ../ escapes');
  assert.equal(await resolveProject(root), null, 'not the root itself');
  assert.equal(await resolveProject('/etc'), null);
  const names = (await listProjects()).map((p) => p.name);
  assert.ok(names.includes('app') && names.includes('Scratch workspace'));
});

test('sign-in: five failures lock the passcode, a success resets it', () => {
  for (let i = 0; i < 4; i++) auth.recordLoginResult(false);
  assert.equal(auth.loginLockRemainingMs(), 0);
  auth.recordLoginResult(false);
  assert.ok(auth.loginLockRemainingMs() > 50_000);
  auth.recordLoginResult(true);
  assert.equal(auth.loginLockRemainingMs(), 0);
});

test('sign-in: passcode verification', async () => {
  await auth.setPasscode('correct horse battery');
  assert.equal(await auth.verifyPasscode('correct horse battery'), true);
  assert.equal(await auth.verifyPasscode('wrong'), false);
});

test('uploads: deleting a chat deletes its files; unsent uploads expire', () => {
  const sent = uploads.saveUpload('notes.txt', 'text/plain', Buffer.from('hi').toString('base64'));
  const unsent = uploads.saveUpload('draft.txt', 'text/plain', Buffer.from('later').toString('base64'));
  const c = runs.createConversation({ agent: 'codex', cwd: home, access: 'ask', prompt: 'x' });
  db.prepare('INSERT INTO items (conversation_id, id, seq, ts, kind, data) VALUES (?, ?, 1, ?, ?, ?)')
    .run(c.id, 'u1', Date.now(), 'user', JSON.stringify({ text: 'x', attachments: [uploads.toPublic(sent)] }));

  assert.equal(uploads.pruneUploads(0, [sent.id]), 0, 'still referenced by the chat');
  assert.ok(runs.deleteConversation(c.id));
  assert.equal(existsSync(sent.path), false);
  assert.equal(uploads.getUpload(sent.id), null);
  assert.ok(existsSync(unsent.path), 'an upload not yet sent survives a chat being deleted');

  assert.equal(uploads.pruneUploads(60_000), 0, 'fresh unsent uploads are kept');
  assert.equal(uploads.pruneUploads(-1), 1);
  assert.equal(existsSync(unsent.path), false);
});

test('audit log: bounded by age and by row count', () => {
  for (let i = 0; i < 30; i++) logEvent('test', `event ${i}`);
  db.prepare('INSERT INTO events (ts, kind, message) VALUES (?, ?, ?)').run(Date.now() - 400 * 86_400_000, 'test', 'ancient');
  pruneEvents(365 * 86_400_000, 10);
  const rows = db.prepare('SELECT message FROM events ORDER BY id').all() as { message: string }[];
  assert.equal(rows.length, 10);
  assert.ok(!rows.some((r) => r.message === 'ancient'));
  assert.equal(rows.at(-1)!.message, 'event 29');
});
