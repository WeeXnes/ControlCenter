/**
 * One WebSocket per tab to /ws/live. Keeps node summaries, VM lists, the latest telemetry and a
 * short history per node, so every page renders instantly and updates in place.
 */
export interface NodeSummary {
  id: string; name: string; online: boolean; revoked: boolean; lastSeen: number | null; lastIp: string | null; enrolledAt: number
  tags: string[]; notes: string; sort: number; bindMode: string; hostname?: string; os?: string; osId?: string; kernel?: string; arch?: string
  cpuModel?: string; cpuThreads?: number; daemonVersion?: string; capabilities: Record<string, any>; virtualization?: string
  live: null | { cpu: number; mem: number; memUsed: number; memTotal: number; load: number[]; uptime: number; rx: number; tx: number; disk: number | null; temp: number | null; processCount: number }
  vms: { total: number; running: number }
  boundTo: null | { host: string; uuid: string; vmName: string; mode: string; via: string }
  guests: string[]
}

export interface Point { ts: number; cpu: number; mem: number; memUsed: number; swap: number; load: number; rx: number; tx: number; dr: number; dw: number; temp: number | null }

const state = reactive({
  connected: false,
  ready: false,
  nodes: {} as Record<string, NodeSummary>,
  vms: {} as Record<string, any[]>,
  telemetry: {} as Record<string, any>,
  series: {} as Record<string, Point[]>,
  logs: {} as Record<string, any>,
  logEvents: 0,
  /** node → interface → recent { ts, rx, tx } samples */
  ifaces: {} as Record<string, Record<string, { ts: number; rx: number; tx: number }[]>>,
})

function pushIfaces(node: string, net: any[] | undefined, ts: number) {
  if (!net) return
  const byNode = state.ifaces[node] || (state.ifaces[node] = {})
  for (const i of net) {
    const list = byNode[i.name] || (byNode[i.name] = [])
    list.push({ ts, rx: i.rxRate || 0, tx: i.txRate || 0 })
    if (list.length > 180) list.splice(0, list.length - 180)
  }
}

let ws: WebSocket | null = null
let retry = 0
let started = false
const listeners = new Set<(m: any) => void>()

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  ws = new WebSocket(`${proto}://${location.host}/ws/live`)
  ws.onopen = () => { state.connected = true; retry = 0 }
  ws.onclose = (e) => {
    state.connected = false
    ws = null
    if (e.code === 4401) { navigateTo('/login'); started = false; return }
    setTimeout(connect, Math.min(15_000, 500 * 2 ** retry++))
  }
  ws.onmessage = (e) => {
    let m: any
    try { m = JSON.parse(e.data) } catch { return }
    switch (m.t) {
      case 'snapshot':
        state.nodes = Object.fromEntries(m.nodes.map((n: NodeSummary) => [n.id, n]))
        state.vms = m.vms || {}
        state.telemetry = m.telemetry || {}
        state.series = m.series || {}
        state.logs = m.logs || {}
        state.ready = true
        break
      case 'node':
        if (m.node) state.nodes[m.node.id] = m.node
        break
      case 'node.removed':
        delete state.nodes[m.node]
        delete state.vms[m.node]
        break
      case 'telemetry': {
        state.telemetry[m.node] = m.d
        pushIfaces(m.node, m.d.net, m.point?.ts || Date.now())
        const s = state.series[m.node] || (state.series[m.node] = [])
        s.push(m.point)
        if (s.length > 450) s.splice(0, s.length - 450)
        const n = state.nodes[m.node]
        if (n) {
          const d = m.d
          const root = d.mounts?.find((x: any) => x.mount === '/') || d.mounts?.[0]
          n.online = true
          n.live = { cpu: d.cpu, mem: d.mem?.percent, memUsed: d.mem?.used, memTotal: d.mem?.total, load: d.load, uptime: d.uptime, rx: m.point.rx, tx: m.point.tx, disk: root?.percent ?? null, temp: m.point.temp, processCount: d.processCount }
          n.lastSeen = Date.now()
        }
        break
      }
      case 'vms':
        state.vms[m.node] = m.d.map((v: any) => ({ ...v, guestNode: state.vms[m.node]?.find((o: any) => o.uuid === v.uuid)?.guestNode ?? null }))
        if (state.nodes[m.node]) state.nodes[m.node]!.vms = { total: m.d.length, running: m.d.filter((v: any) => v.state === 'running').length }
        break
      case 'logs':
        if (m.state === 'running') state.logs[m.source] = { started: Date.now() }
        else delete state.logs[m.source]
        state.logEvents++
        break
    }
    for (const l of listeners) l(m)
  }
}

export function useLive() {
  if (import.meta.client && !started) {
    started = true
    connect()
  }
  const nodeList = computed(() => Object.values(state.nodes).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)))
  return {
    state,
    nodeList,
    node: (id: string) => computed(() => state.nodes[id]),
    on(fn: (m: any) => void) {
      listeners.add(fn)
      onBeforeUnmount(() => listeners.delete(fn))
    },
    /** Pull a fresh copy (after a binding change etc.). */
    async refresh() {
      const r = await api<{ nodes: NodeSummary[]; vms: Record<string, any[]> }>('/api/nodes')
      state.nodes = Object.fromEntries(r.nodes.map((n) => [n.id, n]))
      state.vms = r.vms
    },
    stop() {
      started = false
      ws?.close()
    },
  }
}
