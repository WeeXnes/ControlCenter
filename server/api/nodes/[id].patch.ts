export default defineEventHandler(async (event) => {
  const row = nodeState.requireRow(getRouterParam(event, 'id')!)
  const body = await readBody(event)
  if (body?.name !== undefined) {
    const name = String(body.name).trim()
    if (!name || name.length > 64) throw createError({ statusCode: 400, statusMessage: 'Name must be 1–64 characters' })
    db.prepare('UPDATE nodes SET name = ? WHERE id = ?').run(name, row.id)
  }
  if (body?.notes !== undefined) db.prepare('UPDATE nodes SET notes = ? WHERE id = ?').run(String(body.notes).slice(0, 4000), row.id)
  if (Array.isArray(body?.tags)) db.prepare('UPDATE nodes SET tags = ? WHERE id = ?').run(JSON.stringify(body.tags.map((t: any) => String(t).slice(0, 32)).slice(0, 20)), row.id)
  if (body?.sort !== undefined) db.prepare('UPDATE nodes SET sort = ? WHERE id = ?').run(Number(body.sort) || 0, row.id)
  if (body?.bind !== undefined) {
    // { mode: 'auto' } | { mode: 'none' } | { mode: 'manual', host, uuid }
    const b = body.bind || {}
    if (b.mode === 'manual') {
      const host = nodeState.requireRow(String(b.host))
      if (host.id === row.id) throw createError({ statusCode: 400, statusMessage: 'A node cannot be its own VM' })
      if (!/^[0-9a-f-]{36}$/i.test(String(b.uuid))) throw createError({ statusCode: 400, statusMessage: 'Invalid VM UUID' })
      db.prepare("UPDATE nodes SET bind_mode = 'manual', bound_host = ?, bound_vm = ? WHERE id = ?").run(host.id, String(b.uuid).toLowerCase(), row.id)
    } else if (b.mode === 'none' || b.mode === 'auto') {
      db.prepare('UPDATE nodes SET bind_mode = ?, bound_host = NULL, bound_vm = NULL WHERE id = ?').run(b.mode, row.id)
    } else throw createError({ statusCode: 400, statusMessage: 'Unknown bind mode' })
    nodeState.invalidateBindings()
  }
  auditEvent(event, 'node.update', row.id, body)
  const summary = nodeState.summary(row.id)
  live.broadcast({ t: 'node', node: summary })
  return summary
})
