export default defineEventHandler((event) => {
  const s = requireSession(event)
  const rows = db.prepare('SELECT id_hash, created, last_seen, expires, ip, ua FROM sessions WHERE partial = 0 ORDER BY last_seen DESC').all() as any[]
  return rows.map((r) => ({ id: r.id_hash.slice(0, 16), created: r.created, lastSeen: r.last_seen, expires: r.expires, ip: r.ip, ua: r.ua, current: r.id_hash === s.id_hash }))
})
