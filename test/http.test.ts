// Smoke test: boots the real server on a spare port with a throwaway data folder, signs in,
// and exercises the API that the phone uses. No agents are run.
import './helpers.ts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const PASSCODE = 'smoke-test-passcode';
let server: ChildProcess;
let base = '';
let output = '';

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

before(async () => {
  const { setPasscode } = await import('../server/auth.ts');
  await setPasscode(PASSCODE);
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../server/index.ts', import.meta.url))], {
    env: { ...process.env, OMNIBOTS_PORT: String(port), OMNIBOTS_LOG_LEVEL: 'warn' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout!.on('data', (d) => (output += d));
  server.stderr!.on('data', (d) => (output += d));
  const end = Date.now() + 15_000;
  for (;;) {
    try {
      if ((await fetch(`${base}/healthz`)).ok) break;
    } catch { /* not up yet */ }
    if (Date.now() > end) throw new Error(`server did not start:\n${output}`);
    await new Promise((r) => setTimeout(r, 100));
  }
});

after(() => {
  server?.kill('SIGTERM');
});

let cookie = '';
const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, {
    method,
    headers: { Origin: base, Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });

test('signed-out requests are refused', async () => {
  assert.equal((await call('GET', '/api/conversations')).status, 401);
  const page = await fetch(`${base}/`, { redirect: 'manual' });
  assert.equal(page.status, 302);
});

test('sign-in needs a same-origin request and the right passcode', async () => {
  assert.equal((await call('POST', '/api/login', { passcode: PASSCODE }, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('POST', '/api/login', { passcode: 'nope' })).status, 401);
  const ok = await call('POST', '/api/login', { passcode: PASSCODE });
  assert.equal(ok.status, 200);
  cookie = ok.headers.get('set-cookie')!.split(';')[0];
  assert.match(cookie, /^omnibots_session=/);
});

test('the signed-in API works', async () => {
  const convs = await call('GET', '/api/conversations');
  assert.equal(convs.status, 200);
  const projects = (await (await call('GET', '/api/projects')).json()) as { projects: { name: string }[] };
  assert.ok(projects.projects.some((p) => p.name === 'Scratch workspace'));
  const bad = await call('POST', '/api/conversations', { agent: 'codex', prompt: 'hi', cwd: '/etc' });
  assert.equal(bad.status, 400, 'folders outside the allowlist are refused');
});

test('stop all reports a truthful summary', async () => {
  const res = await call('POST', '/api/agents/stop-all');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { requested: 0, stopped: 0, finished: 0, failed: 0, stillRunning: 0 });
});

test('mutations from another origin are refused', async () => {
  assert.equal((await call('POST', '/api/agents/stop-all', undefined, { Origin: 'https://evil.example' })).status, 403);
});
