<script setup lang="ts">
// Multi-series time chart: coloured lines over a light area, animated draw-in, hover crosshair.
interface Series { key: string; label: string; color: string; area?: boolean }
const props = withDefaults(defineProps<{
  points: any[]
  series: Series[]
  height?: number
  max?: number
  min?: number
  format?: (v: number) => string
  animateKey?: string | number
  legend?: boolean
  stacked?: boolean
}>(), { height: 180, legend: true, format: (v: number) => v.toFixed(0) })

const el = ref<HTMLElement | null>(null)
const width = ref(600)
let ro: ResizeObserver | null = null
onMounted(() => {
  ro = new ResizeObserver(([e]) => { width.value = Math.max(120, e!.contentRect.width) })
  if (el.value) ro.observe(el.value)
})
onBeforeUnmount(() => ro?.disconnect())

const PAD = { l: 44, r: 8, t: 10, b: 22 }
const plotW = computed(() => width.value - PAD.l - PAD.r)
const plotH = computed(() => props.height - PAD.t - PAD.b)

const pts = computed(() => props.points.filter((p) => p && Number.isFinite(p.ts)))
const t0 = computed(() => pts.value[0]?.ts ?? 0)
const t1 = computed(() => pts.value[pts.value.length - 1]?.ts ?? 1)
const yMax = computed(() => {
  if (props.max !== undefined) return props.max
  let m = 0
  for (const p of pts.value) for (const s of props.series) m = Math.max(m, Number(p[s.key]) || 0)
  if (m <= 0) return 1
  // Round up to a "nice" value.
  const mag = Math.pow(10, Math.floor(Math.log10(m)))
  const n = m / mag
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag
})
const yMin = computed(() => props.min ?? 0)

const x = (ts: number) => PAD.l + (t1.value === t0.value ? plotW.value : ((ts - t0.value) / (t1.value - t0.value)) * plotW.value)
const y = (v: number) => PAD.t + plotH.value - ((Math.min(Math.max(v, yMin.value), yMax.value) - yMin.value) / (yMax.value - yMin.value || 1)) * plotH.value

const paths = computed(() => props.series.map((s) => {
  const list = pts.value.filter((p) => p[s.key] !== null && p[s.key] !== undefined)
  const showArea = s.area !== false
  if (list.length < 2) return { ...s, showArea, line: '', fill: '', len: 0 }
  let line = ''
  let len = 0
  let px = 0, py = 0
  list.forEach((p, i) => {
    const X = x(p.ts), Y = y(Number(p[s.key]))
    line += `${i ? 'L' : 'M'}${X.toFixed(1)},${Y.toFixed(1)}`
    if (i) len += Math.hypot(X - px, Y - py)
    px = X; py = Y
  })
  const base = y(yMin.value)
  const area = `${line}L${x(list[list.length - 1]!.ts).toFixed(1)},${base}L${x(list[0]!.ts).toFixed(1)},${base}Z`
  return { ...s, showArea, line, fill: area, len: Math.ceil(len) + 10 }
}))

const ticks = computed(() => [0, 0.5, 1].map((k) => yMin.value + (yMax.value - yMin.value) * k))
const xTicks = computed(() => {
  if (pts.value.length < 2) return []
  const span = t1.value - t0.value
  const n = Math.max(2, Math.min(6, Math.floor(plotW.value / 110)))
  return Array.from({ length: n }, (_, i) => t0.value + (span * i) / (n - 1)).map((ts) => ({
    ts,
    label: span > 2 * 86400_000
      ? new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      : new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', ...(span < 900_000 ? { second: '2-digit' } : {}) }),
  }))
})

// Re-run the draw animation when the dataset is swapped (range change), not on every live tick.
const drawKey = ref(0)
watch(() => props.animateKey, () => drawKey.value++)

const hover = ref<{ i: number; left: number } | null>(null)
function onMove(e: MouseEvent) {
  if (!pts.value.length || !el.value) return
  const rect = el.value.getBoundingClientRect()
  const mx = e.clientX - rect.left
  let best = 0, bd = Infinity
  pts.value.forEach((p, i) => { const d = Math.abs(x(p.ts) - mx); if (d < bd) { bd = d; best = i } })
  hover.value = { i: best, left: x(pts.value[best]!.ts) }
}
const hp = computed(() => (hover.value ? pts.value[hover.value.i] : null))
</script>

<template>
  <div class="stack" style="--gap: 10px">
    <div v-if="legend" class="chart-legend">
      <span v-for="s in series" :key="s.key"><i class="legend-dot" :style="{ background: s.color }" />{{ s.label }}</span>
    </div>
    <div ref="el" class="chart" :style="{ height: `${height}px` }" @mousemove="onMove" @mouseleave="hover = null">
      <svg :width="width" :height="height" :viewBox="`0 0 ${width} ${height}`">
        <g>
          <line v-for="t in ticks" :key="t" class="grid-line" :x1="PAD.l" :x2="width - PAD.r" :y1="y(t)" :y2="y(t)" />
          <text v-for="t in ticks" :key="'l' + t" class="axis" :x="PAD.l - 8" :y="y(t) + 3" text-anchor="end">{{ format(t) }}</text>
          <text v-for="t in xTicks" :key="t.ts" class="axis" :x="x(t.ts)" :y="height - 6" :text-anchor="t.ts === t0 ? 'start' : t.ts === t1 ? 'end' : 'middle'">{{ t.label }}</text>
        </g>
        <g :key="drawKey">
          <template v-for="p in paths" :key="p.key">
            <path v-if="p.showArea && p.fill" :d="p.fill" :fill="p.color" class="series-area fade-in" />
            <path :d="p.line" :stroke="p.color" class="series-line draw" :style="{ '--len': p.len }" />
          </template>
        </g>
        <g v-if="hover && hp">
          <line class="crosshair" :x1="hover.left" :x2="hover.left" :y1="PAD.t" :y2="PAD.t + plotH" />
          <circle v-for="s in series" :key="s.key" :cx="hover.left" :cy="y(Number(hp[s.key]) || 0)" r="3.5" :fill="s.color" stroke="var(--bg)" stroke-width="1.5" />
        </g>
      </svg>
      <div v-if="hover && hp" class="chart-tip" :style="{ left: `${Math.min(Math.max(hover.left, 90), width - 90)}px`, top: `${PAD.t + 4}px` }">
        <div class="micro" style="margin-bottom: 4px">{{ new Date(hp.ts).toLocaleString() }}</div>
        <div v-for="s in series" :key="s.key" class="row" style="--gap: 8px; justify-content: space-between">
          <span class="row" style="--gap: 6px"><i class="legend-dot" :style="{ background: s.color }" />{{ s.label }}</span>
          <span class="num t1">{{ hp[s.key] === null || hp[s.key] === undefined ? '–' : format(Number(hp[s.key])) }}</span>
        </div>
      </div>
      <div v-if="pts.length < 2" class="nodata t3 small">Collecting data…</div>
    </div>
  </div>
</template>

<style scoped>
.nodata { position: absolute; inset: 0; display: grid; place-items: center; }
</style>
