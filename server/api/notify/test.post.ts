export default defineEventHandler(async () => {
  const s = notifier.settings()
  if (!s.webhookUrl) throw createError({ statusCode: 400, statusMessage: 'Set a webhook URL first' })
  await notifier.send('ControlCenter test', 'Notifications are working.', 0x8ab4f8).catch((e) => {
    throw createError({ statusCode: 502, statusMessage: e.message })
  })
  return { ok: true }
})
