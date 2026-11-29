export interface NodeRow {
  id: string; name: string; public_key: string; enrolled_at: number; last_seen: number | null; last_ip: string | null
  revoked: number; host_info: string | null; bind_mode: 'auto' | 'manual' | 'none'; bound_host: string | null; bound_vm: string | null
  tags: string; notes: string; sort: number
}

export interface Binding { host: string; uuid: string; vmName: string; mode: 'auto' | 'manual'; via: 'uuid' | 'mac' | 'manual' }

const LIVE_POINTS = 450 // ~15 min at 2 s

interface MinuteAcc { minute: number; n: number; cpu: number; mem: number; memUsed: number; swap: number; load: number; rx: number; tx: number; dr: number; dw: number; temp: number; ifaces: Map<string, { n: number; rx: number; tx: number }> }

function maxTemp(temps: any[] | undefined): number | null {
  if (!Array.isArray(temps) || temps.length === 0) return null
  // Prefer CPU package sensors; otherwise the hottest reading.
  const cpu = temps.filter((t) => /k10temp|coretemp|zenpower|cpu_thermal|acpitz/i.test(t.chip) && /tctl|tdie|package|cpu|temp1/i.test(t.label))
  const list = (cpu.length ? cpu : temps).map((t) => Number(t.c)).filter((c) => c > 0 && c < 150)
  return list.length ? Math.max(...list) : null
}

function sumNet(net: any[] | undefined) {
  let rx = 0, tx = 0
  for (const i of net || []) {
    if (i.kind === 'loopback' || i.kind === 'veth' || i.kind === 'bridge' || i.master) continue
    rx += Number(i.rxRate) || 0
    tx += Number(i.txRate) || 0
  }
  return { rx, tx }
}

class NodeState {
  telemetry = new Map<string, any>()
  liveSeries = new Map<string, any[]>()
  vms = new Map<string, any[]>()
  vmErrors = new Map<string, string | undefined>()
  private acc = new Map<string, MinuteAcc>()
  private vmAcc = new Map<string, { minute: number; host: string; uuid: string; n: number; cpu: number; mem: number; rx: number; tx: number; dr: number; dw: number }>()
  private bindingsCache: { at: number; byGuest: Map<string, Binding>; byVm: Map<string, string> } | null = null

  rows(): NodeRow[] {
    return db.prepare('SELECT * FROM nodes ORDER BY sort, name').all() as unknown as NodeRow[]
  }

  row(id: string): NodeRow | undefined {
    return db.prepare('SELECT * FROM nodes WHERE id = ?').get(id) as unknown as NodeRow | undefined
  }

  requireRow(id: string): NodeRow {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw createError({ statusCode: 400, statusMessage: 'Invalid node id' })
    const r = this.row(id)
    if (!r) throw createError({ statusCode: 404, statusMessage: 'Node not found' })
    return r
  }

  hostInfo(id: string): any {
    const r = this.row(id)
    try { return r?.host_info ? JSON.parse(r.host_info) : null } catch { return null }
  }

  onConnect(id: string, ip: string) {
    db.prepare('UPDATE nodes SET last_seen = ?, last_ip = ? WHERE id = ?').run(Date.now(), ip, id)
    this.invalidateBindings()
    live.broadcast({ t: 'node', node: this.summary(id) })
    notifier.nodeState(id, true)
  }

  onDisconnect(id: string) {
    db.prepare('UPDATE nodes SET last_seen = ? WHERE id = ?').run(Date.now(), id)
    live.broadcast({ t: 'node', node: this.summary(id) })
    notifier.nodeState(id, false)
  }

  ingestHost(id: string, info: any) {
    if (!info || typeof info !== 'object') return
    const json = JSON.stringify(info).slice(0, 200_000)
    db.prepare('UPDATE nodes SET host_info = ? WHERE id = ?').run(json, id)
    // A node still named after its enrollment default takes its hostname.
    const r = this.row(id)
    if (r && r.name.startsWith('node-') && typeof info.hostname === 'string' && info.hostname) {
      db.prepare('UPDATE nodes SET name = ? WHERE id = ?').run(String(info.hostname).slice(0, 64), id)
    }
    this.invalidateBindings()
    live.broadcast({ t: 'node', node: this.summary(id) })
  }

  ingestTelemetry(id: string, d: any) {
    if (!d || typeof d !== 'object') return
    const now = Date.now()
    d.ts = now
    this.telemetry.set(id, d)

    const net = sumNet(d.net)
    const diskR = (d.diskIo || []).reduce((a: number, x: any) => a + (Number(x.read) || 0), 0)
    const diskW = (d.diskIo || []).reduce((a: number, x: any) => a + (Number(x.write) || 0), 0)
    const temp = maxTemp(d.temps)
    const point = { ts: now, cpu: d.cpu ?? 0, mem: d.mem?.percent ?? 0, memUsed: d.mem?.used ?? 0, swap: d.mem?.swapUsed ?? 0, load: d.load?.[0] ?? 0, rx: net.rx, tx: net.tx, dr: diskR, dw: diskW, temp }
    let series = this.liveSeries.get(id)
    if (!series) this.liveSeries.set(id, (series = []))
    series.push(point)
    if (series.length > LIVE_POINTS) series.splice(0, series.length - LIVE_POINTS)

    this.accumulate(id, point, d.net || [])
    db.prepare('UPDATE nodes SET last_seen = ? WHERE id = ?').run(now, id)
    live.broadcast({ t: 'telemetry', node: id, d, point })
    notifier.telemetry(id, d)
  }

  ingestVms(id: string, list: any[], error?: string) {
    const prev = this.vms.get(id) || []
    this.vms.set(id, list)
    this.vmErrors.set(id, error)
    const minute = Math.floor(Date.now() / 60_000) * 60_000
    for (const vm of list) {
      if (vm.state !== 'running') continue
      const key = `${id}|${vm.uuid}`
      let a = this.vmAcc.get(key)
      if (a && a.minute !== minute) {
        this.flushVm(a)
        a = undefined
      }
      if (!a) this.vmAcc.set(key, (a = { minute, host: id, uuid: vm.uuid, n: 0, cpu: 0, mem: 0, rx: 0, tx: 0, dr: 0, dw: 0 }))
      a.n++; a.cpu += vm.cpu || 0; a.mem += vm.memoryUsed || 0; a.rx += vm.rxRate || 0; a.tx += vm.txRate || 0; a.dr += vm.diskReadRate || 0; a.dw += vm.diskWriteRate || 0
    }
    // VM state changes (crash, stop) can trigger notifications.
    for (const vm of list) {
      const before = prev.find((p) => p.uuid === vm.uuid)
      if (before && before.state !== vm.state) notifier.vmState(id, vm, before.state)
    }
    const changedSet = prev.length !== list.length || prev.some((p, i) => p.uuid !== list[i]?.uuid)
    if (changedSet) this.invalidateBindings()
    live.broadcast({ t: 'vms', node: id, d: list, e: error })
  }

  private flushVm(a: { minute: number; host: string; uuid: string; n: number; cpu: number; mem: number; rx: number; tx: number; dr: number; dw: number }) {
    if (a.n === 0) return
    db.prepare('INSERT OR REPLACE INTO vm_metrics (host, uuid, ts, cpu, mem, rx, tx, dr, dw) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      a.host, a.uuid, a.minute, a.cpu / a.n, Math.round(a.mem / a.n), Math.round(a.rx / a.n), Math.round(a.tx / a.n), Math.round(a.dr / a.n), Math.round(a.dw / a.n))
  }

  private accumulate(id: string, p: any, ifaces: any[]) {
    const minute = Math.floor(p.ts / 60_000) * 60_000
    let a = this.acc.get(id)
    if (a && a.minute !== minute) {
      this.flush(id, a)
      a = undefined
    }
    if (!a) this.acc.set(id, (a = { minute, n: 0, cpu: 0, mem: 0, memUsed: 0, swap: 0, load: 0, rx: 0, tx: 0, dr: 0, dw: 0, temp: 0, ifaces: new Map() }))
    a.n++
    a.cpu += p.cpu; a.mem += p.mem; a.memUsed += p.memUsed; a.swap += p.swap; a.load += p.load
    a.rx += p.rx; a.tx += p.tx; a.dr += p.dr; a.dw += p.dw; a.temp = Math.max(a.temp, p.temp ?? 0)
    for (const i of ifaces) {
      if (i.kind === 'loopback') continue
      let x = a.ifaces.get(i.name)
      if (!x) a.ifaces.set(i.name, (x = { n: 0, rx: 0, tx: 0 }))
      x.n++; x.rx += Number(i.rxRate) || 0; x.tx += Number(i.txRate) || 0
    }
  }

  private flush(id: string, a: MinuteAcc) {
    if (a.n === 0) return
    tx(() => {
      db.prepare('INSERT OR REPLACE INTO metrics (node, ts, cpu, mem, mem_used, swap_used, load1, rx, tx, dr, dw, temp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        id, a.minute, a.cpu / a.n, a.mem / a.n, Math.round(a.memUsed / a.n), Math.round(a.swap / a.n), a.load / a.n,
        Math.round(a.rx / a.n), Math.round(a.tx / a.n), Math.round(a.dr / a.n), Math.round(a.dw / a.n), a.temp || null)
      const ins = db.prepare('INSERT OR REPLACE INTO iface_metrics (node, iface, ts, rx, tx) VALUES (?, ?, ?, ?, ?)')
      for (const [name, x] of a.ifaces) ins.run(id, name, a.minute, Math.round(x.rx / x.n), Math.round(x.tx / x.n))
    })
  }

  /** Writes minute buckets that are complete even if their node went quiet. */
  flushStale() {
    const minute = Math.floor(Date.now() / 60_000) * 60_000
    for (const [id, a] of this.acc) if (a.minute < minute) { this.flush(id, a); this.acc.delete(id) }
    for (const [k, a] of this.vmAcc) if (a.minute < minute) { this.flushVm(a); this.vmAcc.delete(k) }
  }

  flushAll() {
    for (const [id, a] of this.acc) this.flush(id, a)
    for (const [, a] of this.vmAcc) this.flushVm(a)
    this.acc.clear()
    this.vmAcc.clear()
  }

  // ---------------- VM ↔ daemon binding ----------------

  invalidateBindings() {
    this.bindingsCache = null
  }

  /**
   * A daemon running inside a VM reports its SMBIOS UUID, which libvirt sets to the domain UUID.
   * When it matches a VM on another node, the two are shown as one machine. MAC addresses are the
   * fallback for guests whose UUID was overridden. Manual bindings win; bind_mode 'none' opts out.
   */
  bindings() {
    if (this.bindingsCache && Date.now() - this.bindingsCache.at < 5000) return this.bindingsCache
    const byUuid = new Map<string, { host: string; vm: any }>()
    const byMac = new Map<string, { host: string; vm: any }>()
    for (const [host, list] of this.vms) {
      for (const vm of list) {
        if (vm.uuid) byUuid.set(String(vm.uuid).toLowerCase(), { host, vm })
        for (const mac of vm.macs || []) if (mac) byMac.set(String(mac).toLowerCase(), { host, vm })
      }
    }
    const byGuest = new Map<string, Binding>()
    const byVm = new Map<string, string>()
    for (const r of this.rows()) {
      if (r.revoked || r.bind_mode === 'none') continue
      if (r.bind_mode === 'manual' && r.bound_host && r.bound_vm) {
        const vm = this.vms.get(r.bound_host)?.find((v) => v.uuid === r.bound_vm)
        byGuest.set(r.id, { host: r.bound_host, uuid: r.bound_vm, vmName: vm?.name || r.bound_vm, mode: 'manual', via: 'manual' })
        byVm.set(`${r.bound_host}|${r.bound_vm}`, r.id)
        continue
      }
      let info: any = null
      try { info = r.host_info ? JSON.parse(r.host_info) : null } catch {}
      const ident = info?.identity
      if (!ident) continue
      let hit = ident.productUuid ? byUuid.get(String(ident.productUuid).toLowerCase()) : undefined
      let via: Binding['via'] = 'uuid'
      if (!hit || hit.host === r.id) {
        hit = undefined
        for (const mac of ident.macs || []) {
          const m = byMac.get(String(mac).toLowerCase())
          if (m && m.host !== r.id) { hit = m; via = 'mac'; break }
        }
      }
      if (!hit || hit.host === r.id) continue
      byGuest.set(r.id, { host: hit.host, uuid: hit.vm.uuid, vmName: hit.vm.name, mode: 'auto', via })
      byVm.set(`${hit.host}|${hit.vm.uuid}`, r.id)
    }
    this.bindingsCache = { at: Date.now(), byGuest, byVm }
    return this.bindingsCache
  }

  // ---------------- Summaries ----------------

  summary(id: string) {
    const r = this.row(id)
    if (!r) return null
    return this.summarize(r)
  }

  summarize(r: NodeRow) {
    const t = this.telemetry.get(r.id)
    let info: any = null
    try { info = r.host_info ? JSON.parse(r.host_info) : null } catch {}
    const online = hub.isOnline(r.id)
    const vms = this.vms.get(r.id) || []
    const b = this.bindings()
    const binding = b.byGuest.get(r.id) || null
    const net = t ? sumNet(t.net) : { rx: 0, tx: 0 }
    const rootMount = t?.mounts?.find((m: any) => m.mount === '/') || t?.mounts?.[0]
    let tags: string[] = []
    try { tags = JSON.parse(r.tags) } catch {}
    return {
      id: r.id,
      name: r.name,
      online,
      revoked: !!r.revoked,
      lastSeen: r.last_seen,
      lastIp: r.last_ip,
      enrolledAt: r.enrolled_at,
      tags,
      notes: r.notes,
      sort: r.sort,
      bindMode: r.bind_mode,
      hostname: info?.hostname,
      os: info?.os,
      osId: info?.osId,
      kernel: info?.kernel,
      arch: info?.arch,
      cpuModel: info?.cpuModel,
      cpuThreads: info?.cpuThreads,
      daemonVersion: info?.daemonVersion,
      capabilities: info?.capabilities || {},
      virtualization: info?.identity?.virtualization,
      live: t && online ? {
        cpu: t.cpu, mem: t.mem?.percent, memUsed: t.mem?.used, memTotal: t.mem?.total, load: t.load, uptime: t.uptime,
        rx: net.rx, tx: net.tx, disk: rootMount ? rootMount.percent : null, temp: maxTemp(t.temps), processCount: t.processCount,
      } : null,
      vms: { total: vms.length, running: vms.filter((v) => v.state === 'running').length },
      boundTo: binding,
      guests: vms.map((v) => b.byVm.get(`${r.id}|${v.uuid}`)).filter(Boolean),
    }
  }

  allSummaries() {
    return this.rows().map((r) => this.summarize(r))
  }

  /** VMs of a host, each annotated with the daemon node running inside it (if any). */
  vmsWithGuests(host: string) {
    const b = this.bindings()
    return (this.vms.get(host) || []).map((v) => ({ ...v, guestNode: b.byVm.get(`${host}|${v.uuid}`) || null }))
  }

  // ---------------- History ----------------

  history(id: string, range: string) {
    if (range === 'live') return { range, bucket: 2, points: this.liveSeries.get(id) || [] }
    const spec: Record<string, [number, number]> = { '1h': [3600_000, 60], '6h': [6 * 3600_000, 120], '24h': [86400_000, 300], '7d': [7 * 86400_000, 1800], '30d': [30 * 86400_000, 7200] }
    const [span, bucket] = spec[range] || spec['1h']!
    const since = Date.now() - span
    const rows = db.prepare(`
      SELECT (ts / (? * 1000)) * (? * 1000) AS ts, AVG(cpu) AS cpu, AVG(mem) AS mem, AVG(mem_used) AS memUsed, AVG(swap_used) AS swap,
             AVG(load1) AS load, AVG(rx) AS rx, AVG(tx) AS tx, AVG(dr) AS dr, AVG(dw) AS dw, MAX(temp) AS temp
      FROM metrics WHERE node = ? AND ts >= ? GROUP BY 1 ORDER BY 1`).all(bucket, bucket, id, since)
    return { range, bucket, points: rows }
  }

  ifaceHistory(id: string, iface: string, range: string) {
    const spec: Record<string, [number, number]> = { '1h': [3600_000, 60], '6h': [6 * 3600_000, 120], '24h': [86400_000, 300], '7d': [7 * 86400_000, 1800], '30d': [30 * 86400_000, 7200] }
    const [span, bucket] = spec[range] || spec['1h']!
    return db.prepare(`SELECT (ts / (? * 1000)) * (? * 1000) AS ts, AVG(rx) AS rx, AVG(tx) AS tx FROM iface_metrics
      WHERE node = ? AND iface = ? AND ts >= ? GROUP BY 1 ORDER BY 1`).all(bucket, bucket, id, iface, Date.now() - span)
  }

  vmHistory(host: string, uuid: string, range: string) {
    const spec: Record<string, [number, number]> = { '1h': [3600_000, 60], '6h': [6 * 3600_000, 120], '24h': [86400_000, 300], '7d': [7 * 86400_000, 1800], '30d': [30 * 86400_000, 7200] }
    const [span, bucket] = spec[range] || spec['1h']!
    return db.prepare(`SELECT (ts / (? * 1000)) * (? * 1000) AS ts, AVG(cpu) AS cpu, AVG(mem) AS mem, AVG(rx) AS rx, AVG(tx) AS tx, AVG(dr) AS dr, AVG(dw) AS dw
      FROM vm_metrics WHERE host = ? AND uuid = ? AND ts >= ? GROUP BY 1 ORDER BY 1`).all(bucket, bucket, host, uuid, Date.now() - span)
  }
}

export const nodeState = new NodeState()

setInterval(() => { try { nodeState.flushStale() } catch {} }, 30_000).unref()

// Metric retention: 90 days of minute data for hosts, 30 days for interfaces and VMs.
setInterval(() => {
  try {
    db.prepare('DELETE FROM metrics WHERE ts < ?').run(Date.now() - 90 * 86400_000)
    db.prepare('DELETE FROM iface_metrics WHERE ts < ?').run(Date.now() - 30 * 86400_000)
    db.prepare('DELETE FROM vm_metrics WHERE ts < ?').run(Date.now() - 30 * 86400_000)
  } catch {}
}, 3600_000).unref()
