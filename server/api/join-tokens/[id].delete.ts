export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')
  db.prepare('DELETE FROM join_tokens WHERE id = ?').run(id)
  auditEvent(event, 'join-token.delete', id)
  return { ok: true }
})
