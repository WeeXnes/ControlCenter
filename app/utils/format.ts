const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']

export function bytes(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–'
  if (n < 1024) return `${Math.round(n)} B`
  let i = 0
  let v = n
  while (v >= 1024 && i < UNITS.length - 1) { v /= 1024; i++ }
  return `${v.toFixed(v >= 100 ? 0 : digits)} ${UNITS[i]}`
}

/** Splits a byte value into number and unit so the unit can be styled smaller. */
export function bytesParts(n: number | null | undefined, digits = 1): [string, string] {
  const s = bytes(n, digits)
  const i = s.lastIndexOf(' ')
  return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)]
}

export function rate(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–'
  const bits = n * 8
  if (bits < 1000) return `${Math.round(bits)} bit/s`
  const u = ['kbit/s', 'Mbit/s', 'Gbit/s', 'Tbit/s']
  let v = bits / 1000
  let i = 0
  while (v >= 1000 && i < u.length - 1) { v /= 1000; i++ }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${u[i]}`
}

export function rateParts(n: number | null | undefined): [string, string] {
  const s = rate(n)
  const i = s.lastIndexOf(' ')
  return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)]
}

export function byteRate(n: number | null | undefined): string {
  if (n === null || n === undefined) return '–'
  return `${bytes(n)}/s`
}

export function pct(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–'
  return `${n.toFixed(digits)}%`
}

export function duration(seconds: number | null | undefined): string {
  if (!seconds && seconds !== 0) return '–'
  const s = Math.floor(seconds)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m`
  return `${s}s`
}

export function ago(ts: number | null | undefined): string {
  if (!ts) return 'never'
  const diff = (Date.now() - ts) / 1000
  if (diff < 5) return 'just now'
  if (diff < 60) return `${Math.floor(diff)}s ago`
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  return `${Math.floor(diff / 86400)}d ago`
}

export function dateTime(ts: number | null | undefined): string {
  if (!ts) return '–'
  return new Date(ts).toLocaleString(undefined, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function timeOnly(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

/** Threshold colours for usage values. */
export function usageColor(p: number | null | undefined, base = 'var(--c-cpu)'): string {
  if (p === null || p === undefined) return 'var(--text-3)'
  if (p >= 90) return 'var(--danger)'
  if (p >= 75) return 'var(--warning)'
  return base
}

export function vmStateTone(state: string): 'ok' | 'warn' | 'bad' | 'off' | 'info' {
  switch (state) {
    case 'running': return 'ok'
    case 'paused': case 'pmsuspended': case 'blocked': return 'warn'
    case 'crashed': return 'bad'
    case 'shutdown': return 'info'
    default: return 'off'
  }
}

export function vmStateLabel(state: string): string {
  return ({ running: 'Running', paused: 'Paused', shutoff: 'Shut off', shutdown: 'Shutting down', crashed: 'Crashed', pmsuspended: 'Suspended', blocked: 'Blocked' } as Record<string, string>)[state] || state
}

export function osIcon(osId?: string): string {
  return osId || 'linux'
}
