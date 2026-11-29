import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** Everything the panel stores lives in one private directory. */
export const dataDir = process.env.CONTROLCENTER_DATA || process.env.DATA_DIR || path.join(process.env.HOME || os.homedir(), '.controlcenter')
export const logsDir = path.join(dataDir, 'logs')
export const certFile = path.join(dataDir, 'certs', 'cert.pem')

fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
fs.mkdirSync(logsDir, { recursive: true, mode: 0o700 })
try { fs.chmodSync(dataDir, 0o700) } catch {}

const MIGRATIONS: string[] = [
  `
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE sessions (
    id_hash TEXT PRIMARY KEY, created INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires INTEGER NOT NULL,
    ip TEXT, ua TEXT, partial INTEGER NOT NULL DEFAULT 0, totp_tries INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE join_tokens (
    id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, label TEXT, created INTEGER NOT NULL, expires INTEGER NOT NULL,
    used_at INTEGER, used_by TEXT
  );
  CREATE TABLE nodes (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, public_key TEXT NOT NULL, enrolled_at INTEGER NOT NULL, last_seen INTEGER,
    last_ip TEXT, revoked INTEGER NOT NULL DEFAULT 0, host_info TEXT, bind_mode TEXT NOT NULL DEFAULT 'auto',
    bound_host TEXT, bound_vm TEXT, tags TEXT NOT NULL DEFAULT '[]', notes TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE metrics (
    node TEXT NOT NULL, ts INTEGER NOT NULL, cpu REAL, mem REAL, mem_used INTEGER, swap_used INTEGER, load1 REAL,
    rx INTEGER, tx INTEGER, dr INTEGER, dw INTEGER, temp REAL, PRIMARY KEY (node, ts)
  ) WITHOUT ROWID;
  CREATE TABLE iface_metrics (
    node TEXT NOT NULL, iface TEXT NOT NULL, ts INTEGER NOT NULL, rx INTEGER, tx INTEGER, PRIMARY KEY (node, iface, ts)
  ) WITHOUT ROWID;
  CREATE TABLE vm_metrics (
    host TEXT NOT NULL, uuid TEXT NOT NULL, ts INTEGER NOT NULL, cpu REAL, mem INTEGER, rx INTEGER, tx INTEGER, dr INTEGER, dw INTEGER,
    PRIMARY KEY (host, uuid, ts)
  ) WITHOUT ROWID;
  CREATE TABLE audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, ip TEXT, action TEXT NOT NULL, target TEXT, detail TEXT, ok INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX audit_ts ON audit(ts);
  CREATE TABLE log_sources (
    id TEXT PRIMARY KEY, node TEXT NOT NULL, name TEXT NOT NULL, paths TEXT NOT NULL, include TEXT NOT NULL DEFAULT '[]',
    exclude TEXT NOT NULL DEFAULT '[]', recursive INTEGER NOT NULL DEFAULT 1, interval_min INTEGER NOT NULL DEFAULT 60,
    max_file_mb INTEGER NOT NULL DEFAULT 64, retention_days INTEGER NOT NULL DEFAULT 30, enabled INTEGER NOT NULL DEFAULT 1,
    created INTEGER NOT NULL, last_run INTEGER, last_result TEXT
  );
  CREATE TABLE log_files (
    source TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL, local_size INTEGER NOT NULL, head TEXT, mtime INTEGER,
    collected_at INTEGER NOT NULL, truncated INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (source, path)
  ) WITHOUT ROWID;
  CREATE TABLE notify_rules (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  `,
]

function open(): DatabaseSync {
  const file = path.join(dataDir, 'controlcenter.db')
  const db = new DatabaseSync(file)
  try { fs.chmodSync(file, 0o600) } catch {}
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  const version = (db.prepare('PRAGMA user_version').get() as any).user_version as number
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN')
    try {
      db.exec(MIGRATIONS[v]!)
      db.exec(`PRAGMA user_version = ${v + 1}`)
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  return db
}

export const db = open()

export function kvGet<T = string>(key: string, fallback?: T): T | undefined {
  const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined
  if (!row) return fallback
  try { return JSON.parse(row.value) as T } catch { return fallback }
}

export function kvSet(key: string, value: unknown) {
  db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value))
}

export function kvDelete(key: string) {
  db.prepare('DELETE FROM kv WHERE key = ?').run(key)
}

export function tx<T>(fn: () => T): T {
  db.exec('BEGIN')
  try {
    const r = fn()
    db.exec('COMMIT')
    return r
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
