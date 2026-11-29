import crypto from 'node:crypto'

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const ttl = Math.min(7 * 24 * 60, Math.max(5, Number(body?.ttlMinutes) || 60))
  const label = typeof body?.label === 'string' ? body.label.trim().slice(0, 64) : ''
  const token = `ccj_${randomToken(24)}`
  const id = crypto.randomUUID()
  const now = Date.now()
  db.prepare('INSERT INTO join_tokens (id, hash, label, created, expires) VALUES (?, ?, ?, ?, ?)').run(id, sha256(token), label || null, now, now + ttl * 60_000)
  db.prepare('DELETE FROM join_tokens WHERE expires < ? AND used_at IS NULL').run(now - 7 * 86400_000)
  auditEvent(event, 'join-token.create', id, { label, ttl })
  // The token itself is shown once and only its hash is stored.
  return { id, token, expires: now + ttl * 60_000, fingerprint: kvGet<string>('panel_fingerprint_override') || panelFingerprint() }
})
