export default defineEventHandler((event) => {
  const row = nodeState.requireRow(getRouterParam(event, 'id')!)
  const q = getQuery(event)
  const range = String(q.range || '1h')
  if (q.iface) return { range, points: nodeState.ifaceHistory(row.id, String(q.iface), range) }
  if (q.vm) return { range, points: nodeState.vmHistory(row.id, String(q.vm), range) }
  return nodeState.history(row.id, range)
})
