<script setup lang="ts">
// Caddy access/runtime logs as a table, with filters, stats and live follow.
const props = defineProps<{ node: string; initialFile?: string; hostFilter?: string[] }>()
const files = ref<any[]>([])
const file = ref(props.initialFile || '')
const entries = ref<AccessEntry[]>([])
const loading = ref(false)
const follow = ref(false)
const q = ref('')
const statusClass = ref<'all' | '2' | '3' | '4' | '5'>('all')
const box = ref<HTMLElement | null>(null)
let ws: WebSocket | null = null
let partial = ''
const dec = new TextDecoder()

onMounted(async () => {
  files.value = await rpc(props.node, 'caddy.logs').catch(() => [])
  if (!file.value) file.value = files.value.find((f) => !f.name.includes('runtime'))?.name || files.value[0]?.name || ''
})
watch(() => props.initialFile, (f) => { if (f) file.value = f })

async function load() {
  if (!file.value) return
  stop()
  loading.value = true
  try {
    const r = await rpc(props.node, 'caddy.logTail', { file: file.value, lines: 2000 })
    entries.value = r.lines.map(parseLogLine)
    await nextTick()
    if (box.value) box.value.scrollTop = box.value.scrollHeight
  } finally { loading.value = false }
  if (follow.value) start()
}
watch(file, load)

function start() {
  stop()
  ws = openStream(props.node, 'caddy.log.follow', { file: file.value })
  ws.onmessage = (e) => {
    if (typeof e.data === 'string') return
    partial += dec.decode(e.data, { stream: true })
    const parts = partial.split('\n')
    partial = parts.pop() || ''
    const atEnd = box.value ? box.value.scrollHeight - box.value.scrollTop - box.value.clientHeight < 60 : true
    entries.value.push(...parts.filter(Boolean).map(parseLogLine))
    if (entries.value.length > 5000) entries.value.splice(0, entries.value.length - 5000)
    if (atEnd) nextTick(() => { if (box.value) box.value.scrollTop = box.value.scrollHeight })
  }
}
function stop() { ws?.close(); ws = null; partial = '' }
watch(follow, (f) => (f ? start() : stop()))
onBeforeUnmount(stop)

const shown = computed(() => entries.value.filter((e) => {
  if (props.hostFilter?.length && e.host && !props.hostFilter.includes(e.host.split(':')[0]!)) return false
  if (statusClass.value !== 'all' && String(e.status || '')[0] !== statusClass.value) return false
  if (q.value) return e.raw.toLowerCase().includes(q.value.toLowerCase())
  return true
}))
const stats = computed(() => {
  const s = { total: 0, s2: 0, s3: 0, s4: 0, s5: 0, ips: new Set<string>(), p95: 0 }
  const durs: number[] = []
  for (const e of shown.value) {
    if (!e.status) continue
    s.total++
    const c = Math.floor(e.status / 100)
    if (c === 2) s.s2++; else if (c === 3) s.s3++; else if (c === 4) s.s4++; else if (c === 5) s.s5++
    if (e.ip) s.ips.add(e.ip)
    if (e.duration !== undefined) durs.push(e.duration)
  }
  durs.sort((a, b) => a - b)
  s.p95 = durs.length ? durs[Math.floor(durs.length * 0.95)]! : 0
  return s
})
const isAccess = computed(() => entries.value.some((e) => e.status))
const sc = (s?: number) => (!s ? 't3' : s >= 500 ? 'c-bad' : s >= 400 ? 'c-warn' : s >= 300 ? 'c-info' : 'c-ok')
const ms = (d?: number) => (d === undefined ? '' : d < 1 ? `${Math.round(d * 1000)} ms` : `${d.toFixed(2)} s`)
const time = (t: number) => (t ? new Date(t).toLocaleString(undefined, { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '')
</script>

<template>
  <div class="stack" style="--gap: 12px">
    <div class="row-wrap">
      <select v-model="file" class="select select--sm" style="width: 260px"><option v-for="f in files" :key="f.name" :value="f.name">{{ f.name }} · {{ bytes(f.size) }}</option></select>
      <div v-if="isAccess" class="btn-group">
        <button :class="{ active: statusClass === 'all' }" @click="statusClass = 'all'">all</button>
        <button :class="{ active: statusClass === '2' }" @click="statusClass = '2'"><span class="c-ok">2xx</span></button>
        <button :class="{ active: statusClass === '3' }" @click="statusClass = '3'"><span class="c-info">3xx</span></button>
        <button :class="{ active: statusClass === '4' }" @click="statusClass = '4'"><span class="c-warn">4xx</span></button>
        <button :class="{ active: statusClass === '5' }" @click="statusClass = '5'"><span class="c-bad">5xx</span></button>
      </div>
      <input v-model="q" class="input input--sm grow" style="min-width: 160px" placeholder="Filter: path, IP, user agent…">
      <label class="check small"><span class="switch"><input v-model="follow" type="checkbox"><span /></span>Follow</label>
      <button class="btn btn--sm btn--ghost" @click="load"><span v-if="loading" class="spin" /><Icon v-else name="refresh" :size="14" /></button>
    </div>
    <div v-if="isAccess" class="stats" style="--n: 5">
      <div class="stat"><div class="micro">Requests</div><div class="stat-value" style="font-size: 20px">{{ stats.total }}</div></div>
      <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--success)" />2xx / 3xx</div><div class="stat-value" style="font-size: 20px">{{ stats.s2 + stats.s3 }}</div></div>
      <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--warning)" />4xx</div><div class="stat-value c-warn" style="font-size: 20px">{{ stats.s4 }}</div></div>
      <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--danger)" />5xx</div><div class="stat-value" :class="{ 'c-bad': stats.s5 }" style="font-size: 20px">{{ stats.s5 }}</div></div>
      <div class="stat"><div class="micro">Clients · p95</div><div class="stat-value" style="font-size: 20px">{{ stats.ips.size }}<span class="stat-unit">· {{ ms(stats.p95) }}</span></div></div>
    </div>
    <div ref="box" class="logview" style="height: 56vh">
      <table v-if="isAccess" class="table">
        <thead><tr><th>Time</th><th>Status</th><th>Method</th><th>Host</th><th>Path</th><th>Client</th><th class="r">Time</th><th class="r">Size</th></tr></thead>
        <tbody>
          <tr v-for="(e, i) in shown" :key="i" :title="e.ua">
            <td class="small num" style="white-space: nowrap">{{ time(e.ts) }}</td>
            <td class="num" :class="sc(e.status)">{{ e.status || e.level }}</td>
            <td class="mono small">{{ e.method || '' }}</td>
            <td class="mono small">{{ e.host || '' }}</td>
            <td class="mono small wrap-any" style="max-width: 420px">{{ e.uri || e.msg || e.raw }}</td>
            <td class="mono small">{{ e.ip || '' }}</td>
            <td class="r num small">{{ ms(e.duration) }}</td>
            <td class="r num small">{{ e.size !== undefined ? bytes(e.size) : '' }}</td>
          </tr>
        </tbody>
      </table>
      <template v-else>
        <div v-for="(e, i) in shown" :key="i" class="logline" :class="e.level === 'error' ? 'p3' : e.level === 'warn' ? 'p4' : ''">
          <span class="ts">{{ time(e.ts) }}</span><span class="src">{{ e.level || '' }}</span><span class="msg">{{ e.msg || e.raw }}</span>
        </div>
      </template>
      <div v-if="!shown.length && !loading" class="empty">No entries.</div>
    </div>
  </div>
</template>
