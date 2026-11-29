export default defineEventHandler((event) => {
  const row = nodeState.requireRow(getRouterParam(event, 'id')!)
  return {
    node: nodeState.summarize(row),
    host: nodeState.hostInfo(row.id),
    telemetry: nodeState.telemetry.get(row.id) || null,
    vms: nodeState.vmsWithGuests(row.id),
    vmError: nodeState.vmErrors.get(row.id) || null,
  }
})
