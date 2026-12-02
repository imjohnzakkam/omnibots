/**
 * omnibots computer-use MCP server (stdio). Agents (Codex, Claude Code) launch it when a chat
 * has computer use turned on. Tools: screenshot, click, move, drag, scroll, type, key,
 * open_app, wait. Coordinates are in screenshot pixels; this server maps them to the screen.
 *
 * Every screenshot is saved under ~/.omnibots/artifacts/shots so omnibots can show you what the
 * agent saw. Action tools return a fresh screenshot so the agent can check its work.
 */
import { createInterface } from 'node:readline';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';

const run = promisify(execFile);
const HOME = process.env.OMNIBOTS_HOME ?? join(homedir(), '.omnibots');
const INPUT = process.env.OMNIBOTS_INPUT ?? join(HOME, 'runtime/bin/omnibots-input');
const SHOTS = join(HOME, 'artifacts/shots');
const TAG = (process.env.OMNIBOTS_CONVERSATION ?? 'adhoc').replace(/[^a-z0-9-]/gi, '').slice(0, 36) || 'adhoc';
const MAX_W = 1280;
mkdirSync(SHOTS, { recursive: true, mode: 0o700 });

type Status = { locked: boolean; accessibility: boolean; screenRecording: boolean; width: number; height: number };
let status: Status | null = null;
let statusAt = 0;
async function getStatus(fresh = false): Promise<Status> {
  if (fresh || !status || Date.now() - statusAt > 10_000) {
    const { stdout } = await run(INPUT, ['status']);
    status = JSON.parse(stdout);
    statusAt = Date.now();
  }
  return status!;
}

/** Screenshot-pixel → screen-point factor. */
async function scale(): Promise<number> {
  const s = await getStatus();
  return s.width > MAX_W ? s.width / MAX_W : 1;
}

const input = (...args: string[]) => run(INPUT, args, { timeout: 15_000 });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function prune() {
  try {
    const files = readdirSync(SHOTS).filter((f) => f.endsWith('.jpg'));
    if (files.length <= 400) return;
    files.map((f) => ({ f, t: statSync(join(SHOTS, f)).mtimeMs })).sort((a, b) => a.t - b.t)
      .slice(0, files.length - 400).forEach(({ f }) => rmSync(join(SHOTS, f), { force: true }));
  } catch { /* best effort */ }
}

/** Fails fast on the lock screen: nothing useful can happen there without the user's password. */
async function notLocked() {
  const s = await getStatus(true);
  if (s.locked) {
    throw new Error('The Mac\'s screen is locked, so omnibots cannot see or control it. Do not try to unlock it or type a password. Stop here and tell the user the screen is locked; they can unlock it (for example with Screen Sharing from another Mac) and then ask again.');
  }
}

async function screenshot(note?: string) {
  await notLocked();
  const s = await getStatus();
  if (!s.screenRecording) {
    throw new Error('omnibots does not have Screen Recording permission on this Mac yet. Tell the user to grant it in System Settings → Privacy & Security → Screen Recording, then restart omnibots.');
  }
  const raw = join(tmpdir(), `omnibots-${randomBytes(6).toString('hex')}.png`);
  const name = `${TAG}-${Date.now()}.jpg`;
  const out = join(SHOTS, name);
  const f = await scale();
  const w = Math.round(s.width / f), h = Math.round(s.height / f);
  try {
    await run('/usr/sbin/screencapture', ['-x', '-m', '-t', 'png', raw], { timeout: 15_000 });
    await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '72', '-z', String(h), String(w), raw, '--out', out], { timeout: 15_000 });
  } finally {
    rmSync(raw, { force: true });
  }
  prune();
  const data = readFileSync(out).toString('base64');
  return [
    { type: 'text', text: `${note ? note + '\n' : ''}Screenshot ${w}×${h} [shot:${name}]. Use these pixel coordinates for actions.` },
    { type: 'image', data, mimeType: 'image/jpeg' },
  ];
}

async function needAccessibility() {
  const s = await getStatus();
  if (!s.accessibility) {
    throw new Error('omnibots does not have Accessibility permission on this Mac yet, so it cannot click or type. Tell the user to grant it in System Settings → Privacy & Security → Accessibility, then restart omnibots.');
  }
}

const pt = async (x: unknown, y: unknown) => {
  const f = await scale();
  const nx = Number(x), ny = Number(y);
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) throw new Error('x and y must be numbers');
  return [String(Math.round(nx * f)), String(Math.round(ny * f))];
};

/** Run an input action, wait for the UI to settle, return a fresh screenshot. */
async function act(label: string, fn: () => Promise<unknown>, settleMs = 500) {
  await notLocked();
  await needAccessibility();
  await fn();
  await sleep(settleMs);
  return screenshot(label);
}

const num = { type: 'number' } as const;
const TOOLS = [
  { name: 'screenshot', description: 'Take a screenshot of the main display. Do this first, and whenever you need to see the current state.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'click', description: 'Click at a point (screenshot pixel coordinates). Returns a new screenshot.', inputSchema: { type: 'object', properties: { x: num, y: num, button: { type: 'string', enum: ['left', 'right', 'middle'] }, clicks: { type: 'integer', minimum: 1, maximum: 3, description: '2 for double-click' } }, required: ['x', 'y'], additionalProperties: false } },
  { name: 'move', description: 'Move the pointer to a point, e.g. to reveal a hover menu. Returns a new screenshot.', inputSchema: { type: 'object', properties: { x: num, y: num }, required: ['x', 'y'], additionalProperties: false } },
  { name: 'drag', description: 'Drag with the left button from one point to another. Returns a new screenshot.', inputSchema: { type: 'object', properties: { from_x: num, from_y: num, to_x: num, to_y: num }, required: ['from_x', 'from_y', 'to_x', 'to_y'], additionalProperties: false } },
  { name: 'scroll', description: 'Scroll at a point. dy > 0 scrolls down, dx > 0 scrolls right (pixels). Returns a new screenshot.', inputSchema: { type: 'object', properties: { x: num, y: num, dx: num, dy: num }, required: ['x', 'y'], additionalProperties: false } },
  { name: 'type', description: 'Type text into the focused field. Never type passwords, payment details or other secrets. Returns a new screenshot.', inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 5000 } }, required: ['text'], additionalProperties: false } },
  { name: 'key', description: 'Press a key or shortcut, e.g. "return", "escape", "cmd+c", "cmd+shift+t", "down". Returns a new screenshot.', inputSchema: { type: 'object', properties: { combo: { type: 'string' } }, required: ['combo'], additionalProperties: false } },
  { name: 'open_app', description: 'Open (or bring to the front) a macOS app by name, e.g. "Safari", "Notes". Returns a new screenshot.', inputSchema: { type: 'object', properties: { name: { type: 'string', maxLength: 100 } }, required: ['name'], additionalProperties: false } },
  { name: 'wait', description: 'Wait for the UI to change (max 10 seconds), then take a screenshot.', inputSchema: { type: 'object', properties: { seconds: { type: 'number', minimum: 0, maximum: 10 } }, required: ['seconds'], additionalProperties: false } },
];

async function callTool(name: string, a: Record<string, any>) {
  switch (name) {
    case 'screenshot':
      return screenshot();
    case 'click': {
      const [x, y] = await pt(a.x, a.y);
      const clicks = String(Math.min(3, Math.max(1, Number(a.clicks ?? 1))));
      return act(`Clicked ${a.button ?? 'left'}${clicks !== '1' ? ` ×${clicks}` : ''} at (${a.x}, ${a.y}).`, () => input('click', x, y, a.button ?? 'left', clicks));
    }
    case 'move': {
      const [x, y] = await pt(a.x, a.y);
      return act(`Moved pointer to (${a.x}, ${a.y}).`, () => input('move', x, y), 300);
    }
    case 'drag': {
      const [x1, y1] = await pt(a.from_x, a.from_y);
      const [x2, y2] = await pt(a.to_x, a.to_y);
      return act('Dragged.', () => input('drag', x1, y1, x2, y2));
    }
    case 'scroll': {
      const [x, y] = await pt(a.x, a.y);
      const f = await scale();
      return act('Scrolled.', () => input('scroll', x, y, String(Math.round(Number(a.dx ?? 0) * f)), String(Math.round(Number(a.dy ?? 0) * f))), 400);
    }
    case 'type':
      return act(`Typed ${String(a.text).length} characters.`, () => input('type', String(a.text)));
    case 'key':
      return act(`Pressed ${a.combo}.`, () => input('key', String(a.combo)));
    case 'open_app': {
      const app = String(a.name ?? '').trim();
      if (!app || /[\/\\]/.test(app)) throw new Error('Give an app name, not a path');
      await notLocked();
      await run('/usr/bin/open', ['-a', app], { timeout: 15_000 });
      await sleep(1200);
      return screenshot(`Opened ${app}.`);
    }
    case 'wait':
      await sleep(Math.min(10, Math.max(0, Number(a.seconds ?? 1))) * 1000);
      return screenshot();
    default:
      throw new Error(`Unknown tool ${name}`);
  }
}

// ---------- MCP over stdio (newline-delimited JSON-RPC) ----------

const send = (msg: object) => process.stdout.write(JSON.stringify(msg) + '\n');

createInterface({ input: process.stdin }).on('line', async (line) => {
  let msg: any;
  try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;
  if (id == null) return; // notifications (initialized, cancelled…)
  try {
    switch (method) {
      case 'initialize':
        return send({ jsonrpc: '2.0', id, result: {
          protocolVersion: params?.protocolVersion ?? '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'omnibots-computer', version: '0.1.0' },
          instructions: 'Controls the screen, mouse and keyboard of the user\'s Mac. Take a screenshot first, act in small steps, and check each result. Never enter passwords, payment details or other secrets; stop and ask the user instead.',
        } });
      case 'ping':
        return send({ jsonrpc: '2.0', id, result: {} });
      case 'tools/list':
        return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      case 'tools/call': {
        try {
          const content = await callTool(params?.name, params?.arguments ?? {});
          return send({ jsonrpc: '2.0', id, result: { content } });
        } catch (err) {
          return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: (err as Error).message }], isError: true } });
        }
      }
      default:
        return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (err) {
    send({ jsonrpc: '2.0', id, error: { code: -32603, message: (err as Error).message } });
  }
});
