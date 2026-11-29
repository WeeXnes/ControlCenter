export default defineEventHandler(async (event) => {
  const s = requireSession(event)
  const body = await readBody(event)
  if (body?.all) destroyAllSessions(s.id_hash)
  else if (typeof body?.id === 'string' && /^[0-9a-f]{16}$/.test(body.id)) db.prepare("DELETE FROM sessions WHERE substr(id_hash, 1, 16) = ? AND id_hash != ?").run(body.id, s.id_hash)
  auditEvent(event, 'sessions.revoke', body?.all ? 'all' : body?.id)
  return { ok: true }
})
