import Fastify, { LogController, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import type { WebSocket } from 'ws';
import { spawn } from 'node:child_process';
import { createReadStream, readdirSync, readFileSync } from 'node:fs';
import { basename, relative } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { BIND, PORT, KEEP_AWAKE, WEB_DIR, SESSION_COOKIE, SESSION_TTL_MS } from './config.ts';
import { db, events, logEvent, recentEvents, pruneEvents, type EventRow } from './db.ts';
import {
  hasPasscode, verifyPasscode, loginLockRemainingMs, recordLoginResult,
  createSession, sessionFromToken, deleteSession, listSessions, describeDevice, type Session,
} from './auth.ts';
import { Monitor, hostInfo, type Metrics } from './metrics.ts';
import { detectAgents } from './agents.ts';
import { listProjects, resolveProject } from './projects.ts';
import { searchLocal, searchFiles, downloadablePath } from './search.ts';
import {
  adapters, bus, createConversation, deleteConversation, getConversation, listConversations, snapshot,
  startTurn, cancelTurn, cancelAll, answerApproval, activeRuns, MAX_CONCURRENT_RUNS,
} from './runs.ts';
import type { AccessLevel, AgentId, ApprovalDecision } from './agents/types.ts';
import { computerStatus, requestComputerAccess, SHOTS_DIR } from './computer/index.ts';
import { VAPID_PUBLIC_KEY, addSubscription, removeSubscription, sessionHasPush, notify, notifySession, setWatchingCheck, type Notice } from './push.ts';
import { saveUpload, getUpload, pruneUploads, toPublic, VISION_TYPES, type Upload } from './uploads.ts';
import {
  listAutomations, getAutomation, createAutomation, updateAutomation, deleteAutomation, runAutomation,
  validSchedule, describeSchedule, startScheduler, automationEvents, type AutomationInput,
} from './automations.ts';
import { registerMachineRoutes, machineEvents, getMachine, LOCAL_MACHINE_ID } from './machines.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in device session, or null. */
    auth: Session | null;
  }
}

const app = Fastify({
  logger: { level: process.env.OMNIBOTS_LOG_LEVEL ?? 'info' },
  logController: new LogController({ disableRequestLogging: true }),
  trustProxy: '127.0.0.1', // tailscale serve runs on this machine
  bodyLimit: 1024 * 1024, // uploads have their own, larger limit
});

await app.register(fastifyCookie);
await app.register(fastifyWebsocket, { options: { maxPayload: 64 * 1024 } });
await app.register(fastifyStatic, { root: join(WEB_DIR, 'assets'), prefix: '/assets/', cacheControl: false });

const monitor = new Monitor();
// An 'error' event with no listener would crash the whole server; a failed sample is not worth that.
monitor.on('error', (err: Error) => app.log.warn({ err }, 'metrics sample failed'));

/** Fingerprint of the web app's files. Pages compare it after reconnecting to spot a new version. */
const WEB_VERSION = (() => {
  const h = createHash('sha256');
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else { h.update(p.slice(WEB_DIR.length)); h.update(readFileSync(p)); }
    }
  };
  walk(WEB_DIR);
  return h.digest('hex').slice(0, 12);
})();
const host = await hostInfo();

// ---------- Helpers ----------

// Fastify applies X-Forwarded-* only when the request comes from the trusted proxy (trustProxy above),
// so a client can't spoof its host or address by sending these headers itself.
const publicHost = (req: FastifyRequest) => req.host ?? '';
const clientIp = (req: FastifyRequest) => req.ip;
const isLocalHost = (h: string) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(h);

/** Blocks cross-site requests. Cookies are SameSite=Strict too; this is the second lock. */
function sameOrigin(req: FastifyRequest, requireOrigin = false): boolean {
  const origin = req.headers.origin;
  if (!origin) return !requireOrigin;
  try {
    return new URL(origin).host === publicHost(req);
  } catch {
    return false;
  }
}

function setSessionCookie(req: FastifyRequest, reply: FastifyReply, token: string): void {
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure: !isLocalHost(publicHost(req)), // plain http only on localhost, during development
    maxAge: SESSION_TTL_MS / 1000,
  });
}

const publicSession = (s: Session, current?: string) => ({
  id: s.id.slice(0, 16),
  device: s.device,
  createdAt: s.created_at,
  lastSeen: s.last_seen,
  current: s.id === current,
});

app.decorateRequest('auth', null);
app.addHook('onRequest', async (req) => {
  req.auth = sessionFromToken(req.cookies[SESSION_COOKIE]);
});

app.addHook('onSend', async (req, reply, payload) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Referrer-Policy', 'no-referrer');
  reply.header('X-Frame-Options', 'DENY');
  reply.header(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
      "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  // Pages and API: never cached. Assets: cached but revalidated, so updates show up immediately.
  if (!reply.hasHeader('Cache-Control')) reply.header('Cache-Control', req.url.startsWith('/assets/') ? 'no-cache' : 'no-store');
  return payload;
});

async function requireSession(req: FastifyRequest, reply: FastifyReply) {
  if (!req.auth) return reply.code(401).send({ error: 'unauthorized' });
}

// ---------- Pages ----------

// The page carries the version it was built from, so it can tell when the host has a newer one.
const INDEX_HTML = readFileSync(join(WEB_DIR, 'index.html'), 'utf8').replace('__OMNIBOTS_VERSION__', WEB_VERSION);
app.get('/', async (req, reply) => (req.auth ? reply.type('text/html; charset=utf-8').send(INDEX_HTML) : reply.redirect('/login')));
app.get('/login', async (req, reply) => (req.auth ? reply.redirect('/') : reply.sendFile('login.html', WEB_DIR)));
app.get('/healthz', async () => ({ ok: true }));
app.get('/api/version', async () => ({ version: WEB_VERSION }));
// The service worker must be served from the site root to receive pushes for the whole app.
app.get('/sw.js', async (_req, reply) => {
  reply.header('Service-Worker-Allowed', '/');
  return reply.type('text/javascript').sendFile('sw.js', WEB_DIR);
});

// ---------- Auth API ----------

app.get('/api/status', async (req) => ({
  setup: hasPasscode(),
  authed: !!req.auth,
  lockedForMs: loginLockRemainingMs(),
  host: host.name,
}));

app.post<{ Body: { passcode?: unknown } }>('/api/login', async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  if (!hasPasscode()) return reply.code(409).send({ error: 'no_passcode' });

  const locked = loginLockRemainingMs();
  if (locked > 0) return reply.code(429).send({ error: 'locked', retryAfterMs: locked });

  const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
  const ok = passcode.length > 0 && passcode.length <= 256 && (await verifyPasscode(passcode));
  recordLoginResult(ok);

  const device = describeDevice(req.headers['user-agent']);
  if (!ok) {
    logEvent('security', `Failed sign-in attempt (${device})`);
    const lockedNow = loginLockRemainingMs();
    return reply.code(lockedNow ? 429 : 401).send({ error: lockedNow ? 'locked' : 'wrong_passcode', retryAfterMs: lockedNow });
  }

  const { token, session } = createSession(device, clientIp(req));
  setSessionCookie(req, reply, token);
  logEvent('auth', `Signed in: ${device}`);
  broadcastSessions();
  return { ok: true, sessionId: publicSession(session).id };
});

app.post('/api/logout', async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  if (req.auth) {
    deleteSession(req.auth.id);
    closeSockets(req.auth.id);
    logEvent('auth', `Signed out: ${req.auth.device}`);
    broadcastSessions();
  }
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
  return { ok: true };
});

app.get('/api/sessions', { preHandler: requireSession }, async (req) =>
  listSessions().map((s) => publicSession(s, req.auth!.id)),
);

app.delete<{ Params: { id: string } }>('/api/sessions/:id', { preHandler: requireSession }, async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  const target = listSessions().find((s) => s.id.startsWith(req.params.id) && req.params.id.length === 16);
  if (!target) return reply.code(404).send({ error: 'not_found' });
  deleteSession(target.id);
  closeSockets(target.id);
  logEvent('security', `Device signed out remotely: ${target.device}`);
  broadcastSessions();
  return { ok: true };
});

// ---------- Machines API (identity: name, glyph, colour) ----------

registerMachineRoutes(app, { requireSession, sameOrigin, hostName: () => host.name });

// ---------- Agents & conversations API ----------

const AGENT_IDS = new Set<AgentId>(['codex', 'claude']);
const ACCESS_LEVELS = new Set<AccessLevel>(['ask', 'auto']);
const str = (v: unknown, max = 200) => (typeof v === 'string' && v.length <= max ? v : undefined);
const fail = (reply: FastifyReply, err: unknown) => {
  const e = err as Error & { status?: number };
  return reply.code(e.status ?? 500).send({ error: e.message });
};

app.get('/api/agents', { preHandler: requireSession }, async () => ({
  agents: await Promise.all(Object.values(adapters).map((a) => a.describe())),
  maxConcurrent: MAX_CONCURRENT_RUNS,
}));

app.get('/api/projects', { preHandler: requireSession }, async () => ({ projects: await listProjects() }));

app.get('/api/conversations', { preHandler: requireSession }, async () => ({
  conversations: listConversations(),
  running: activeRuns(),
}));

app.get<{ Params: { id: string } }>('/api/conversations/:id', { preHandler: requireSession }, async (req, reply) => {
  const snap = snapshot(req.params.id);
  return snap.conversation ? snap : reply.code(404).send({ error: 'not_found' });
});

app.post<{ Body: Record<string, unknown> }>('/api/conversations', { preHandler: requireSession }, async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  const b = req.body ?? {};
  const agent = str(b.agent) as AgentId;
  const access = (str(b.access) ?? 'ask') as AccessLevel;
  const prompt = str(b.prompt, 100_000)?.trim();
  const attachments = resolveAttachments(b.attachments);
  if (attachments === null) return reply.code(400).send({ error: 'An attachment is no longer available. Remove it and attach it again.' });
  if (!AGENT_IDS.has(agent) || !ACCESS_LEVELS.has(access) || !prompt) return reply.code(400).send({ error: 'invalid_request' });
  const cwd = await resolveProject(str(b.cwd, 1000) ?? '');
  if (!cwd) return reply.code(400).send({ error: 'That folder isn’t one of your projects.' });

  const computerUse = b.computerUse === true;
  const conv = createConversation({ agent, model: str(b.model), effort: str(b.effort, 20), cwd, access, prompt, computerUse });
  if (computerUse) logEvent('security', `Computer use turned on for: ${conv.title.slice(0, 60)}`);
  try {
    startTurn(conv.id, prompt, { attachments });
  } catch (err) {
    deleteConversation(conv.id);
    return fail(reply, err);
  }
  return { id: conv.id };
});

app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
  '/api/conversations/:id/messages',
  { preHandler: requireSession },
  async (req, reply) => {
    if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
    const prompt = str(req.body?.prompt, 100_000)?.trim();
    const attachments = resolveAttachments(req.body?.attachments);
    if (attachments === null) return reply.code(400).send({ error: 'An attachment is no longer available. Remove it and attach it again.' });
    if (!prompt) return reply.code(400).send({ error: 'invalid_request' });
    try {
      const cu = req.body?.computerUse;
      const access = req.body?.access as AccessLevel | undefined;
      startTurn(req.params.id, prompt, {
        model: str(req.body?.model), effort: str(req.body?.effort, 20),
        computerUse: typeof cu === 'boolean' ? cu : undefined,
        access: access && ACCESS_LEVELS.has(access) ? access : undefined,
        attachments,
      });
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  },
);

app.post<{ Params: { id: string } }>('/api/conversations/:id/cancel', { preHandler: requireSession }, async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  const r = await cancelTurn(req.params.id);
  return { ok: r.outcome !== 'not_running' && r.outcome !== 'refused', outcome: r.outcome, error: r.error };
});

app.delete<{ Params: { id: string } }>('/api/conversations/:id', { preHandler: requireSession }, async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  if (!getConversation(req.params.id)) return reply.code(404).send({ error: 'not_found' });
  return deleteConversation(req.params.id) ? { ok: true } : reply.code(409).send({ error: 'This chat is running. Stop it before deleting it.' });
});

app.post<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/approvals/:id', { preHandler: requireSession }, async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  const d = str(req.body?.decision, 20);
  const optionId = str(req.body?.optionId, 50);
  const decision: ApprovalDecision | null =
    d === 'allow' || d === 'allow_session' || d === 'deny' ? { decision: d }
    : d === 'answer' && optionId != null ? { decision: 'answer', optionId }
    : null;
  if (!decision) return reply.code(400).send({ error: 'invalid_request' });
  return answerApproval(req.params.id, decision) ? { ok: true } : reply.code(404).send({ error: 'This was already answered, or it expired.' });
});

// ---------- Computer use ----------

let lastShot: { conversationId: string; name: string; ts: number } | null = null;
bus.on('shot', (s) => (lastShot = s));

app.get('/api/computer/status', { preHandler: requireSession }, async () => ({ ...(await computerStatus()), lastShot }));

app.post('/api/computer/request', { preHandler: requireSession }, async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  await requestComputerAccess();
  logEvent('security', 'Asked macOS for Screen Recording and Accessibility permission');
  return computerStatus();
});

app.get<{ Params: { name: string } }>('/api/shots/:name', { preHandler: requireSession }, async (req, reply) => {
  if (!/^[a-z0-9-]+\.jpg$/i.test(req.params.name)) return reply.code(400).send({ error: 'bad_name' });
  reply.header('Cache-Control', 'private, max-age=86400, immutable');
  return reply.sendFile(req.params.name, SHOTS_DIR);
});

// ---------- Attachments ----------

function resolveAttachments(v: unknown): Upload[] | null {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > 10) return null;
  const out: Upload[] = [];
  for (const id of v) {
    const u = typeof id === 'string' ? getUpload(id) : null;
    if (!u) return null;
    out.push(u);
  }
  return out;
}

app.post<{ Body: { name?: unknown; type?: unknown; data?: unknown } }>(
  '/api/uploads',
  { preHandler: requireSession, bodyLimit: 30 * 1024 * 1024 },
  async (req, reply) => {
    if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
    const name = str(req.body?.name, 300) ?? 'file';
    const type = str(req.body?.type, 120) ?? 'application/octet-stream';
    const data = typeof req.body?.data === 'string' ? req.body.data : '';
    try {
      return toPublic(saveUpload(name, type, data));
    } catch (err) {
      return fail(reply, err);
    }
  },
);

app.get<{ Params: { id: string } }>('/api/uploads/:id', { preHandler: requireSession }, async (req, reply) => {
  const u = getUpload(req.params.id);
  if (!u) return reply.code(404).send({ error: 'not_found' });
  const image = VISION_TYPES.has(u.mime);
  reply.header('Cache-Control', 'private, max-age=86400, immutable');
  // Only plain images display inline; everything else downloads, so nothing uploaded can run as a page.
  reply.header('Content-Disposition', `${image ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(u.name)}`);
  reply.type(image ? u.mime : 'application/octet-stream');
  return reply.send(createReadStream(u.path));
});

// ---------- Search (⌘K) ----------

app.get<{ Querystring: { q?: string } }>('/api/search', { preHandler: requireSession }, async (req) => searchLocal(String(req.query.q ?? '')));

app.get<{ Querystring: { q?: string } }>('/api/search/files', { preHandler: requireSession }, async (req) => ({ files: await searchFiles(String(req.query.q ?? '')) }));

app.get<{ Querystring: { path?: string } }>('/api/files/download', { preHandler: requireSession }, async (req, reply) => {
  const f = await downloadablePath(String(req.query.path ?? ''));
  if (!f) return reply.code(404).send({ error: 'That file isn’t available to download.' });
  logEvent('security', `File downloaded: ~/${relative(homedir(), f.path)} (${req.auth!.device})`);
  reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(basename(f.path))}`);
  reply.header('Content-Length', String(f.size));
  reply.type('application/octet-stream');
  return reply.send(createReadStream(f.path));
});

// ---------- Push notifications ----------

app.get('/api/push', { preHandler: requireSession }, async (req) => ({ publicKey: VAPID_PUBLIC_KEY, enabled: sessionHasPush(req.auth!.id) }));

app.post<{ Body: { subscription?: any } }>('/api/push/subscribe', { preHandler: requireSession }, async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  if (!addSubscription(req.auth!.id, req.auth!.device, req.body?.subscription ?? {})) return reply.code(400).send({ error: 'invalid_subscription' });
  logEvent('security', `Notifications turned on: ${req.auth!.device}`);
  return { ok: true };
});

app.post<{ Body: { endpoint?: unknown } }>('/api/push/unsubscribe', { preHandler: requireSession }, async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  if (typeof req.body?.endpoint === 'string') removeSubscription(req.auth!.id, req.body.endpoint);
  return { ok: true };
});

app.post('/api/push/test', { preHandler: requireSession }, async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  const sent = await notifySession(req.auth!.id, { title: 'Omni', body: `Notifications work on ${req.auth!.device}. You’ll hear from me when an agent needs your OK or finishes.`, url: '/', tag: 'test' });
  return { sent };
});

// ---------- Automations ----------

const publicAutomation = (a: NonNullable<ReturnType<typeof getAutomation>>) => ({ ...a, scheduleText: describeSchedule(a.schedule) });

async function automationInput(b: Record<string, unknown>): Promise<AutomationInput | string> {
  const name = str(b.name, 80)?.trim();
  const prompt = str(b.prompt, 20_000)?.trim();
  const agent = str(b.agent) as AgentId;
  const access = (str(b.access) ?? 'ask') as AccessLevel;
  if (!name) return 'Give the automation a name.';
  if (!prompt) return 'Say what the agent should do.';
  if (!AGENT_IDS.has(agent) || !ACCESS_LEVELS.has(access)) return 'Choose an available agent.';
  const cwd = await resolveProject(str(b.cwd, 1000) ?? '');
  if (!cwd) return 'That folder isn’t one of your projects.';
  let schedule;
  try { schedule = validSchedule(b.schedule); } catch (err) { return (err as Error).message; }
  return { name, prompt, agent, model: str(b.model) ?? null, effort: str(b.effort, 20) ?? null, cwd, access, computerUse: b.computerUse === true, schedule, enabled: b.enabled !== false };
}

app.get('/api/automations', { preHandler: requireSession }, async () => ({ automations: listAutomations().map(publicAutomation) }));

app.post<{ Body: Record<string, unknown> }>('/api/automations', { preHandler: requireSession }, async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  const input = await automationInput(req.body ?? {});
  if (typeof input === 'string') return reply.code(400).send({ error: input });
  return publicAutomation(createAutomation(input));
});

app.put<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/automations/:id', { preHandler: requireSession }, async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  const input = await automationInput(req.body ?? {});
  if (typeof input === 'string') return reply.code(400).send({ error: input });
  const a = updateAutomation(req.params.id, input);
  return a ? publicAutomation(a) : reply.code(404).send({ error: 'not_found' });
});

app.delete<{ Params: { id: string } }>('/api/automations/:id', { preHandler: requireSession }, async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  return deleteAutomation(req.params.id) ? { ok: true } : reply.code(404).send({ error: 'not_found' });
});

app.post<{ Params: { id: string } }>('/api/automations/:id/run', { preHandler: requireSession }, async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  try {
    return { conversationId: runAutomation(req.params.id, 'manual') };
  } catch (err) {
    return fail(reply, err);
  }
});

app.post('/api/agents/stop-all', { preHandler: requireSession }, async (req, reply) => {
  if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
  const { results, ...summary } = await cancelAll();
  return summary;
});

// ---------- Live channel ----------

const socketsBySession = new Map<string, Set<WebSocket>>();
const visibleSockets = new WeakSet<WebSocket>();
setWatchingCheck((sid) => [...(socketsBySession.get(sid) ?? [])].some((ws) => visibleSockets.has(ws)));
// Run notifications name the agent and the machine: "Claude Code on The Pro needs your OK".
bus.on('notify', (n: Notice & { agent?: string; action?: string }) => void (async () => {
  const { agent, action, ...notice } = n;
  if (agent && action) {
    const machine = await getMachine(LOCAL_MACHINE_ID, host.name).catch(() => null);
    notice.title = `${agent} on ${machine?.name ?? host.name} ${action}`;
  }
  await notify(notice);
})());
automationEvents.on('changed', () => {
  const data = listAutomations().map(publicAutomation);
  for (const set of socketsBySession.values()) for (const ws of set) send(ws, { type: 'automations', data });
});

function send(ws: WebSocket, msg: object): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function closeSockets(sessionId: string): void {
  for (const ws of socketsBySession.get(sessionId) ?? []) ws.close(4401, 'signed out');
  socketsBySession.delete(sessionId);
}

function broadcastSessions(): void {
  const all = listSessions();
  for (const [sid, set] of socketsBySession) {
    const sessions = all.map((s) => publicSession(s, sid));
    for (const ws of set) send(ws, { type: 'sessions', sessions });
  }
}

app.get(
  '/ws',
  {
    websocket: true,
    preValidation: async (req, reply) => {
      if (!sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
      if (!req.auth) return reply.code(401).send({ error: 'unauthorized' });
    },
  },
  async (ws, req) => {
    const session = req.auth!;
    const set = socketsBySession.get(session.id) ?? new Set();
    set.add(ws);
    socketsBySession.set(session.id, set);

    const onMetrics = (m: Metrics) => send(ws, { type: 'metrics', data: m });
    const onEvent = (e: EventRow) => send(ws, { type: 'event', data: e });
    const onConv = (c: unknown) => send(ws, { type: 'conversation', data: c, running: activeRuns() });
    const onItem = (x: unknown) => send(ws, { type: 'item', data: x });
    const onDelta = (x: unknown) => send(ws, { type: 'delta', data: x });
    const onShot = (x: unknown) => send(ws, { type: 'shot', data: x });
    const onMachines = (list: unknown) => send(ws, { type: 'machines', data: list });
    monitor.on('metrics', onMetrics);
    machineEvents.on('machines', onMachines);
    events.on('event', onEvent);
    bus.on('conversation', onConv);
    bus.on('item', onItem);
    bus.on('delta', onDelta);
    bus.on('shot', onShot);
    const unwatch = monitor.watch();

    // Keep the connection alive through proxies and detect dead phones.
    let alive = true;
    ws.on('pong', () => (alive = true));
    const heartbeat = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, 25_000);

    ws.on('message', (raw) => {
      let msg: { type?: string; t?: number };
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (msg.type === 'ping') send(ws, { type: 'pong', t: msg.t });
      if (msg.type === 'visibility') {
        if ((msg as { visible?: boolean }).visible) visibleSockets.add(ws);
        else visibleSockets.delete(ws);
      }
    });

    ws.on('close', () => {
      clearInterval(heartbeat);
      monitor.off('metrics', onMetrics);
      events.off('event', onEvent);
      bus.off('conversation', onConv);
      bus.off('item', onItem);
      bus.off('delta', onDelta);
      bus.off('shot', onShot);
      machineEvents.off('machines', onMachines);
      unwatch();
      set.delete(ws);
      if (set.size === 0) socketsBySession.delete(session.id);
    });

    send(ws, {
      type: 'hello',
      data: {
        host,
        agents: await detectAgents(),
        events: recentEvents(),
        sessions: listSessions().map((s) => publicSession(s, session.id)),
        metrics: monitor.latest,
        serverStartedAt: startedAt,
        version: WEB_VERSION,
        conversations: listConversations(),
        running: activeRuns(),
        computer: { ...(await computerStatus()), lastShot },
        automations: listAutomations().map(publicAutomation),
      },
    });
  },
);

// Re-check computer-use status (permissions, lock screen) while anyone is watching.
let lastComputerJson = '';
setInterval(async () => {
  if (socketsBySession.size === 0) return;
  const st = await computerStatus();
  const json = JSON.stringify(st);
  if (json === lastComputerJson) return;
  lastComputerJson = json;
  for (const set of socketsBySession.values()) for (const ws of set) send(ws, { type: 'computer', data: st });
}, 15_000).unref();

// ---------- Start ----------

const startedAt = Date.now();

if (KEEP_AWAKE && process.platform === 'darwin') {
  // -i: no idle sleep, -s: no system sleep on AC power, -w: stop when this process exits.
  // -d also keeps the display awake, which stops the screen saver (and its lock) from kicking in,
  // so computer use always finds an unlocked screen. Locking by hand still works.
  spawn('/usr/bin/caffeinate', ['-d', '-i', '-s', '-w', String(process.pid)], { stdio: 'ignore' }).unref();
}

const shutdown = async (signal: string) => {
  app.log.info(`${signal} received, shutting down`);
  await cancelAll(5_000).catch(() => {});
  logEvent('system', 'omnibots stopped');
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

// Housekeeping: keep the disk and the audit log bounded. Uploads never sent with a message go after a day.
const housekeeping = () => {
  try {
    const files = pruneUploads(24 * 3_600_000);
    const events = pruneEvents(365 * 24 * 3_600_000, 100_000);
    if (files || events) app.log.info({ files, events }, 'housekeeping');
  } catch (err) {
    app.log.warn({ err }, 'housekeeping failed');
  }
};
housekeeping();
setInterval(housekeeping, 6 * 3_600_000).unref();

await app.listen({ host: BIND, port: PORT });
logEvent('system', `omnibots started on ${host.name}`);
startScheduler();
if (!hasPasscode()) app.log.warn('No passcode set yet. Run `~/omnibots/bin/omnibots passcode` on this Mac before signing in.');
