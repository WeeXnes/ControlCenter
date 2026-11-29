import crypto from 'node:crypto'

/** A daemon exchanges a one-time join token for a node identity bound to its public key. */
export default defineEventHandler(async (event) => {
  const ip = clientIp(event)
  assertRateLimit(`enroll:${ip}`, 10, 15 * 60_000)
  const body = await readBody(event)
  const token = typeof body?.token === 'string' ? body.token.trim() : ''
  const publicKey = typeof body?.publicKey === 'string' ? body.publicKey.trim() : ''
  if (!token || token.length > 200 || !publicKey || publicKey.length > 1000) throw createError({ statusCode: 400, statusMessage: 'token and publicKey are required' })

  // Only ECDSA P-256 keys in SPKI form are accepted.
  let key: crypto.KeyObject
  try {
    key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' })
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'publicKey is not a valid SPKI key' })
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw createError({ statusCode: 400, statusMessage: 'publicKey must be ECDSA P-256' })
  }

  const row = db.prepare('SELECT * FROM join_tokens WHERE hash = ?').get(sha256(token)) as any
  if (!row || row.used_at || row.expires < Date.now()) {
    audit(ip, 'enroll', null, { reason: !row ? 'unknown token' : row.used_at ? 'token reused' : 'token expired' }, false)
    throw createError({ statusCode: 403, statusMessage: 'This join token is invalid, expired or already used. Create a new one in the panel.' })
  }

  const host = body.host && typeof body.host === 'object' ? body.host : {}
  const hostname = typeof host.hostname === 'string' ? host.hostname.replace(/[^\w.-]/g, '').slice(0, 64) : ''
  const id = crypto.randomUUID()
  const name = (row.label && String(row.label).trim()) || hostname || `node-${id.slice(0, 6)}`

  tx(() => {
    // Mark the token used inside the same transaction so two racing enrollments can't both succeed.
    const res = db.prepare('UPDATE join_tokens SET used_at = ?, used_by = ? WHERE id = ? AND used_at IS NULL').run(Date.now(), id, row.id)
    if (res.changes !== 1) throw createError({ statusCode: 403, statusMessage: 'Join token already used' })
    db.prepare('INSERT INTO nodes (id, name, public_key, enrolled_at, last_ip, host_info) VALUES (?, ?, ?, ?, ?, ?)').run(
      id, name.slice(0, 64), publicKey, Date.now(), ip, JSON.stringify(host).slice(0, 200_000))
  })
  onEnrolled(row.id, id)
  audit(ip, 'enroll', id, { name, hostname })
  live.broadcast({ t: 'node', node: nodeState.summary(id) })
  return { machineId: id, name, telemetryIntervalMs: 2000 }
})
