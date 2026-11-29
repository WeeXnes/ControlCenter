export default defineEventHandler(async (event) => {
  const rule = notifier.saveRule(await readBody(event))
  auditEvent(event, 'notify.rule.save', rule.id, rule)
  return rule
})
