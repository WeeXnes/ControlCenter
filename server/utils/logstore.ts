import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export interface LogSource {
  id: string; node: string; name: string; paths: string[]; include: string[]; exclude: string[]; recursive: boolean
  intervalMin: number; maxFileMb: number; retentionDays: number; enabled: boolean; created: number
  lastRun: number | null; lastResult: any
}

function toSource(r: any): LogSource {
  const j = (s: string, d: any) => { try { return JSON.parse(s) } catch { return d } }
  return {
    id: r.id, node: r.node, name: r.name, paths: j(r.paths, []), include: j(r.include, []), exclude: j(r.exclude, []),
    recursive: !!r.recursive, intervalMin: r.interval_min, maxFileMb: r.max_file_mb, retentionDays: r.retention_days,
    enabled: !!r.enabled, created: r.created, lastRun: r.last_run, lastResult: r.last_result ? j(r.last_result, null) : null,
  }
}

/** Maps a remote absolute path into the source's local folder, refusing anything that escapes it. */
export function localPathFor(sourceId: string, nodeId: string, remote: string): string {
  const bad = () => createError({ statusCode: 400, statusMessage: 'Invalid path' })
  if (typeof remote !== 'string' || !remote.startsWith('/') || remote.includes('\0')) throw bad()
  const segments = remote.split('/').filter(Boolean)
  if (segments.length === 0 || segments.some((s) => s === '..' || s === '.')) throw bad()
  const base = path.join(logsDir, nodeId, sourceId)
  const full = path.join(base, ...segments)
  if (!full.startsWith(base + path.sep)) throw bad()
  return full
}

function validateSourceInput(body: any): Omit<LogSource, 'id' | 'created' | 'lastRun' | 'lastResult'> {
  const str = (v: any, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  const list = (v: any, max = 50) => (Array.isArray(v) ? v.map((x) => str(x, 500)).filter(Boolean).slice(0, max) : [])
  const name = str(body.name, 80)
  if (!name) throw createError({ statusCode: 400, statusMessage: 'Name is required' })
  const paths = list(body.paths)
  if (paths.length === 0) throw createError({ statusCode: 400, statusMessage: 'Add at least one path' })
  for (const p of paths) {
    if (!p.startsWith('/') || p.split('/').includes('..')) throw createError({ statusCode: 400, statusMessage: `Paths must be absolute: ${p}` })
  }
  const node = str(body.node, 40)
  nodeState.requireRow(node)
  const num = (v: any, def: number, min: number, max: number) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def
  }
  return {
    node, name, paths,
    include: list(body.include),
    exclude: list(body.exclude),
    recursive: body.recursive !== false,
    intervalMin: num(body.intervalMin, 60, 0, 7 * 24 * 60),
    maxFileMb: num(body.maxFileMb, 64, 1, 4096),
    retentionDays: num(body.retentionDays, 30, 0, 3650),
    enabled: body.enabled !== false,
  }
}

class LogStore {
  private running = new Map<string, { started: number; bytes: number; files: number }>()

  list(): LogSource[] {
    return (db.prepare('SELECT * FROM log_sources ORDER BY name').all() as any[]).map(toSource)
  }

  get(id: string): LogSource {
    const r = db.prepare('SELECT * FROM log_sources WHERE id = ?').get(id)
    if (!r) throw createError({ statusCode: 404, statusMessage: 'Log source not found' })
    return toSource(r)
  }

  stats() {
    const rows = db.prepare('SELECT source, COUNT(*) AS files, SUM(local_size) AS bytes, MAX(collected_at) AS last FROM log_files GROUP BY source').all() as any[]
    return Object.fromEntries(rows.map((r) => [r.source, { files: r.files, bytes: r.bytes || 0, last: r.last }]))
  }

  runningState() {
    return Object.fromEntries(this.running)
  }

  create(body: any): LogSource {
    const v = validateSourceInput(body)
    const id = crypto.randomUUID()
    db.prepare(`INSERT INTO log_sources (id, node, name, paths, include, exclude, recursive, interval_min, max_file_mb, retention_days, enabled, created)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, v.node, v.name, JSON.stringify(v.paths), JSON.stringify(v.include), JSON.stringify(v.exclude),
      v.recursive ? 1 : 0, v.intervalMin, v.maxFileMb, v.retentionDays, v.enabled ? 1 : 0, Date.now())
    return this.get(id)
  }

  update(id: string, body: any): LogSource {
    const cur = this.get(id)
    const v = validateSourceInput({ ...cur, ...body, node: cur.node })
    db.prepare(`UPDATE log_sources SET name = ?, paths = ?, include = ?, exclude = ?, recursive = ?, interval_min = ?, max_file_mb = ?, retention_days = ?, enabled = ? WHERE id = ?`)
      .run(v.name, JSON.stringify(v.paths), JSON.stringify(v.include), JSON.stringify(v.exclude), v.recursive ? 1 : 0, v.intervalMin, v.maxFileMb, v.retentionDays, v.enabled ? 1 : 0, id)
    return this.get(id)
  }

  remove(id: string, deleteFiles: boolean) {
    const s = this.get(id)
    db.prepare('DELETE FROM log_sources WHERE id = ?').run(id)
    db.prepare('DELETE FROM log_files WHERE source = ?').run(id)
    if (deleteFiles) fs.rmSync(path.join(logsDir, s.node, s.id), { recursive: true, force: true })
  }

  clearFiles(id: string) {
    const s = this.get(id)
    db.prepare('DELETE FROM log_files WHERE source = ?').run(id)
    fs.rmSync(path.join(logsDir, s.node, s.id), { recursive: true, force: true })
  }

  files(id: string) {
    return db.prepare('SELECT path, size, local_size AS localSize, mtime, collected_at AS collectedAt, truncated FROM log_files WHERE source = ? ORDER BY path').all(id)
  }

  /** Runs one collection. Resolves with the daemon's summary. */
  async collect(id: string, trigger: 'manual' | 'schedule' = 'manual') {
    const s = this.get(id)
    if (this.running.has(id)) throw createError({ statusCode: 409, statusMessage: 'Already collecting' })
    const conn = hub.require(s.node)
    const known: Record<string, { size: number; head: string }> = {}
    for (const f of db.prepare('SELECT path, size, local_size, head FROM log_files WHERE source = ?').all(id) as any[]) {
      // Only trust the record if the local copy still matches it; otherwise fetch the file again.
      try {
        const st = fs.statSync(localPathFor(id, s.node, f.path))
        if (st.size === f.local_size) known[f.path] = { size: f.size, head: f.head }
      } catch {}
    }
    const collectionId = crypto.randomUUID()
    this.running.set(id, { started: Date.now(), bytes: 0, files: 0 })
    live.broadcast({ t: 'logs', source: id, state: 'running', trigger })
    let result: any
    try {
      result = await conn.rpc('logs.collect', {
        collectionId, sourceId: id, paths: s.paths, include: s.include, exclude: s.exclude, recursive: s.recursive,
        maxFileBytes: s.maxFileMb * 1024 * 1024, maxTotalBytes: 8 * 1024 * 1024 * 1024, known,
      }, 60 * 60_000)
      result = { ok: true, trigger, ...result }
    } catch (e: any) {
      result = { ok: false, trigger, error: e.statusMessage || e.message }
    } finally {
      this.running.delete(id)
    }
    result.finishedAt = Date.now()
    db.prepare('UPDATE log_sources SET last_run = ?, last_result = ? WHERE id = ?').run(Date.now(), JSON.stringify(result), id)
    live.broadcast({ t: 'logs', source: id, state: 'done', result })
    return result
  }

  /** Receives one file streamed by a daemon during a collection. */
  openIncoming(nodeId: string, p: any): StreamSink | null {
    const sourceId = String(p.sourceId || '')
    const row = db.prepare('SELECT * FROM log_sources WHERE id = ? AND node = ?').get(sourceId, nodeId) as any
    // Only a collection this panel started on that exact node may write files.
    if (!row || !this.running.has(sourceId)) return null
    let local: string
    try { local = localPathFor(sourceId, nodeId, String(p.path)) } catch { return null }
    const mode = p.mode === 'append' ? 'append' : 'replace'
    const offset = Number(p.offset) || 0
    fs.mkdirSync(path.dirname(local), { recursive: true, mode: 0o700 })
    let fd: number
    let localStart = 0
    try {
      if (mode === 'append' && fs.existsSync(local)) {
        fd = fs.openSync(local, 'r+', 0o600)
        localStart = fs.fstatSync(fd).size
      } else {
        fd = fs.openSync(local, 'w', 0o600)
      }
    } catch {
      return null
    }
    let pos = localStart
    let failed = false
    const state = this.running.get(sourceId)!
    return {
      onData: (buf) => {
        if (failed) return
        try {
          fs.writeSync(fd, buf, 0, buf.length, pos)
          pos += buf.length
          state.bytes += buf.length
        } catch {
          failed = true
        }
      },
      onClose: (error) => {
        try { fs.closeSync(fd) } catch {}
        if (failed || error) return
        state.files++
        db.prepare(`INSERT INTO log_files (source, path, size, local_size, head, mtime, collected_at, truncated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(source, path) DO UPDATE SET size = excluded.size, local_size = excluded.local_size, head = excluded.head, mtime = excluded.mtime,
          collected_at = excluded.collected_at, truncated = CASE WHEN excluded.truncated = 1 THEN 1 ELSE truncated END`).run(
          sourceId, String(p.path), Number(p.size) || offset, pos, String(p.head || ''), Number(p.mtime) || null, Date.now(), p.truncated ? 1 : 0)
        if (mode === 'replace') db.prepare('UPDATE log_files SET truncated = ? WHERE source = ? AND path = ?').run(p.truncated ? 1 : 0, sourceId, String(p.path))
      },
    }
  }

  /** Reads part of a collected file: the tail by default, optionally filtered by a search string. */
  read(id: string, remote: string, opts: { tail?: number; offset?: number; length?: number; grep?: string }) {
    const s = this.get(id)
    const local = localPathFor(id, s.node, remote)
    if (!fs.existsSync(local)) throw createError({ statusCode: 404, statusMessage: 'Not collected yet' })
    const size = fs.statSync(local).size
    const length = Math.min(opts.length ?? opts.tail ?? 256 * 1024, 4 * 1024 * 1024)
    const start = opts.offset !== undefined ? Math.max(0, Math.min(size, opts.offset)) : Math.max(0, size - length)
    const fd = fs.openSync(local, 'r')
    const buf = Buffer.alloc(Math.min(length, size - start))
    try { fs.readSync(fd, buf, 0, buf.length, start) } finally { fs.closeSync(fd) }
    let text = buf.toString('utf8')
    if (start > 0) text = text.slice(text.indexOf('\n') + 1)
    if (opts.grep) {
      const q = opts.grep.toLowerCase()
      text = text.split('\n').filter((l) => l.toLowerCase().includes(q)).join('\n')
    }
    return { size, start, text, binary: /[\x00-\x08\x0e-\x1f]/.test(text.slice(0, 2000)) && !remote.endsWith('.log') }
  }

  /** Line search across every collected file of the given sources. */
  search(q: string, sourceIds: string[], limit = 500) {
    const needle = q.toLowerCase()
    const out: { source: string; path: string; line: number; text: string }[] = []
    for (const id of sourceIds) {
      const s = this.get(id)
      for (const f of this.files(id) as any[]) {
        if (out.length >= limit) return out
        if (/\.(gz|xz|zst|bz2|zip)$/i.test(f.path)) continue
        let local: string
        try { local = localPathFor(id, s.node, f.path) } catch { continue }
        let content: string
        try {
          const st = fs.statSync(local)
          if (st.size > 64 * 1024 * 1024) continue
          content = fs.readFileSync(local, 'utf8')
        } catch { continue }
        const lines = content.split('\n')
        for (let i = 0; i < lines.length && out.length < limit; i++) {
          if (lines[i]!.toLowerCase().includes(needle)) out.push({ source: id, path: f.path, line: i + 1, text: lines[i]!.slice(0, 500) })
        }
      }
    }
    return out
  }

  // ---------------- Scheduler and retention ----------------

  tick() {
    const now = Date.now()
    for (const s of this.list()) {
      if (!s.enabled || s.intervalMin <= 0 || this.running.has(s.id) || !hub.isOnline(s.node)) continue
      if (s.lastRun && now - s.lastRun < s.intervalMin * 60_000) continue
      this.collect(s.id, 'schedule').catch(() => {})
    }
  }

  prune() {
    const now = Date.now()
    for (const s of this.list()) {
      if (s.retentionDays <= 0) continue
      const cutoff = now - s.retentionDays * 86400_000
      const old = db.prepare('SELECT path FROM log_files WHERE source = ? AND COALESCE(mtime, collected_at) < ?').all(s.id, cutoff) as any[]
      for (const f of old) {
        try { fs.rmSync(localPathFor(s.id, s.node, f.path), { force: true }) } catch {}
        db.prepare('DELETE FROM log_files WHERE source = ? AND path = ?').run(s.id, f.path)
      }
    }
  }
}

export const logStore = new LogStore()

setInterval(() => { try { logStore.tick() } catch (e) { console.error('[logs] scheduler', e) } }, 30_000).unref()
setInterval(() => { try { logStore.prune() } catch (e) { console.error('[logs] prune', e) } }, 3600_000).unref()
