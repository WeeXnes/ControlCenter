export default defineEventHandler(async (event) => {
  const s = event.context.session as any
  if (!s || !s.partial) throw createError({ statusCode: 400, statusMessage: 'No pending sign-in' })
  assertRateLimit(`totp:${clientIp(event)}`, 10, 10 * 60_000)
  if (s.totp_tries >= 5) {
    db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(s.id_hash)
    throw createError({ statusCode: 401, statusMessage: 'Too many wrong codes. Sign in again.' })
  }
  const body = await readBody(event)
  const code = String(body?.code || '').replace(/\s/g, '')
  const secret = kvGet<string>('totp_secret')
  const ok = !!secret && (/^\d{6}$/.test(code) ? verifyTotp(secret, code) : useRecoveryCode(code))
  if (!ok) {
    db.prepare('UPDATE sessions SET totp_tries = totp_tries + 1 WHERE id_hash = ?').run(s.id_hash)
    auditEvent(event, 'login.2fa', null, null, false)
    throw createError({ statusCode: 401, statusMessage: 'Wrong code' })
  }
  // Replace the partial session with a fresh full one (no session fixation).
  db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(s.id_hash)
  createSession(event, false)
  auditEvent(event, 'login')
  return { ok: true }
})
