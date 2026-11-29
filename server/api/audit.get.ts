export default defineEventHandler((event) => {
  const q = getQuery(event)
  const limit = Math.min(1000, Math.max(1, Number(q.limit) || 200))
  const before = Number(q.before) || Number.MAX_SAFE_INTEGER
  const rows = db.prepare('SELECT * FROM audit WHERE id < ? ORDER BY id DESC LIMIT ?').all(before, limit) as any[]
  return rows.map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null, ok: !!r.ok }))
})
