export default defineEventHandler(async (event) => {
  requireSession(event)
  assertRateLimit(`2fa:${clientIp(event)}`, 10, 10 * 60_000)
  const body = await readBody(event)
  if (!(await checkPassword(String(body?.password || '')))) throw createError({ statusCode: 401, statusMessage: 'Wrong password' })
  const secret = kvGet<string>('totp_secret')
  if (!secret || !verifyTotp(secret, String(body?.code || ''))) throw createError({ statusCode: 401, statusMessage: 'Wrong code' })
  kvDelete('totp_secret')
  kvSet('totp_enabled', false)
  kvDelete('recovery_codes')
  auditEvent(event, '2fa.disable')
  return { ok: true }
})
