import crypto from 'node:crypto'

export interface NotifyRule {
  id: string
  name: string
  enabled: boolean
  target: string // 'all' or a node id
  trigger: 'offline' | 'online' | 'cpu' | 'mem' | 'disk' | 'temp' | 'vm_stopped' | 'vm_crashed'
  threshold?: number // percent or °C
  forMinutes?: number // the condition must hold this long
  cooldownMinutes: number
}

export interface NotifySettings { webhookUrl: string; enabled: boolean }

const WEBHOOK_RX = /^https:\/\/(discord\.com|discordapp\.com|canary\.discord\.com|ptb\.discord\.com)\/api\/webhooks\/\d+\/[\w-]+$/

export function validateWebhook(url: unknown): string {
  if (url === '' || url === undefined || url === null) return ''
  if (typeof url !== 'string' || !WEBHOOK_RX.test(url.trim())) throw createError({ statusCode: 400, statusMessage: 'Only Discord webhook URLs are allowed' })
  return url.trim()
}

const COLORS = { danger: 0xf87171, success: 0x4ade80, warning: 0xfbbf24 }

class Notifier {
  private lastFired = new Map<string, number>()
  private conditionSince = new Map<string, number>()
  private offlineTimers = new Map<string, NodeJS.Timeout>()

  settings(): NotifySettings {
    return kvGet<NotifySettings>('notify_settings', { webhookUrl: '', enabled: false })!
  }

  saveSettings(s: Partial<NotifySettings>) {
    const cur = this.settings()
    kvSet('notify_settings', { webhookUrl: s.webhookUrl !== undefined ? validateWebhook(s.webhookUrl) : cur.webhookUrl, enabled: s.enabled ?? cur.enabled })
  }

  rules(): NotifyRule[] {
    return (db.prepare('SELECT data FROM notify_rules').all() as any[]).map((r) => JSON.parse(r.data))
  }

  saveRule(input: any): NotifyRule {
    const triggers = ['offline', 'online', 'cpu', 'mem', 'disk', 'temp', 'vm_stopped', 'vm_crashed']
    if (!triggers.includes(input.trigger)) throw createError({ statusCode: 400, statusMessage: 'Unknown trigger' })
    const rule: NotifyRule = {
      id: typeof input.id === 'string' && /^[0-9a-f-]{36}$/.test(input.id) ? input.id : crypto.randomUUID(),
      name: String(input.name || input.trigger).slice(0, 80),
      enabled: input.enabled !== false,
      target: input.target === 'all' || !input.target ? 'all' : nodeState.requireRow(String(input.target)).id,
      trigger: input.trigger,
      threshold: input.threshold !== undefined ? Math.min(200, Math.max(1, Number(input.threshold) || 90)) : undefined,
      forMinutes: Math.min(1440, Math.max(0, Number(input.forMinutes) || 0)),
      cooldownMinutes: Math.min(10080, Math.max(1, Number(input.cooldownMinutes) || 15)),
    }
    db.prepare('INSERT INTO notify_rules (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').run(rule.id, JSON.stringify(rule))
    return rule
  }

  deleteRule(id: string) {
    db.prepare('DELETE FROM notify_rules WHERE id = ?').run(id)
  }

  private matching(nodeId: string, trigger: NotifyRule['trigger']) {
    return this.rules().filter((r) => r.enabled && r.trigger === trigger && (r.target === 'all' || r.target === nodeId))
  }

  private fire(rule: NotifyRule, key: string, title: string, description: string, color: number) {
    const now = Date.now()
    const last = this.lastFired.get(key) || 0
    if (now - last < rule.cooldownMinutes * 60_000) return
    this.lastFired.set(key, now)
    this.send(title, description, color).catch((e) => console.warn('[notify]', e.message))
  }

  async send(title: string, description: string, color = COLORS.warning) {
    const s = this.settings()
    if (!s.enabled || !s.webhookUrl) return
    const res = await fetch(s.webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'ControlCenter', embeds: [{ title, description, color, timestamp: new Date().toISOString() }] }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`Discord answered ${res.status}`)
  }

  nodeState(nodeId: string, online: boolean) {
    const name = nodeState.row(nodeId)?.name || nodeId
    if (online) {
      const t = this.offlineTimers.get(nodeId)
      if (t) { clearTimeout(t); this.offlineTimers.delete(nodeId); return } // a quick reconnect isn't news
      for (const r of this.matching(nodeId, 'online')) this.fire(r, `${r.id}|${nodeId}|on`, `${name} is online`, 'The daemon connected.', COLORS.success)
      return
    }
    // Short drops (daemon restart, network blip) don't page anyone.
    this.offlineTimers.set(nodeId, setTimeout(() => {
      this.offlineTimers.delete(nodeId)
      if (hub.isOnline(nodeId)) return
      for (const r of this.matching(nodeId, 'offline')) this.fire(r, `${r.id}|${nodeId}|off`, `${name} is offline`, 'The daemon has been disconnected for over a minute.', COLORS.danger)
    }, 60_000))
  }

  telemetry(nodeId: string, d: any) {
    const name = nodeState.row(nodeId)?.name || nodeId
    const checks: [NotifyRule['trigger'], number | null, string][] = [
      ['cpu', d.cpu ?? null, 'CPU'],
      ['mem', d.mem?.percent ?? null, 'Memory'],
      ['disk', Math.max(0, ...(d.mounts || []).map((m: any) => m.percent || 0)), 'Disk'],
      ['temp', Math.max(0, ...(d.temps || []).map((t: any) => t.c || 0)), 'Temperature'],
    ]
    for (const [trigger, value, label] of checks) {
      for (const r of this.matching(nodeId, trigger)) {
        const key = `${r.id}|${nodeId}`
        const over = value !== null && value >= (r.threshold ?? 90)
        if (!over) { this.conditionSince.delete(key); continue }
        const since = this.conditionSince.get(key) ?? Date.now()
        this.conditionSince.set(key, since)
        if (Date.now() - since < (r.forMinutes || 0) * 60_000) continue
        const unit = trigger === 'temp' ? '°C' : '%'
        this.fire(r, key, `${label} high on ${name}`, `${label} is at ${Math.round(value!)}${unit} (threshold ${r.threshold}${unit}).`, COLORS.warning)
      }
    }
  }

  vmState(hostId: string, vm: any, before: string) {
    const host = nodeState.row(hostId)?.name || hostId
    if (vm.state === 'crashed') for (const r of this.matching(hostId, 'vm_crashed')) this.fire(r, `${r.id}|${vm.uuid}|crash`, `VM ${vm.name} crashed`, `On ${host}.`, COLORS.danger)
    if (vm.state === 'shutoff' && before === 'running') for (const r of this.matching(hostId, 'vm_stopped')) this.fire(r, `${r.id}|${vm.uuid}|stop`, `VM ${vm.name} stopped`, `On ${host}.`, COLORS.warning)
  }
}

export const notifier = new Notifier()
