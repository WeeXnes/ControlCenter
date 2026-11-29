export default defineEventHandler(async (event) => {
  assertRateLimit(`setup:${clientIp(event)}`, 10, 15 * 60_000)
  if (isOnboarded()) throw createError({ statusCode: 409, statusMessage: 'Already set up' })
  const body = await readBody(event)
  const expected = kvGet<string>('setup_token')
  if (!expected || typeof body?.setupToken !== 'string' || !safeEqual(body.setupToken.trim(), expected)) {
    auditEvent(event, 'setup', null, null, false)
    throw createError({ statusCode: 403, statusMessage: 'Wrong setup token. It is printed in the server log and stored in the data directory.' })
  }
  await setPassword(validatePasswordStrength(body.password))
  consumeSetupToken()
  createSession(event, false)
  auditEvent(event, 'setup')
  return { ok: true }
})
