export default defineEventHandler(async (event) => {
  const s = requireSession(event)
  assertRateLimit(`pw:${clientIp(event)}`, 5, 15 * 60_000)
  const body = await readBody(event)
  if (!(await checkPassword(String(body?.current || '')))) {
    auditEvent(event, 'password.change', null, null, false)
    throw createError({ statusCode: 401, statusMessage: 'Current password is wrong' })
  }
  await setPassword(validatePasswordStrength(body.password))
  // Every other session is signed out.
  destroyAllSessions(s.id_hash)
  auditEvent(event, 'password.change')
  return { ok: true }
})
