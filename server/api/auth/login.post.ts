export default defineEventHandler(async (event) => {
  const ip = clientIp(event)
  // Per-address and global limits; the global one slows a distributed guesser down.
  assertRateLimit(`login:${ip}`, 8, 10 * 60_000)
  assertRateLimit('login:global', 60, 10 * 60_000)
  const body = await readBody(event)
  if (typeof body?.password !== 'string' || body.password.length > 256) throw createError({ statusCode: 400, statusMessage: 'Password required' })
  if (!isOnboarded()) throw createError({ statusCode: 409, statusMessage: 'Not set up yet' })
  const ok = await checkPassword(body.password)
  if (!ok) {
    auditEvent(event, 'login', null, null, false)
    await new Promise((r) => setTimeout(r, 400 + Math.random() * 400))
    throw createError({ statusCode: 401, statusMessage: 'Wrong password' })
  }
  const twoFactor = !!kvGet<boolean>('totp_enabled')
  createSession(event, twoFactor)
  auditEvent(event, twoFactor ? 'login.password' : 'login')
  return { ok: true, requires2fa: twoFactor }
})
