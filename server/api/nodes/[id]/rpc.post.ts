export default defineEventHandler(async (event) => {
  const row = nodeState.requireRow(getRouterParam(event, 'id')!)
  const body = await readBody(event)
  const method = String(body?.method || '')
  const params = body?.params && typeof body.params === 'object' && !Array.isArray(body.params) ? body.params : {}
  const readTimeout = READ_METHODS[method]
  const writeTimeout = WRITE_METHODS[method]
  if (readTimeout === undefined && writeTimeout === undefined) throw createError({ statusCode: 400, statusMessage: `Method not allowed: ${method}` })
  const conn = hub.require(row.id)
  try {
    const result = await conn.rpc(method, params, (readTimeout ?? writeTimeout!) * 1000)
    if (writeTimeout !== undefined) auditEvent(event, `rpc:${method}`, row.id, params)
    // A fresh host.info also refreshes capabilities (e.g. right after libvirt was installed).
    if (method === 'host.info') nodeState.ingestHost(row.id, result)
    // Refresh the VM list right after a VM changed so every open tab sees it.
    if (method.startsWith('vm.') && writeTimeout !== undefined) conn.rpc('vm.list', {}, 30_000).then((l) => nodeState.ingestVms(row.id, l)).catch(() => {})
    return { result }
  } catch (e: any) {
    if (writeTimeout !== undefined) auditEvent(event, `rpc:${method}`, row.id, { ...params, error: e.statusMessage || e.message }, false)
    throw e
  }
})
