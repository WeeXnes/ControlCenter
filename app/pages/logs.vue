<script setup lang="ts">
useHead({ title: 'Log collection' })
const { state } = useLive()
const { confirm, toast } = useUi()
const { run } = useAction()

const sources = ref<any[]>([])
const stats = ref<Record<string, any>>({})
async function load() {
  const r = await api('/api/logs/sources')
  sources.value = r.sources
  stats.value = r.stats
}
onMounted(load)
// Collections report back over the live socket.
watch(() => state.logEvents, () => { load(); if (activeSource.value) loadFiles() })

const editing = ref<any>(null)
const editorOpen = ref(false)
function edit(s: any | null) { editing.value = s; editorOpen.value = true }

async function collect(s: any) {
  await run(`c:${s.id}`, () => api(`/api/logs/sources/${s.id}/collect`, { method: 'POST' }))
}
async function collectAll() {
  const r = await run('all', () => api('/api/logs/collect-all', { method: 'POST', body: {} }))
  if (r) toast(`Collecting ${r.started.length} source${r.started.length === 1 ? '' : 's'}${r.skipped.length ? ` · ${r.skipped.length} skipped (offline/disabled)` : ''}`, 'info')
}
async function remove(s: any) {
  if (!(await confirm({ title: `Remove ${s.name}?`, body: 'Collected files are deleted too.', confirm: 'Remove', danger: true }))) return
  await run('rm', () => api(`/api/logs/sources/${s.id}?deleteFiles=1`, { method: 'DELETE' }), 'Source removed')
  if (activeSource.value === s.id) activeSource.value = ''
  load()
}
async function clear(s: any) {
  if (!(await confirm({ title: `Clear collected files of ${s.name}?`, body: 'The next run fetches everything again.', confirm: 'Clear', danger: true }))) return
  await run('clr', () => api(`/api/logs/sources/${s.id}/files`, { method: 'DELETE' }), 'Cleared')
  load(); loadFiles()
}

const totalBytes = computed(() => Object.values(stats.value).reduce((a: number, s: any) => a + (s.bytes || 0), 0))
const totalFiles = computed(() => Object.values(stats.value).reduce((a: number, s: any) => a + (s.files || 0), 0))
const runningCount = computed(() => Object.keys(state.logs).length)

// ---------- Viewer ----------
const activeSource = ref('')
const files = ref<any[]>([])
const fileFilter = ref('')
const activeFile = ref('')
const content = ref<any>(null)
const grep = ref('')
const tailBytes = ref(256 * 1024)
const viewer = ref<HTMLElement | null>(null)
async function loadFiles() {
  if (!activeSource.value) return
  files.value = await api(`/api/logs/sources/${activeSource.value}/files`)
}
watch(activeSource, () => { activeFile.value = ''; content.value = null; loadFiles() })
async function openFile(path: string) {
  activeFile.value = path
  await readFile()
}
async function readFile() {
  if (!activeFile.value) return
  content.value = await api('/api/logs/read', { query: { source: activeSource.value, path: activeFile.value, tail: tailBytes.value, grep: grep.value || undefined } })
  await nextTick()
  if (viewer.value) viewer.value.scrollTop = viewer.value.scrollHeight
}
let gt: any
watch(grep, () => { clearTimeout(gt); gt = setTimeout(readFile, 350) })
function more() { tailBytes.value = Math.min(tailBytes.value * 4, 4 * 1024 * 1024); readFile() }
const shownFiles = computed(() => files.value.filter((f) => !fileFilter.value || f.path.toLowerCase().includes(fileFilter.value.toLowerCase())))
const commonPrefix = computed(() => {
  if (files.value.length < 2) return ''
  let p = files.value[0].path
  for (const f of files.value) while (!f.path.startsWith(p)) p = p.slice(0, p.lastIndexOf('/', p.length - 2) + 1)
  return p
})
function hl(text: string) {
  const safe = text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)
  const colored = safe
    .replace(/\b(ERROR|FATAL|SEVERE|CRITICAL|error|fatal|Exception)\b/g, '<span class="c-bad">$1</span>')
    .replace(/\b(WARN|WARNING|warn|warning)\b/g, '<span class="c-warn">$1</span>')
    .replace(/\b(INFO|info)\b/g, '<span class="c-info">$1</span>')
  if (!grep.value) return colored
  const q = grep.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[&<>]/g, '')
  return q ? colored.replace(new RegExp(`(${q})(?![^<]*>)`, 'gi'), '<mark>$1</mark>') : colored
}
const downloadUrl = computed(() => `/api/logs/download?source=${encodeURIComponent(activeSource.value)}&path=${encodeURIComponent(activeFile.value)}`)

// ---------- Search across everything ----------
const searchQ = ref('')
const results = ref<any[] | null>(null)
const searching = ref(false)
async function search() {
  if (searchQ.value.trim().length < 2) return
  searching.value = true
  try { results.value = await api('/api/logs/search', { query: { q: searchQ.value } }) } catch (e: any) { toast(e.message, 'bad') } finally { searching.value = false }
}
function openResult(r: any) {
  activeSource.value = r.source
  nextTick(() => { grep.value = searchQ.value; openFile(r.path) })
}
const srcName = (id: string) => sources.value.find((s) => s.id === id)?.name || id
</script>

<template>
  <div class="content content--wide">
    <div class="page-head">
      <div>
        <h1 class="page-title">Log collection</h1>
        <p class="lede">Pull log files and whole log folders from your nodes into one place on this server, on a schedule or right now.</p>
      </div>
      <div class="row">
        <button class="btn" @click="edit(null)"><Icon name="plus" :size="14" />Add source</button>
        <button class="btn btn--primary" :disabled="!sources.length" @click="collectAll"><Icon name="download" :size="14" />Collect logs now</button>
      </div>
    </div>

    <div class="stats" style="--n: 4">
      <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-cpu)" />Sources</div><div class="stat-value">{{ sources.length }}</div><div class="stat-sub">{{ sources.filter((s) => s.intervalMin > 0 && s.enabled).length }} scheduled</div></div>
      <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-mem)" />Files</div><div class="stat-value">{{ totalFiles }}</div></div>
      <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-disk)" />Stored</div><div class="stat-value">{{ bytesParts(totalBytes)[0] }}<span class="stat-unit">{{ bytesParts(totalBytes)[1] }}</span></div></div>
      <div class="stat"><div class="micro"><StatusDot :tone="runningCount ? 'warn' : 'off'" :pulse="!!runningCount" />Collecting</div><div class="stat-value">{{ runningCount }}</div></div>
    </div>

    <section class="section">
      <div v-if="!sources.length" class="card empty">
        <p>No log sources yet. Add one for your website, PM2, Minecraft or any other folder.</p>
        <button class="btn btn--primary" @click="edit(null)">Add a log source</button>
      </div>
      <div class="grid grid-auto" style="--min: 340px">
        <div v-for="(s, i) in sources" :key="s.id" class="card src rise" :class="{ sel: activeSource === s.id }" :style="{ '--i': i }">
          <div class="row between">
            <button class="text-btn row" style="--gap: 10px; min-width: 0" @click="activeSource = s.id">
              <StatusDot :tone="state.logs[s.id] ? 'warn' : !s.enabled ? 'off' : s.lastResult?.ok === false ? 'bad' : s.lastResult ? 'ok' : 'off'" :pulse="!!state.logs[s.id]" />
              <span class="t1 ellipsis" style="font-size: 15px">{{ s.name }}</span>
            </button>
            <span class="row t3 small" style="--gap: 6px"><StatusDot :tone="state.nodes[s.node]?.online ? 'ok' : 'off'" />{{ state.nodes[s.node]?.name || 'removed node' }}</span>
          </div>
          <div class="mono small t2 paths">
            <div v-for="p in s.paths.slice(0, 3)" :key="p" class="ellipsis">{{ p }}</div>
            <div v-if="s.paths.length > 3" class="t3">+{{ s.paths.length - 3 }} more</div>
          </div>
          <div class="row-wrap small" style="--gap: 6px">
            <span class="tag">{{ s.intervalMin ? (s.intervalMin >= 1440 ? 'daily' : s.intervalMin >= 60 ? `every ${s.intervalMin / 60}h` : `every ${s.intervalMin}m`) : 'manual' }}</span>
            <span v-if="s.include.length" class="tag">{{ s.include.join(' ') }}</span>
            <span class="tag">{{ s.retentionDays ? `keep ${s.retentionDays}d` : 'keep forever' }}</span>
          </div>
          <div class="row between small">
            <span class="num">{{ stats[s.id]?.files || 0 }} files · {{ bytes(stats[s.id]?.bytes || 0) }}</span>
            <span class="t3">
              <template v-if="state.logs[s.id]">collecting…</template>
              <template v-else-if="s.lastResult?.ok === false"><span class="c-bad">{{ s.lastResult.error }}</span></template>
              <template v-else-if="s.lastResult">{{ ago(s.lastRun) }} · +{{ bytes(s.lastResult.bytes) }}</template>
              <template v-else>never collected</template>
            </span>
          </div>
          <div v-if="s.lastResult?.errors?.length" class="small c-warn ellipsis" :title="s.lastResult.errors.map((e: any) => `${e.path}: ${e.error}`).join('\n')">{{ s.lastResult.errors.length }} file errors: {{ s.lastResult.errors[0].error }}</div>
          <div class="row" style="--gap: 6px">
            <button class="btn btn--sm btn--primary" :disabled="!!state.logs[s.id] || !state.nodes[s.node]?.online" @click="collect(s)"><span v-if="state.logs[s.id]" class="spin" /><Icon v-else name="download" :size="13" />Collect now</button>
            <button class="btn btn--sm" @click="activeSource = s.id">Browse</button>
            <span class="grow" />
            <button class="btn btn--sm btn--ghost btn--icon" title="Edit" @click="edit(s)"><Icon name="edit" :size="13" /></button>
            <button class="btn btn--sm btn--ghost btn--icon" title="Clear collected files" @click="clear(s)"><Icon name="refresh" :size="13" /></button>
            <button class="btn btn--sm btn--ghost btn--icon" title="Remove" @click="remove(s)"><Icon name="trash" :size="13" /></button>
          </div>
        </div>
      </div>
    </section>

    <section v-if="sources.length" class="section">
      <div class="section-head">
        <h2 class="section-title">Search all collected logs</h2>
      </div>
      <form class="row" @submit.prevent="search">
        <input v-model="searchQ" class="input grow" placeholder="Search text, e.g. an IP, an error message, a player name">
        <button class="btn" :disabled="searching"><span v-if="searching" class="spin" /><Icon v-else name="search" :size="14" />Search</button>
      </form>
      <div v-if="results" class="logview mt-16" style="max-height: 360px">
        <div v-if="!results.length" class="empty">No matches.</div>
        <button v-for="(r, i) in results" :key="i" class="logline result" @click="openResult(r)">
          <span class="ts">{{ srcName(r.source) }}</span>
          <span class="src">{{ r.path.split('/').pop() }}:{{ r.line }}</span>
          <span class="msg">{{ r.text }}</span>
        </button>
      </div>
    </section>

    <section v-if="activeSource" class="section">
      <div class="section-head"><h2 class="section-title">{{ srcName(activeSource) }}</h2><span class="t3 small mono ellipsis" style="max-width: 60%" :title="commonPrefix">{{ commonPrefix }}</span></div>
      <div class="viewer">
        <div class="files">
          <input v-model="fileFilter" class="input input--sm" placeholder="Filter files">
          <div class="file-list">
            <button v-for="f in shownFiles" :key="f.path" class="file" :class="{ active: activeFile === f.path }" @click="openFile(f.path)">
              <span class="mono ellipsis">{{ f.path.slice(commonPrefix.length) || f.path }}</span>
              <span class="row between t3 small"><span class="num">{{ bytes(f.localSize) }}{{ f.truncated ? ' · tail' : '' }}</span><span>{{ ago(f.collectedAt) }}</span></span>
            </button>
            <div v-if="!files.length" class="t3 small" style="padding: 12px">Nothing collected yet.</div>
          </div>
        </div>
        <div class="file-view">
          <div class="row-wrap between" style="margin-bottom: 10px">
            <span class="mono small t1 ellipsis" style="max-width: 50%" :title="activeFile">{{ activeFile ? activeFile.slice(commonPrefix.length) || activeFile : 'Select a file' }}</span>
            <div v-if="activeFile" class="row" style="--gap: 6px">
              <input v-model="grep" class="input input--sm" style="width: 220px" placeholder="Filter lines">
              <button class="btn btn--sm btn--ghost" title="Reload" @click="readFile"><Icon name="refresh" :size="13" /></button>
              <a class="btn btn--sm" :href="downloadUrl"><Icon name="download" :size="13" />Download</a>
            </div>
          </div>
          <div ref="viewer" class="logview raw">
            <div v-if="content && content.start > 0 && !grep" class="more"><button class="btn btn--sm btn--ghost" @click="more">Load older ({{ bytes(content.start) }} more)</button></div>
            <pre v-if="content && !content.binary" class="raw-text" v-html="hl(content.text)" />
            <div v-else-if="content?.binary" class="empty">Binary or compressed file. Use Download.</div>
            <div v-else class="empty">Pick a file on the left.</div>
          </div>
        </div>
      </div>
    </section>

    <LogSourceEditor :open="editorOpen" :source="editing" @close="editorOpen = false" @saved="editorOpen = false; load()" />
  </div>
</template>

<style scoped>
.src { display: flex; flex-direction: column; gap: 12px; }
.src.sel { border-color: var(--text); }
.paths { border-left: 2px solid var(--c-disk); padding-left: 10px; }
.viewer { display: grid; grid-template-columns: 320px minmax(0, 1fr); gap: 16px; }
.files { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.file-list { border: 1px solid var(--line); border-radius: var(--radius); max-height: 64vh; overflow: auto; }
.file { display: flex; flex-direction: column; gap: 2px; width: 100%; text-align: left; background: none; border: 0; border-bottom: 1px solid var(--line); padding: 8px 12px; color: var(--text-2); cursor: pointer; font-size: 12.5px; }
.file:hover { background: var(--surface-2); color: var(--text); }
.file.active { background: var(--surface-2); color: var(--text); box-shadow: inset 2px 0 0 var(--c-disk); }
.raw { height: 64vh; }
.raw-text { margin: 0; padding: 10px 14px; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text); }
.more { padding: 8px 14px; border-bottom: 1px solid var(--line); }
.result { width: 100%; background: none; border-left: 0; border-right: 0; border-top: 0; text-align: left; cursor: pointer; font: inherit; }
@media (max-width: 900px) { .viewer { grid-template-columns: minmax(0, 1fr); } }
</style>
