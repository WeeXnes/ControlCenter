export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')!
  notifier.deleteRule(id)
  auditEvent(event, 'notify.rule.delete', id)
  return { ok: true }
})
