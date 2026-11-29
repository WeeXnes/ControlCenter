import fs from 'node:fs'
import path from 'node:path'

export default defineEventHandler(async (event) => {
  const row = nodeState.requireRow(getRouterParam(event, 'id')!)
  const body = await readBody(event).catch(() => ({}))
  // Removing a node revokes its key immediately; the daemon can't reconnect without a new join token.
  hub.kick(row.id, 'revoked')
  tx(() => {
    db.prepare('DELETE FROM nodes WHERE id = ?').run(row.id)
    db.prepare('DELETE FROM metrics WHERE node = ?').run(row.id)
    db.prepare('DELETE FROM iface_metrics WHERE node = ?').run(row.id)
    db.prepare('DELETE FROM vm_metrics WHERE host = ?').run(row.id)
    if (body?.deleteLogs) {
      for (const s of db.prepare('SELECT id FROM log_sources WHERE node = ?').all(row.id) as any[]) db.prepare('DELETE FROM log_files WHERE source = ?').run(s.id)
      db.prepare('DELETE FROM log_sources WHERE node = ?').run(row.id)
    }
  })
  if (body?.deleteLogs) fs.rmSync(path.join(logsDir, row.id), { recursive: true, force: true })
  nodeState.telemetry.delete(row.id)
  nodeState.vms.delete(row.id)
  nodeState.invalidateBindings()
  // Removing this server's own node offers it for automatic enrollment again.
  if (kvGet<string>('local_node_id') === row.id) { kvDelete('local_node_id'); ensureLocalJoin() }
  auditEvent(event, 'node.delete', row.id, { name: row.name })
  live.broadcast({ t: 'node.removed', node: row.id })
  return { ok: true }
})
