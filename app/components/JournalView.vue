<script setup lang="ts">
// journalctl viewer: filters, search, and live follow through a daemon stream.
const props = withDefaults(defineProps<{ node: string; unit?: string; height?: string }>(), { height: '62vh' })
const entries = ref<any[]>([])
const loading = ref(false)
const priority = ref(6)
const since = ref('boot')
const grep = ref('')
const unitFilter = ref(props.unit || '')
const follow = ref(false)
const error = ref('')
const box = ref<HTMLElement | null>(null)
let ws: WebSocket | null = null
const dec = new TextDecoder()

const sinceArg = computed(() => ({ boot: { boot: '0' }, '15m': { since: '-15m' }, '1h': { since: '-1h' }, '24h': { since: '-24h' }, '7d': { since: '-7d' }, all: {} } as Record<string, any>)[since.value])
const params = computed(() => ({ unit: unitFilter.value || undefined, priority: priority.value, grep: grep.value || undefined, ...sinceArg.value }))

async function load() {
  stopFollow()
  loading.value = true
  error.value = ''
  try {
    entries.value = await rpc(props.node, 'journal.query', { ...params.value, lines: 800 })
    await nextTick()
    scrollEnd()
  } catch (e: any) {
    error.value = e.message
  } finally {
    loading.value = false
  }
  if (follow.value) startFollow()
}

function scrollEnd() {
  if (box.value) box.value.scrollTop = box.value.scrollHeight
}

function startFollow() {
  stopFollow()
  ws = openStream(props.node, 'journal.follow', { ...params.value, lines: 0 })
  ws.onmessage = (e) => {
    if (typeof e.data === 'string') return
    const batch = JSON.parse(dec.decode(e.data))
    const atEnd = box.value ? box.value.scrollHeight - box.value.scrollTop - box.value.clientHeight < 60 : true
    entries.value.push(...batch)
    if (entries.value.length > 5000) entries.value.splice(0, entries.value.length - 5000)
    if (atEnd) nextTick(scrollEnd)
  }
}
function stopFollow() {
  ws?.close()
  ws = null
}
watch(follow, (f) => (f ? startFollow() : stopFollow()))
watch([priority, since, unitFilter], load)
let t: any
watch(grep, () => { clearTimeout(t); t = setTimeout(load, 400) })
onMounted(load)
onBeforeUnmount(stopFollow)

function hl(msg: string) {
  const safe = msg.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)
  if (!grep.value) return safe
  const q = grep.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[&<>]/g, '')
  return q ? safe.replace(new RegExp(`(${q})`, 'gi'), '<mark>$1</mark>') : safe
}
const prioNames = ['emerg', 'alert', 'crit', 'error', 'warning', 'notice', 'info', 'debug']
</script>

<template>
  <div class="stack" style="--gap: 12px">
    <div class="row-wrap">
      <input v-if="!unit" v-model.lazy="unitFilter" class="input input--sm" style="width: 200px" placeholder="Unit (e.g. nginx.service)">
      <select v-model.number="priority" class="select select--sm" style="width: 150px">
        <option v-for="(p, i) in prioNames" :key="p" :value="i">{{ i <= 3 ? '≤ ' : '' }}{{ p }}{{ i > 3 ? ' and above' : '' }}</option>
      </select>
      <select v-model="since" class="select select--sm" style="width: 150px">
        <option value="boot">This boot</option><option value="15m">Last 15 min</option><option value="1h">Last hour</option><option value="24h">Last 24 h</option><option value="7d">Last 7 days</option><option value="all">Everything</option>
      </select>
      <input v-model="grep" class="input input--sm grow" style="min-width: 160px" placeholder="Search messages">
      <label class="check small"><span class="switch"><input v-model="follow" type="checkbox"><span /></span>Follow</label>
      <button class="btn btn--sm btn--ghost" @click="load"><span v-if="loading" class="spin" /><Icon v-else name="refresh" :size="14" /></button>
    </div>
    <p v-if="error" class="c-bad small">{{ error }}</p>
    <div ref="box" class="logview" :style="{ height }">
      <div v-for="(e, i) in entries" :key="(e.cursor || '') + i" class="logline" :class="`p${e.prio}`">
        <span class="ts num">{{ new Date(e.ts).toLocaleString(undefined, { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }) }}</span>
        <span class="src">{{ e.ident || e.unit }}{{ e.pid ? `[${e.pid}]` : '' }}</span>
        <span class="msg" v-html="hl(e.msg)" />
      </div>
      <div v-if="!entries.length && !loading" class="empty">No entries match.</div>
      <div v-if="follow" class="logline t3"><span class="blink">●</span><span>following</span><span /></div>
    </div>
  </div>
</template>
