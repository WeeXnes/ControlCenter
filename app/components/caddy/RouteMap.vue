<script setup lang="ts">
// Internet → Caddy → targets. Each route is a curve from its domain (or L4 port) through Caddy to the
// node or VM that owns the target address. Green: target online. Red: offline. Grey: not a known host.
import type { Resolved } from '~/composables/useTopology'

interface Route { key: string; label: string; kind: 'site' | 'l4'; target: string; port: string; resolved: Resolved; disabled?: boolean }
const props = defineProps<{ routes: Route[]; caddyName: string; stats?: Record<string, { count: number; errors: number }> }>()
const emit = defineEmits<{ select: [key: string]; assign: [host: string] }>()

const el = ref<HTMLElement | null>(null)
const width = ref(900)
let ro: ResizeObserver | null = null
onMounted(() => {
  ro = new ResizeObserver(([e]) => { width.value = Math.max(560, e!.contentRect.width) })
  if (el.value) ro.observe(el.value)
})
onBeforeUnmount(() => ro?.disconnect())

const ROW = 34
const PAD = 16
const left = computed(() => props.routes.map((r, i) => ({ ...r, y: PAD + i * ROW + ROW / 2 })))
// Targets: one row per (resolved host, port), grouped by host.
const targets = computed(() => {
  const groups = new Map<string, { name: string; hostIp: string; resolved: Resolved; ports: Set<string> }>()
  for (const r of props.routes) {
    const k = r.resolved.kind === 'unknown' ? `?${r.resolved.name}` : `${r.resolved.nodeId || ''}|${r.resolved.vmUuid || ''}|${r.resolved.name}`
    if (!groups.has(k)) groups.set(k, { name: r.resolved.name, hostIp: parseTarget(r.target).host, resolved: r.resolved, ports: new Set() })
    groups.get(k)!.ports.add(r.port)
  }
  const rows: { key: string; name: string; hostIp: string; resolved: Resolved; ports: string[]; y: number; h: number }[] = []
  const totalLeft = Math.max(1, props.routes.length) * ROW
  const list = [...groups.entries()].sort((a, b) => Number(a[1].resolved.kind === 'unknown') - Number(b[1].resolved.kind === 'unknown') || a[1].name.localeCompare(b[1].name))
  const gap = 10
  const needed = list.length * (ROW + gap)
  let y = PAD + Math.max(0, (totalLeft - needed) / 2)
  for (const [key, g] of list) {
    rows.push({ key, name: g.name, hostIp: g.hostIp, resolved: g.resolved, ports: [...g.ports], y: y + ROW / 2, h: ROW })
    y += ROW + gap
  }
  return rows
})
const height = computed(() => Math.max(props.routes.length * ROW, targets.value.length ? targets.value[targets.value.length - 1]!.y + ROW / 2 : 0) + PAD * 2)

const colL = computed(() => Math.min(300, width.value * 0.34))
const caddyX = computed(() => colL.value + 60)
const caddyW = 96
const colR = computed(() => width.value - Math.min(280, width.value * 0.3))

function targetRow(r: Route) {
  const k = r.resolved.kind === 'unknown' ? `?${r.resolved.name}` : `${r.resolved.nodeId || ''}|${r.resolved.vmUuid || ''}|${r.resolved.name}`
  return targets.value.find((t) => t.key === k)!
}
function path(r: (typeof left.value)[number]) {
  const t = targetRow(r)
  const x1 = colL.value, y1 = r.y
  const xa = caddyX.value, xb = caddyX.value + caddyW
  const x2 = colR.value, y2 = t.y
  const mid = (xb + x2) / 2
  return `M${x1},${y1} L${xa},${y1} M${xb},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`
}
const tone = (r: Route) => (r.disabled ? 'var(--line-strong)' : r.resolved.kind === 'unknown' ? 'var(--text-3)' : r.resolved.online ? 'var(--success)' : 'var(--danger)')
const hover = ref<string | null>(null)
// Keep the name and the port list from overlapping: ports get at most a third of the pill.
const CH = 7.3
function portText(t: { ports: string[] }) {
  const all = t.ports.map((p) => `:${p}`)
  const max = Math.floor((width.value - colR.value) / 3 / CH)
  let s = ''
  for (let i = 0; i < all.length; i++) {
    const next = s ? `${s} ${all[i]}` : all[i]!
    if (next.length > max) return `${s} +${all.length - i}`
    s = next
  }
  return s
}
function nameChars(t: { ports: string[] }) { return Math.max(8, Math.floor((width.value - colR.value - 40) / CH) - portText(t).length - 2) }
const fit = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const busy = (r: Route) => (props.stats?.[r.key]?.count ?? 0) > 0
</script>

<template>
  <div ref="el" class="map">
    <svg :width="width" :height="height" :viewBox="`0 0 ${width} ${height}`">
      <!-- edges -->
      <g v-for="r in left" :key="'p' + r.key" :class="{ dim: hover && hover !== r.key }">
        <path :d="path(r)" fill="none" :stroke="tone(r)" stroke-width="1.5" :stroke-dasharray="r.kind === 'l4' ? '5 4' : undefined" opacity="0.55" />
        <path v-if="!r.disabled && r.resolved.online && busy(r)" :d="path(r)" fill="none" :stroke="tone(r)" stroke-width="2" class="flow" />
      </g>
      <!-- caddy -->
      <rect :x="caddyX" :y="PAD - 4" :width="caddyW" :height="height - PAD * 2 + 8" rx="12" class="caddy" />
      <text :x="caddyX + caddyW / 2" :y="height / 2 - 6" text-anchor="middle" class="caddy-t">Caddy</text>
      <text :x="caddyX + caddyW / 2" :y="height / 2 + 10" text-anchor="middle" class="caddy-s">{{ caddyName }}</text>
      <!-- left: routes -->
      <g v-for="r in left" :key="'l' + r.key" class="row clickable" :class="{ dim: hover && hover !== r.key, off: r.disabled }" @mouseenter="hover = r.key" @mouseleave="hover = null" @click="emit('select', r.key)">
        <rect x="0" :y="r.y - ROW / 2 + 3" :width="colL" :height="ROW - 6" rx="8" class="pill" />
        <circle cx="14" :cy="r.y" r="3.5" :fill="r.kind === 'l4' ? 'var(--c-mem)' : 'var(--c-cpu)'" />
        <text x="26" :y="r.y + 4" class="lbl">{{ r.label.length > 34 ? r.label.slice(0, 33) + '…' : r.label }}</text>
        <text v-if="stats?.[r.key]" :x="colL - 10" :y="r.y + 4" text-anchor="end" class="num-t" :fill="stats[r.key]!.errors ? 'var(--warning)' : 'var(--text-3)'">{{ stats[r.key]!.count }}</text>
      </g>
      <!-- right: targets -->
      <g v-for="t in targets" :key="'t' + t.key" class="row" :class="{ clickable: t.resolved.kind === 'unknown' || t.resolved.manual }" @click="(t.resolved.kind === 'unknown' || t.resolved.manual) && emit('assign', t.hostIp)">
        <rect :x="colR" :y="t.y - ROW / 2 + 3" :width="width - colR" :height="ROW - 6" rx="8" class="pill" />
        <circle :cx="colR + 14" :cy="t.y" r="3.5" :fill="t.resolved.kind === 'unknown' ? 'var(--text-3)' : t.resolved.online ? 'var(--success)' : 'var(--danger)'" />
        <text :x="colR + 26" :y="t.y + 4" class="lbl">{{ fit(t.name + (t.resolved.kind === 'unknown' ? '  (assign…)' : ''), nameChars(t)) }}</text>
        <text :x="width - 10" :y="t.y + 4" text-anchor="end" class="num-t">{{ portText(t) }}</text>
      </g>
    </svg>
    <div v-if="!routes.length" class="empty">No routes.</div>
  </div>
</template>

<style scoped>
.map { width: 100%; overflow-x: auto; }
svg { display: block; }
.caddy { fill: var(--surface-2); stroke: var(--line-strong); }
.caddy-t { fill: var(--text); font-size: 13px; font-weight: 500; }
.caddy-s { fill: var(--text-3); font-size: 10.5px; font-family: var(--mono); }
.pill { fill: var(--surface); stroke: var(--line); }
.row { cursor: pointer; transition: opacity 150ms; }
.row:not(.clickable) { cursor: default; }
.row:hover .pill { stroke: var(--text-3); }
.lbl { fill: var(--text); font-size: 12px; font-family: var(--mono); }
.num-t { fill: var(--text-3); font-size: 11px; font-family: var(--mono); }
.off .lbl { fill: var(--text-3); text-decoration: line-through; }
.dim { opacity: 0.25; }
.flow { stroke-dasharray: 3 14; animation: flow 1.2s linear infinite; }
@keyframes flow { to { stroke-dashoffset: -17; } }
</style>
