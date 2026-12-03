/**
 * Machine identity: the name, glyph and colour a user gives each machine.
 *
 * Today there is one machine, the hub Mac itself, with the id 'local' (see docs/multi-machine.md).
 * Workers added later get their own rows in the same table. Unset fields fall back to defaults:
 * the Mac's computer name, a glyph that matches the hardware, and no colour.
 *
 * The glyph and colour ids must match web/assets/machines.js (test/machines.test.ts checks this).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { EventEmitter } from 'node:events';
import * as si from 'systeminformation';
import { db } from './db.ts';

export const LOCAL_MACHINE_ID = 'local';

export const MACHINE_GLYPHS = [
  'laptop', 'desktop', 'mini', 'server', 'cloud', 'house', 'building',
  'bolt', 'terminal', 'flask', 'rocket', 'cube', 'globe', 'phone',
] as const;
export type MachineGlyph = (typeof MACHINE_GLYPHS)[number];

export const MACHINE_COLORS = ['berry', 'clay', 'gold', 'olive', 'teal', 'ocean', 'violet', 'plum'] as const;
export type MachineColor = (typeof MACHINE_COLORS)[number];

export const NAME_MAX = 40;

export type Machine = {
  id: string;
  name: string;
  glyph: MachineGlyph;
  color: MachineColor | null;
  /** True for the hub Mac this server runs on. */
  host: boolean;
  /** What name and glyph fall back to when the user clears them. */
  defaults: { name: string; glyph: MachineGlyph };
};

export type MachineUpdate = { name?: string | null; glyph?: MachineGlyph | null; color?: MachineColor | null };

type Row = { id: string; name: string | null; glyph: string | null; color: string | null; created_at: number; updated_at: number };

const q = {
  all: db.prepare('SELECT * FROM machines ORDER BY created_at'),
  one: db.prepare('SELECT * FROM machines WHERE id = ?'),
  upsert: db.prepare(`INSERT INTO machines (id, name, glyph, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
                      ON CONFLICT(id) DO UPDATE SET name = excluded.name, glyph = excluded.glyph, color = excluded.color,
                      updated_at = excluded.updated_at`),
};

/** Emits 'machines' with the full list after any change, so open pages can be told. */
export const machineEvents = new EventEmitter();

const isGlyph = (v: unknown): v is MachineGlyph => typeof v === 'string' && (MACHINE_GLYPHS as readonly string[]).includes(v);
const isColor = (v: unknown): v is MachineColor => typeof v === 'string' && (MACHINE_COLORS as readonly string[]).includes(v);

/**
 * Picks a glyph from what systeminformation reports, for example
 * { type: 'Notebook', version: 'MacBook Pro (14-inch, M5, 2025)', model: 'Mac17,2' }.
 * Newer Macs report generic model ids ("Mac14,3"), so the marketing name and chassis type matter most.
 */
export function glyphForHardware(hw: { type?: string; version?: string; model?: string }): MachineGlyph {
  const text = `${hw.version ?? ''} ${hw.model ?? ''}`.toLowerCase();
  if (/book/.test(text) || /notebook|laptop|portable/i.test(hw.type ?? '')) return 'laptop';
  if (/mac ?mini|macmini|mac studio|macstudio/.test(text)) return 'mini';
  if (/mac ?pro|macpro|xserve/.test(text)) return 'server';
  return 'desktop';
}

let hostGlyph: Promise<MachineGlyph> | null = null;
function detectHostGlyph(): Promise<MachineGlyph> {
  hostGlyph ??= si.system().then(glyphForHardware, () => 'desktop' as const);
  return hostGlyph;
}

function toMachine(id: string, row: Row | undefined, defaults: Machine['defaults']): Machine {
  return {
    id,
    name: row?.name ?? defaults.name,
    glyph: isGlyph(row?.glyph) ? row.glyph : defaults.glyph,
    color: isColor(row?.color) ? row.color : null,
    host: id === LOCAL_MACHINE_ID,
    defaults,
  };
}

/** All machines, the hub first. `hostName` is the Mac's computer name (HostInfo.name). */
export async function listMachines(hostName: string): Promise<Machine[]> {
  const glyph = await detectHostGlyph();
  const rows = q.all.all() as Row[];
  const local = toMachine(LOCAL_MACHINE_ID, rows.find((r) => r.id === LOCAL_MACHINE_ID), { name: hostName, glyph });
  const others = rows
    .filter((r) => r.id !== LOCAL_MACHINE_ID)
    .map((r) => toMachine(r.id, r, { name: r.id, glyph: 'desktop' }));
  return [local, ...others];
}

export async function getMachine(id: string, hostName: string): Promise<Machine | null> {
  return (await listMachines(hostName)).find((m) => m.id === id) ?? null;
}

/** Checks a request body. Returns the update, or an error message for a 400. */
export function parseMachineUpdate(body: unknown): MachineUpdate | string {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Send the changes as a JSON object.';
  const b = body as Record<string, unknown>;
  const out: MachineUpdate = {};
  if ('name' in b) {
    if (b.name === null) out.name = null;
    else if (typeof b.name !== 'string') return 'The name must be text.';
    else {
      const name = b.name.trim();
      // Control characters would break the layout (and logs); everything else is shown escaped.
      if (/[\u0000-\u001f\u007f-\u009f]/.test(name)) return 'The name has characters that can’t be shown. Use letters, numbers and punctuation.';
      if (name.length < 1 || [...name].length > NAME_MAX) return `Use 1 to ${NAME_MAX} characters for the name.`;
      out.name = name;
    }
  }
  if ('glyph' in b) {
    if (b.glyph !== null && !isGlyph(b.glyph)) return 'Choose one of the icons shown.';
    out.glyph = b.glyph as MachineGlyph | null;
  }
  if ('color' in b) {
    if (b.color !== null && !isColor(b.color)) return 'Choose one of the colours shown.';
    out.color = b.color as MachineColor | null;
  }
  if (!('name' in out) && !('glyph' in out) && !('color' in out)) return 'Nothing to change.';
  return out;
}

/** Applies an update. Fields left out keep their value; null resets a field to its default. */
export async function updateMachine(id: string, update: MachineUpdate, hostName: string): Promise<Machine | null> {
  const current = await getMachine(id, hostName);
  if (!current) return null;
  const row = q.one.get(id) as Row | undefined;
  const next = {
    name: 'name' in update ? update.name ?? null : row?.name ?? null,
    glyph: 'glyph' in update ? update.glyph ?? null : row?.glyph ?? null,
    color: 'color' in update ? update.color ?? null : row?.color ?? null,
  };
  const now = Date.now();
  q.upsert.run(id, next.name, next.glyph, next.color, row?.created_at ?? now, now);
  const list = await listMachines(hostName);
  machineEvents.emit('machines', list);
  return list.find((m) => m.id === id) ?? null;
}

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

/**
 * GET /api/machines and PUT /api/machines/:id. `requireSession` and `sameOrigin` are the
 * server's own checks, passed in so this module follows the same rules as every other route.
 */
export function registerMachineRoutes(
  app: FastifyInstance<any, any, any, any, any>,
  opts: { requireSession: Guard; sameOrigin: (req: FastifyRequest, requireOrigin?: boolean) => boolean; hostName: () => string },
): void {
  app.get('/api/machines', { preHandler: opts.requireSession }, async () => ({
    machines: await listMachines(opts.hostName()),
  }));

  app.put<{ Params: { id: string }; Body: unknown }>(
    '/api/machines/:id',
    { preHandler: opts.requireSession },
    async (req, reply) => {
      if (!opts.sameOrigin(req, true)) return reply.code(403).send({ error: 'bad_origin' });
      if (!(await getMachine(req.params.id, opts.hostName()))) return reply.code(404).send({ error: 'not_found' });
      const update = parseMachineUpdate(req.body);
      if (typeof update === 'string') return reply.code(400).send({ error: update });
      return updateMachine(req.params.id, update, opts.hostName());
    },
  );
}
