import type { ParsedCaddyfile } from '~/utils/caddyfile'

/**
 * Resolves IP addresses to the nodes and VMs that own them, from what daemons and libvirt report,
 * and keeps a parsed copy of every Caddy config so routes can be linked to their targets.
 */
export interface Resolved {
  kind: 'node' | 'vm' | 'local' | 'unknown' | 'label'
  manual?: boolean
  name: string
  nodeId?: string
  hostId?: string
  vmUuid?: string
  online: boolean
  to: string | null
}

const aliases = ref<Record<string, any>>({})
let aliasesLoaded = false
const caddyIndex = reactive<Record<string, { at: number; parsed: ParsedCaddyfile | null; error?: string }>>({})

export function useTopology() {
  const { state } = useLive()
  if (import.meta.client && !aliasesLoaded) {
    aliasesLoaded = true
    api('/api/topology/aliases').then((a) => (aliases.value = a)).catch(() => {})
  }

  function fromAlias(a: any): Resolved | null {
    if (a.kind === 'node') {
      const n = state.nodes[a.nodeId]
      return n ? { kind: 'node', name: n.name, nodeId: n.id, online: n.online, to: `/nodes/${n.id}`, manual: true } : null
    }
    if (a.kind === 'vm') {
      const vm = (state.vms[a.hostId] || []).find((v: any) => v.uuid === a.vmUuid)
      if (!vm) return null
      const guest = vm.guestNode ? state.nodes[vm.guestNode] : null
      return { kind: 'vm', name: `VM ${vm.name}`, hostId: a.hostId, vmUuid: vm.uuid, nodeId: guest?.id, online: vm.state === 'running', to: `/nodes/${a.hostId}/vms/${vm.uuid}`, manual: true }
    }
    if (a.kind === 'label') return { kind: 'label', name: a.label, online: false, to: null, manual: true }
    return null
  }

  async function assign(ip: string, target: any | null) {
    aliases.value = await api('/api/topology/aliases', { method: 'PUT', body: { ip, target } })
  }

  const ipIndex = computed(() => {
    const m = new Map<string, Resolved>()
    // VMs first, so a daemon running inside a VM can override with the more specific node entry.
    for (const [host, list] of Object.entries(state.vms)) {
      for (const vm of list || []) {
        const guest = vm.guestNode ? state.nodes[vm.guestNode] : null
        for (const ip of vm.ips || []) {
          const addr = String(ip.addr).split('/')[0]!
          m.set(addr, guest
            ? { kind: 'node', name: `${guest.name} · VM ${vm.name}`, nodeId: guest.id, hostId: host, vmUuid: vm.uuid, online: guest.online && vm.state === 'running', to: `/nodes/${guest.id}` }
            : { kind: 'vm', name: `VM ${vm.name}`, hostId: host, vmUuid: vm.uuid, online: vm.state === 'running', to: `/nodes/${host}/vms/${vm.uuid}` })
        }
      }
    }
    for (const n of Object.values(state.nodes)) {
      for (const i of state.telemetry[n.id]?.net || []) {
        if (i.kind === 'loopback') continue
        for (const a of i.addrs || []) {
          const vm = n.boundTo
          m.set(String(a.addr), { kind: 'node', name: vm ? `${n.name} · VM ${vm.vmName}` : n.name, nodeId: n.id, hostId: vm?.host, vmUuid: vm?.uuid, online: n.online, to: `/nodes/${n.id}` })
        }
      }
    }
    return m
  })

  function resolve(host: string, viaNode?: string): Resolved {
    if (/^(localhost|127\.\d+\.\d+\.\d+|::1)$/.test(host)) {
      const n = viaNode ? state.nodes[viaNode] : null
      return { kind: 'local', name: n ? `${n.name} (local)` : 'this server', nodeId: viaNode, online: !!n?.online, to: viaNode ? `/nodes/${viaNode}` : null }
    }
    const a = aliases.value[host]
    const manual = a ? fromAlias(a) : null
    return manual || ipIndex.value.get(host) || { kind: 'unknown', name: host, online: false, to: null }
  }

  async function loadCaddy(nodeId: string, force = false) {
    const cur = caddyIndex[nodeId]
    if (!force && cur && Date.now() - cur.at < 60_000) return cur.parsed
    try {
      const r = await rpc(nodeId, 'caddy.config')
      caddyIndex[nodeId] = { at: Date.now(), parsed: parseCaddyfile(r.text) }
    } catch (e: any) {
      caddyIndex[nodeId] = { at: Date.now(), parsed: null, error: e.message }
    }
    return caddyIndex[nodeId]!.parsed
  }

  function setCaddy(nodeId: string, text: string) {
    caddyIndex[nodeId] = { at: Date.now(), parsed: parseCaddyfile(text) }
  }

  /** Every enabled route on every Caddy node, with its resolved target. */
  const routes = computed(() => {
    const out: { caddyNode: string; kind: 'site' | 'l4'; label: string; target: string; port: string; resolved: Resolved }[] = []
    for (const [nodeId, entry] of Object.entries(caddyIndex)) {
      const p = entry.parsed
      if (!p) continue
      for (const s of p.sites) {
        if (s.effectivelyDisabled) continue
        const sm = siteSummary(s)
        for (const u of sm.upstreams) {
          const t = parseTarget(u)
          out.push({ caddyNode: nodeId, kind: 'site', label: sm.domains.join(' '), target: u, port: t.port, resolved: resolve(t.host, nodeId) })
        }
      }
      for (const l of p.listeners) {
        if (l.effectivelyDisabled) continue
        const f = listenerToForm(l)
        for (const u of f.upstreams) {
          const t = parseTarget(u)
          out.push({ caddyNode: nodeId, kind: 'l4', label: `${f.proto}/${f.port}`, target: u, port: t.port, resolved: resolve(t.host, nodeId) })
        }
      }
    }
    return out
  })

  /** Loads configs from every online node that runs Caddy (cached for a minute). */
  async function loadAllCaddy() {
    const ids = Object.values(state.nodes).filter((n) => n.online && n.capabilities?.caddy).map((n) => n.id)
    await Promise.all(ids.map((id) => loadCaddy(id)))
  }

  return { resolve, assign, aliases, ipIndex, loadCaddy, setCaddy, loadAllCaddy, routes, caddyIndex }
}
