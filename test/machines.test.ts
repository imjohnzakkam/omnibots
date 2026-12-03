// Machine identity: name, glyph and colour per machine. Boots the real server (as http.test.ts does)
// for the API, and checks that the web app's glyph and colour ids match the server's.
import './helpers.ts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  glyphForHardware, parseMachineUpdate, listMachines, MACHINE_GLYPHS, MACHINE_COLORS, LOCAL_MACHINE_ID,
} from '../server/machines.ts';

const PASSCODE = 'machines-test-passcode';
let server: ChildProcess;
let base = '';
let output = '';
let cookie = '';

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

const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, {
    method,
    headers: { Origin: base, Cookie: cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

type Machine = { id: string; name: string; glyph: string; color: string | null; host: boolean; defaults: { name: string; glyph: string } };
const hostMachine = async () => {
  const res = await call('GET', '/api/machines');
  assert.equal(res.status, 200);
  const { machines } = (await res.json()) as { machines: Machine[] };
  const local = machines.find((m) => m.id === LOCAL_MACHINE_ID);
  assert.ok(local, 'the host machine is always listed');
  return local;
};

// ---------- Pure helpers ----------

test('the default glyph follows the hardware', () => {
  assert.equal(glyphForHardware({ type: 'Notebook', version: 'MacBook Pro (14-inch, M5, 2025)', model: 'Mac17,2' }), 'laptop');
  assert.equal(glyphForHardware({ model: 'MacBookAir10,1' }), 'laptop');
  assert.equal(glyphForHardware({ type: 'Desktop', version: 'Mac mini (2024)', model: 'Mac16,10' }), 'mini');
  assert.equal(glyphForHardware({ version: 'Mac Studio (2023)', model: 'Mac14,13' }), 'mini');
  assert.equal(glyphForHardware({ version: 'Mac Pro (2023)', model: 'Mac14,8' }), 'server');
  assert.equal(glyphForHardware({ version: 'iMac (24-inch, 2024)', model: 'Mac16,2' }), 'desktop');
  assert.equal(glyphForHardware({}), 'desktop');
});

test('updates are validated', () => {
  assert.deepEqual(parseMachineUpdate({ name: '  Studio  ' }), { name: 'Studio' });
  assert.deepEqual(parseMachineUpdate({ glyph: 'rocket', color: 'teal' }), { glyph: 'rocket', color: 'teal' });
  assert.deepEqual(parseMachineUpdate({ name: null, glyph: null, color: null }), { name: null, glyph: null, color: null });
  assert.deepEqual(parseMachineUpdate({ name: 'x'.repeat(40) }), { name: 'x'.repeat(40) });
  for (const bad of [
    null, [], 'laptop', {}, { other: 1 },
    { name: '' }, { name: '   ' }, { name: 'x'.repeat(41) }, { name: 42 }, { name: 'a\nb' },
    { glyph: 'toaster' }, { glyph: 3 }, { color: 'red' }, { color: '#ff0000' }, { color: '' },
  ]) {
    assert.equal(typeof parseMachineUpdate(bad), 'string', `refused: ${JSON.stringify(bad)}`);
  }
});

test('the web app uses the same glyph and colour ids as the server', () => {
  const code = readFileSync(fileURLToPath(new URL('../web/assets/machines.js', import.meta.url)), 'utf8');
  const window: Record<string, any> = {};
  vm.runInNewContext(code, { window });
  const M = window.Machines;
  assert.deepEqual(Object.keys(M.glyphs).sort(), [...MACHINE_GLYPHS].sort());
  assert.deepEqual(Object.keys(M.colors).sort(), [...MACHINE_COLORS].sort());
  assert.equal(M.HOST_ID, LOCAL_MACHINE_ID);

  // User text is escaped everywhere it is rendered.
  const evil = { id: 'local', name: '<img src=x onerror=alert(1)>"', glyph: 'laptop', color: 'teal' };
  for (const html of [M.chip(evil), M.agentChip('claude', evil), M.agentChip({ id: '<x>', name: '<b>' }, evil)]) {
    assert.ok(!html.includes('<img'), html);
    assert.ok(!html.includes('<b>'), html);
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;&quot;'), html);
  }
  // Unknown ids from the server fall back safely instead of injecting markup.
  assert.ok(!M.chip({ id: 'x', name: 'n', glyph: '"><script>', color: '"><script>' }).includes('<script>'));
});

// ---------- API ----------

test('the machines API needs a session', async () => {
  assert.equal((await call('GET', '/api/machines')).status, 401);
  assert.equal((await call('PUT', '/api/machines/local', { name: 'Hacked' })).status, 401);

  const ok = await call('POST', '/api/login', { passcode: PASSCODE });
  assert.equal(ok.status, 200);
  cookie = ok.headers.get('set-cookie')!.split(';')[0];
});

test('the host machine is listed with defaults', async () => {
  const status = (await (await call('GET', '/api/status')).json()) as { host: string };
  const local = await hostMachine();
  assert.equal(local.host, true);
  assert.equal(local.name, status.host, 'named like the rest of the app names the Mac');
  assert.equal(local.defaults.name, status.host);
  assert.ok((MACHINE_GLYPHS as readonly string[]).includes(local.glyph));
  assert.equal(local.glyph, local.defaults.glyph);
  assert.equal(local.color, null);
});

test('name, glyph and colour can be changed, and are stored', async () => {
  const res = await call('PUT', '/api/machines/local', { name: '  The Pro  ', glyph: 'rocket', color: 'violet' });
  assert.equal(res.status, 200);
  const m = (await res.json()) as Machine;
  assert.equal(m.name, 'The Pro');
  assert.equal(m.glyph, 'rocket');
  assert.equal(m.color, 'violet');

  // A partial update keeps the other fields.
  const res2 = await call('PUT', '/api/machines/local', { color: 'gold' });
  assert.equal(res2.status, 200);
  assert.deepEqual(
    (({ name, glyph, color }) => ({ name, glyph, color }))((await res2.json()) as Machine),
    { name: 'The Pro', glyph: 'rocket', color: 'gold' },
  );
  assert.equal((await hostMachine()).name, 'The Pro');

  // It is in the database, not just in the server's memory.
  const stored = (await listMachines('ignored')).find((x) => x.id === LOCAL_MACHINE_ID)!;
  assert.deepEqual([stored.name, stored.glyph, stored.color], ['The Pro', 'rocket', 'gold']);
});

test('null resets a field to its default', async () => {
  const res = await call('PUT', '/api/machines/local', { name: null, glyph: null, color: null });
  assert.equal(res.status, 200);
  const m = (await res.json()) as Machine;
  assert.equal(m.name, m.defaults.name);
  assert.equal(m.glyph, m.defaults.glyph);
  assert.equal(m.color, null);
});

test('bad input is refused with 400 and changes nothing', async () => {
  await call('PUT', '/api/machines/local', { name: 'Keep me', color: 'teal' });
  for (const body of [{ name: '' }, { name: 'x'.repeat(41) }, { glyph: 'toaster' }, { color: 'red' }, { name: 'ok', color: 'nope' }, {}]) {
    const res = await call('PUT', '/api/machines/local', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(typeof ((await res.json()) as { error: string }).error, 'string');
  }
  const m = await hostMachine();
  assert.deepEqual([m.name, m.color], ['Keep me', 'teal']);
});

test('unknown machines are 404, and cross-site writes are refused', async () => {
  assert.equal((await call('PUT', '/api/machines/nope', { name: 'x' })).status, 404);
  assert.equal((await call('PUT', '/api/machines/local', { name: 'Evil' }, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await hostMachine()).name, 'Keep me');
});
