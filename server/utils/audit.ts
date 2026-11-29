import type { H3Event } from 'h3'

const SECRET_KEYS = /pass|secret|token|key|code/i

function scrub(v: unknown, depth = 0): unknown {
  if (depth > 4) return '…'
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => scrub(x, depth + 1))
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {}
    for (const [k, val] of Object.entries(v)) o[k] = SECRET_KEYS.test(k) && k !== 'keys' ? '[redacted]' : scrub(val, depth + 1)
    return o
  }
  if (typeof v === 'string' && v.length > 300) return v.slice(0, 300) + '…'
  return v
}

export function audit(ip: string | null, action: string, target?: string | null, detail?: unknown, ok = true) {
  try {
    db.prepare('INSERT INTO audit (ts, ip, action, target, detail, ok) VALUES (?, ?, ?, ?, ?, ?)').run(
      Date.now(), ip, action, target ?? null, detail === undefined ? null : JSON.stringify(scrub(detail)), ok ? 1 : 0,
    )
  } catch (e) {
    console.error('[audit] write failed', e)
  }
}

export function auditEvent(event: H3Event, action: string, target?: string | null, detail?: unknown, ok = true) {
  audit(clientIp(event), action, target, detail, ok)
}

// Keep a year of audit history.
setInterval(() => {
  try { db.prepare('DELETE FROM audit WHERE ts < ?').run(Date.now() - 365 * 86400_000) } catch {}
}, 6 * 3600_000).unref()
