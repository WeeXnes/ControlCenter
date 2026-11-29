<script setup lang="ts">
// Create or edit a log source: which node, which files or folders, and how often to collect them.
const props = defineProps<{ open: boolean; source?: any | null }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const { nodeList } = useLive()
const { toast } = useUi()

const PRESETS = [
  { name: 'PM2', paths: ['/root/.pm2/logs', '/home/*/.pm2/logs'], include: ['*.log'] },
  { name: 'nginx', paths: ['/var/log/nginx'], include: ['*.log', '*.log.*'] },
  { name: 'Apache', paths: ['/var/log/apache2', '/var/log/httpd'], include: ['*log*'] },
  { name: 'Minecraft', paths: ['/opt/minecraft/logs', '/srv/minecraft/logs', '/home/*/minecraft/logs'], include: ['*.log', '*.log.gz'] },
  { name: 'Docker containers', paths: ['/var/lib/docker/containers/*'], include: ['*-json.log'] },
  { name: 'System logs', paths: ['/var/log'], include: ['syslog*', 'messages*', 'auth.log*', 'secure*', 'kern.log*'] },
  { name: 'Caddy', paths: ['/var/log/caddy'], include: ['*.log'] },
  { name: 'Custom', paths: [], include: [] },
]

const f = reactive({ node: '', name: '', paths: '', include: '', exclude: '', recursive: true, intervalMin: 60, maxFileMb: 64, retentionDays: 30, enabled: true })
const saving = ref(false)
watch(() => props.open, (o) => {
  if (!o) return
  const s = props.source
  Object.assign(f, s
    ? { node: s.node, name: s.name, paths: s.paths.join('\n'), include: s.include.join(', '), exclude: s.exclude.join(', '), recursive: s.recursive, intervalMin: s.intervalMin, maxFileMb: s.maxFileMb, retentionDays: s.retentionDays, enabled: s.enabled }
    : { node: nodeList.value.find((n) => n.online)?.id || '', name: '', paths: '', include: '', exclude: '', recursive: true, intervalMin: 60, maxFileMb: 64, retentionDays: 30, enabled: true })
  preview.value = null
})
function preset(p: (typeof PRESETS)[number]) {
  if (!f.name || PRESETS.some((x) => x.name === f.name)) f.name = p.name
  f.paths = p.paths.join('\n')
  f.include = p.include.join(', ')
}
const split = (s: string, sep: RegExp) => s.split(sep).map((x) => x.trim()).filter(Boolean)
const body = computed(() => ({ ...f, paths: split(f.paths, /\n/), include: split(f.include, /,/), exclude: split(f.exclude, /,/) }))

const preview = ref<any[] | null>(null)
const previewing = ref(false)
async function doPreview() {
  previewing.value = true
  try { preview.value = await rpc(f.node, 'logs.resolve', { paths: body.value.paths, include: body.value.include, exclude: body.value.exclude, recursive: f.recursive }) } catch (e: any) { toast(e.message, 'bad') } finally { previewing.value = false }
}

// Directory browser on the node.
const browse = ref<any>(null)
async function openBrowse(path = '/') {
  try { browse.value = await rpc(f.node, 'fs.list', { path }) } catch (e: any) { toast(e.message, 'bad') }
}
function addPath(p: string) {
  const list = split(f.paths, /\n/)
  if (!list.includes(p)) list.push(p)
  f.paths = list.join('\n')
}

async function save() {
  saving.value = true
  try {
    if (props.source) await api(`/api/logs/sources/${props.source.id}`, { method: 'PUT', body: body.value })
    else await api('/api/logs/sources', { method: 'POST', body: body.value })
    toast('Log source saved', 'ok')
    emit('saved')
  } catch (e: any) { toast(e.message, 'bad') } finally { saving.value = false }
}
const intervals = [[0, 'Manual only'], [5, 'Every 5 minutes'], [15, 'Every 15 minutes'], [60, 'Hourly'], [360, 'Every 6 hours'], [1440, 'Daily']] as const
</script>

<template>
  <Modal :open="open" :title="source ? `Edit ${source.name}` : 'Add log source'" :width="820" @close="emit('close')">
    <div class="stack" style="--gap: 18px">
      <div v-if="!source" class="row-wrap" style="--gap: 6px">
        <span class="micro" style="margin-right: 4px">Presets</span>
        <button v-for="p in PRESETS" :key="p.name" class="btn btn--sm" @click="preset(p)">{{ p.name }}</button>
      </div>
      <div class="form-grid">
        <div class="field"><label>Node</label>
          <select v-model="f.node" class="select" :disabled="!!source"><option v-for="n in nodeList" :key="n.id" :value="n.id">{{ n.name }}{{ n.online ? '' : ' (offline)' }}</option></select>
        </div>
        <div class="field"><label>Name</label><input v-model="f.name" class="input" placeholder="Website logs"></div>
        <div class="field full">
          <label class="row between"><span>Paths</span><button class="text-btn small" @click="openBrowse(split(f.paths, /\n/).at(-1)?.replace(/\*.*$/, '') || '/var/log')"><Icon name="folder" :size="12" /> Browse</button></label>
          <textarea v-model="f.paths" class="textarea mono" rows="4" placeholder="/var/log/nginx&#10;/home/*/.pm2/logs&#10;/opt/app/server.log" />
          <span class="hint">One per line: a file, a folder, or a glob with <code>*</code>. Folders are read recursively.</span>
        </div>
        <div class="field"><label>Include files matching</label><input v-model="f.include" class="input mono" placeholder="*.log, *.log.gz"><span class="hint">Comma separated. Empty means every file.</span></div>
        <div class="field"><label>Exclude</label><input v-model="f.exclude" class="input mono" placeholder="*.tmp, *.lock"></div>
        <div class="field"><label>Collect</label><select v-model.number="f.intervalMin" class="select"><option v-for="[v, l] in intervals" :key="v" :value="v">{{ l }}</option></select></div>
        <div class="field"><label>Keep collected files</label><select v-model.number="f.retentionDays" class="select"><option :value="0">Forever</option><option :value="7">7 days</option><option :value="30">30 days</option><option :value="90">90 days</option><option :value="365">1 year</option></select></div>
        <div class="field"><label>Max per file per run (MB)</label><input v-model.number="f.maxFileMb" type="number" min="1" class="input num"><span class="hint">Bigger new files keep only their newest part.</span></div>
        <div class="field"><label>Options</label>
          <label class="check"><input v-model="f.recursive" type="checkbox">Include sub-folders</label>
          <label class="check"><input v-model="f.enabled" type="checkbox">Enabled</label>
        </div>
      </div>
      <div class="row between">
        <span class="t3 small">Only new bytes are transferred on each run; rotated files are fetched again.</span>
        <button class="btn btn--sm" :disabled="!f.node || !f.paths || previewing" @click="doPreview"><span v-if="previewing" class="spin" />Preview matching files</button>
      </div>
      <div v-if="preview" class="table-wrap" style="max-height: 220px">
        <table class="table">
          <thead><tr><th>{{ preview.length }} file{{ preview.length === 1 ? '' : 's' }}</th><th class="r">Size</th><th>Modified</th></tr></thead>
          <tbody><tr v-for="p in preview.slice(0, 200)" :key="p.path"><td class="mono small t1">{{ p.path }}</td><td class="r num">{{ bytes(p.size) }}</td><td class="small">{{ ago(p.mtime) }}</td></tr></tbody>
        </table>
      </div>
    </div>
    <template #foot>
      <button class="btn" @click="emit('close')">Cancel</button>
      <button class="btn btn--primary" :disabled="saving || !f.node || !f.name || !f.paths" @click="save"><span v-if="saving" class="spin" />Save</button>
    </template>
  </Modal>

  <Modal :open="!!browse" :title="browse?.path" :width="620" @close="browse = null">
    <div v-if="browse" class="list" style="max-height: 55vh; overflow: auto">
      <button class="list-item clickable fs-row" @click="openBrowse(browse.parent)"><Icon name="chevron-left" :size="14" /><span class="t2">..</span></button>
      <div v-for="e in browse.entries" :key="e.path" class="list-item fs-row">
        <Icon :name="e.dir ? 'folder' : 'file'" :size="14" :class="e.dir ? 'c-disk' : 't3'" />
        <button v-if="e.dir" class="text-btn mono t1 grow ellipsis" style="text-align: left" @click="openBrowse(e.path)">{{ e.name }}</button>
        <span v-else class="mono grow ellipsis">{{ e.name }}</span>
        <span v-if="!e.dir" class="num small t3">{{ bytes(e.size) }}</span>
        <button class="btn btn--sm" @click="addPath(e.path)">Add</button>
      </div>
    </div>
    <template #foot><button class="btn" @click="addPath(browse.path)">Add this folder</button><button class="btn btn--primary" @click="browse = null">Done</button></template>
  </Modal>
</template>

<style scoped>
.fs-row { padding: 6px 12px; width: 100%; background: none; border-left: 0; border-right: 0; border-top: 0; text-align: left; color: inherit; }
</style>
