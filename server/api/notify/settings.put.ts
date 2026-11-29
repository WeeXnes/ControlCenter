export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  notifier.saveSettings({ enabled: body?.enabled, webhookUrl: body?.webhookUrl })
  auditEvent(event, 'notify.settings', null, { enabled: body?.enabled, webhookChanged: body?.webhookUrl !== undefined })
  return { ok: true }
})
