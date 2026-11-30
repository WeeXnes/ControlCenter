/** Manual IP → node/VM assignments for addresses no daemon or libvirt reports (e.g. VPN IPs in guests). */
export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const ip = String(body?.ip || '').trim()
  if (!/^[0-9a-fA-F.:]{2,45}$/.test(ip)) throw createError({ statusCode: 400, statusMessage: 'Invalid IP address' })
  const aliases = kvGet<Record<string, any>>('ip_aliases', {}) || {}
  const t = body?.target
  if (!t) delete aliases[ip]
  else if (t.kind === 'node') aliases[ip] = { kind: 'node', nodeId: nodeState.requireRow(String(t.nodeId)).id }
  else if (t.kind === 'vm') {
    nodeState.requireRow(String(t.hostId))
    if (!/^[0-9a-f-]{36}$/i.test(String(t.vmUuid))) throw createError({ statusCode: 400, statusMessage: 'Invalid VM' })
    aliases[ip] = { kind: 'vm', hostId: String(t.hostId), vmUuid: String(t.vmUuid).toLowerCase() }
  } else if (t.kind === 'label') aliases[ip] = { kind: 'label', label: String(t.label || '').slice(0, 60) }
  else throw createError({ statusCode: 400, statusMessage: 'Unknown target kind' })
  kvSet('ip_aliases', aliases)
  auditEvent(event, 'topology.alias', ip, t)
  return aliases
})
