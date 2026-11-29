export default defineEventHandler(() => ({
  nodes: nodeState.allSummaries(),
  vms: Object.fromEntries(nodeState.rows().map((r) => [r.id, nodeState.vmsWithGuests(r.id)])),
}))
