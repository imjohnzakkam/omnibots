import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { ensureDirs, paths } from './config.ts';

ensureDirs();

export const db = new DatabaseSync(join(paths.database, 'omnibots.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS sessions (
    id          TEXT PRIMARY KEY,      -- sha256 of the cookie token, never the token itself
    created_at  INTEGER NOT NULL,
    last_seen   INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL,
    device      TEXT NOT NULL,
    ip          TEXT
  );

  CREATE TABLE IF NOT EXISTS events (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    ts       INTEGER NOT NULL,
    kind     TEXT NOT NULL,
    message  TEXT NOT NULL
  );

  -- Machine identity (server/machines.ts). 'local' is the hub Mac (docs/multi-machine.md).
  -- NULL means "use the default": the detected computer name, the glyph for the hardware, no colour.
  CREATE TABLE IF NOT EXISTS machines (
    id          TEXT PRIMARY KEY,
    name        TEXT,
    glyph       TEXT,
    color       TEXT,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );
`);

export type EventRow = { id: number; ts: number; kind: string; message: string };

/** Audit log: persisted, and broadcast live to connected clients. */
export const events = new EventEmitter();

const insertEvent = db.prepare('INSERT INTO events (ts, kind, message) VALUES (?, ?, ?)');
const recentEventsStmt = db.prepare('SELECT id, ts, kind, message FROM events ORDER BY id DESC LIMIT ?');

export function logEvent(kind: string, message: string): EventRow {
  const ts = Date.now();
  const res = insertEvent.run(ts, kind, message);
  const row: EventRow = { id: Number(res.lastInsertRowid), ts, kind, message };
  events.emit('event', row);
  return row;
}

/** Keeps the audit log bounded: drops entries older than `maxAgeMs`, and all but the newest `maxRows`. */
export function pruneEvents(maxAgeMs: number, maxRows: number): number {
  const old = db.prepare('DELETE FROM events WHERE ts < ?').run(Date.now() - maxAgeMs);
  const extra = db.prepare('DELETE FROM events WHERE id <= (SELECT id FROM events ORDER BY id DESC LIMIT 1 OFFSET ?)').run(maxRows);
  return Number(old.changes) + Number(extra.changes);
}

export function recentEvents(limit = 60): EventRow[] {
  return (recentEventsStmt.all(limit) as EventRow[]).reverse();
}
