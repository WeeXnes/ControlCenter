<script setup lang="ts">
const props = defineProps<{ nodeId: string }>()
const { state } = useLive()
const { confirm, toast } = useUi()
const { busy, run } = useAction()
const caps = computed(() => state.nodes[props.nodeId]?.capabilities || {})
const t = computed(() => state.telemetry[props.nodeId])

const overview = ref<any>(null)
const pools = ref<any[]>([])
const selectedPool = ref<string>('')
const vols = ref<any[]>([])
const loading = ref(true)

async function load() {
  loading.value = true
  try {
    const [o, p] = await Promise.all([rpc(props.nodeId, 'storage.overview'), caps.value.libvirt ? rpc(props.nodeId, 'pool.list').catch(() => []) : Promise.resolve([])])
    overview.value = o
    pools.value = p
    if (!selectedPool.value && p.length) selectedPool.value = p.find((x: any) => x.name === 'default')?.name || p[0].name
  } finally {
    loading.value = false
  }
}
async function loadVols() {
  if (!selectedPool.value) return
  vols.value = await rpc(props.nodeId, 'vol.list', { pool: selectedPool.value }).catch(() => [])
}
onMounted(load)
watch(selectedPool, loadVols)

// Flatten lsblk's tree for a table with indentation.
const devices = computed(() => {
  const out: any[] = []
  const walk = (list: any[], depth: number) => {
    for (const d of list || []) {
      if (d.type === 'loop' && !(d.mountpoints || []).some(Boolean)) continue
      out.push({ ...d, depth })
      walk(d.children, depth + 1)
    }
  }
  walk(overview.value?.blockdevices, 0)
  return out
})
const ioFor = (name: string) => t.value?.diskIo?.find((x: any) => x.name === name)

const smart = ref<any>(null)
const smartFor = ref('')
async function openSmart(dev: string) {
  smartFor.value = dev
  smart.value = null
  smart.value = await rpc(props.nodeId, 'storage.smart', { device: dev }).catch((e) => ({ error: e.message }))
}
const smartAttrs = computed(() => smart.value?.ata_smart_attributes?.table || [])

// ---------- Pools ----------
const poolOpen = ref(false)
const newPool = reactive({ name: '', type: 'dir', target: '/var/lib/libvirt/images/', sourceHost: '', sourcePath: '', sourceName: '', sourceFormat: 'nfs' })
async function createPool() {
  const ok = await run('pool', () => rpc(props.nodeId, 'pool.create', { ...newPool }), 'Pool created')
  if (ok !== undefined) { poolOpen.value = false; load() }
}
async function poolAction(p: any, action: string) {
  if (action === 'delete' && !(await confirm({ title: `Remove pool ${p.name}?`, body: 'The pool definition is removed. Files in it are kept.', confirm: 'Remove', danger: true }))) return
  await run('poolact', () => rpc(props.nodeId, 'pool.action', { name: p.name, action }))
  load()
}

const volOpen = ref(false)
const newVol = reactive({ name: '', sizeGiB: 20, format: 'qcow2' })
async function createVol() {
  const ok = await run('vol', () => rpc(props.nodeId, 'vol.create', { pool: selectedPool.value, name: newVol.name.includes('.') ? newVol.name : `${newVol.name}.${newVol.format}`, sizeGiB: newVol.sizeGiB, format: newVol.format }), 'Volume created')
  if (ok !== undefined) { volOpen.value = false; newVol.name = ''; loadVols(); load() }
}
async function deleteVol(v: any) {
  if (!(await confirm({ title: `Delete ${v.name}?`, body: `${v.path}\nThis cannot be undone.`, confirm: 'Delete', danger: true, typed: v.name }))) return
  await run('vol', () => rpc(props.nodeId, 'vol.delete', { pool: selectedPool.value, name: v.name }), 'Volume deleted')
  loadVols()
}

// ---------- ISO upload (browser → panel → daemon) ----------
const upload = reactive({ active: false, name: '', sent: 0, total: 0, error: '' })
let uploadWs: WebSocket | null = null
async function uploadFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  ;(e.target as HTMLInputElement).value = ''
  if (!file || !selectedPool.value) return
  Object.assign(upload, { active: true, name: file.name, sent: 0, total: file.size, error: '' })
  const ws = (uploadWs = openStream(props.nodeId, 'vol.upload', { pool: selectedPool.value, name: file.name, size: file.size }))
  const done = new Promise<void>((resolve, reject) => {
    ws.onmessage = async (m) => {
      if (typeof m.data !== 'string') return
      const msg = JSON.parse(m.data)
      if (msg.t === 'opened') {
        const CHUNK = 1 << 20
        for (let off = 0; off < file.size; off += CHUNK) {
          if (ws.readyState !== WebSocket.OPEN) return
          while (ws.bufferedAmount > 8 * CHUNK) await new Promise((r) => setTimeout(r, 20))
          ws.send(await file.slice(off, off + CHUNK).arrayBuffer())
          upload.sent = Math.min(file.size, off + CHUNK)
        }
        while (ws.bufferedAmount > 0) await new Promise((r) => setTimeout(r, 50))
        ws.send(JSON.stringify({ t: 'finish' }))
      } else if (msg.t === 'close') {
        msg.e ? reject(new Error(msg.e)) : resolve()
      }
    }
    ws.onclose = () => reject(new Error('Upload connection closed'))
  })
  try {
    await done
    toast(`${file.name} uploaded`, 'ok')
    loadVols()
  } catch (err: any) {
    if (upload.active) upload.error = err.message
  } finally {
    upload.active = false
    uploadWs = null
  }
}
function cancelUpload() {
  uploadWs?.close()
  upload.active = false
}

const dl = useJob()
const dlOpen = ref(false)
const dlUrl = ref('')
const dlName = ref('')
async function startDownload() {
  dlOpen.value = false
  const ok = await dl.start(props.nodeId, 'vol.download', { pool: selectedPool.value, url: dlUrl.value, name: dlName.value || undefined })
  if (ok) { toast('Download finished', 'ok'); loadVols() } else toast(dl.result.value?.error || 'Download failed', 'bad')
}
const pool = computed(() => pools.value.find((p) => p.name === selectedPool.value))
</script>

<template>
  <div>
    <section>
      <div class="section-head"><h2 class="section-title">Filesystems</h2><button class="btn btn--sm btn--ghost" @click="load"><Icon name="refresh" :size="14" />Refresh</button></div>
      <div class="grid grid-auto" style="--min: 300px">
        <div v-for="(m, i) in t?.mounts || []" :key="m.mount + m.device" class="card rise" :style="{ '--i': i }">
          <div class="row between"><span class="mono t1 ellipsis">{{ m.mount }}</span><span class="tag">{{ m.fs }}</span></div>
          <div class="row between mt-16" style="align-items: flex-end">
            <div><span class="num t1" style="font-size: 24px">{{ Math.round(m.percent) }}</span><span class="t3">%</span></div>
            <div class="num small t2 r">{{ bytes(m.used) }} / {{ bytes(m.total) }}<div class="t3">{{ bytes(m.free) }} free</div></div>
          </div>
          <UsageBar class="mt-8" :value="m.percent" color="var(--c-disk)" thick />
          <div class="mono small t3 mt-8 ellipsis">{{ m.device }}</div>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section-head"><h2 class="section-title">Block devices</h2></div>
      <div v-if="loading && !overview" class="skeleton" style="height: 180px" />
      <div v-else class="table-wrap">
        <table class="table">
          <thead><tr><th>Device</th><th>Type</th><th>Model</th><th class="r">Size</th><th>Filesystem</th><th>Mounted</th><th class="r">Read</th><th class="r">Write</th><th class="r">Busy</th><th /></tr></thead>
          <tbody>
            <tr v-for="d in devices" :key="d.path">
              <td><span :style="{ paddingLeft: `${d.depth * 18}px` }" class="row" style="--gap: 8px"><Icon :name="d.type === 'disk' ? 'disk' : d.type === 'rom' ? 'cdrom' : 'layers'" :size="13" :class="d.type === 'disk' ? 'c-disk' : 't3'" /><span class="mono t1">{{ d.name }}</span></span></td>
              <td>{{ d.type }}<span v-if="d.type === 'disk'" class="t3"> · {{ d.rota ? 'HDD' : 'SSD' }}{{ d.tran ? ` · ${d.tran}` : '' }}</span></td>
              <td class="small">{{ d.model || '' }}</td>
              <td class="r num">{{ bytes(d.size) }}</td>
              <td class="mono small">{{ d.fstype || '' }}<span v-if="d.label" class="t3"> {{ d.label }}</span></td>
              <td class="mono small">{{ (d.mountpoints || []).filter(Boolean).join(', ') }}</td>
              <td class="r num small c-disk">{{ d.type === 'disk' && ioFor(d.name) ? byteRate(ioFor(d.name).read) : '' }}</td>
              <td class="r num small c-mem">{{ d.type === 'disk' && ioFor(d.name) ? byteRate(ioFor(d.name).write) : '' }}</td>
              <td class="r num small">{{ d.type === 'disk' && ioFor(d.name) ? `${ioFor(d.name).util}%` : '' }}</td>
              <td class="r"><button v-if="d.type === 'disk' && overview?.smartAvailable" class="btn btn--sm btn--ghost" @click="openSmart(d.path)">SMART</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="overview?.vgs?.length || overview?.zpools?.length || overview?.mdstat?.includes('active')" class="section">
      <div class="section-head"><h2 class="section-title">Volume management</h2></div>
      <div class="grid grid-2">
        <div v-if="overview?.vgs?.length" class="card">
          <div class="micro" style="margin-bottom: 10px">LVM volume groups</div>
          <div v-for="vg in overview.vgs" :key="vg.vg_name" style="margin-bottom: 14px">
            <div class="row between"><span class="t1 mono">{{ vg.vg_name }}</span><span class="num small">{{ bytes(+vg.vg_size - +vg.vg_free) }} / {{ bytes(+vg.vg_size) }}</span></div>
            <UsageBar class="mt-8" :value="(1 - +vg.vg_free / +vg.vg_size) * 100" color="var(--c-disk)" />
            <div class="mt-8">
              <div v-for="lv in overview.lvs.filter((l: any) => l.vg_name === vg.vg_name)" :key="lv.lv_name" class="row between small"><span class="mono t2">{{ lv.lv_name }}</span><span class="num t3">{{ bytes(+lv.lv_size) }}</span></div>
            </div>
          </div>
        </div>
        <div v-if="overview?.zpools?.length" class="card">
          <div class="micro" style="margin-bottom: 10px">ZFS pools</div>
          <div v-for="z in overview.zpools" :key="z.name" class="row between"><span class="mono t1">{{ z.name }}</span><StatusDot :tone="z.health === 'ONLINE' ? 'ok' : 'bad'" :label="z.health" /><span class="num small">{{ bytes(z.alloc) }} / {{ bytes(z.size) }}</span></div>
        </div>
        <div v-if="overview?.mdstat?.includes('active')" class="card"><div class="micro" style="margin-bottom: 10px">Software RAID</div><pre class="codebox">{{ overview.mdstat }}</pre></div>
      </div>
    </section>

    <section v-if="caps.libvirt" class="section">
      <div class="section-head">
        <h2 class="section-title">Storage pools <span class="t3 small">libvirt</span></h2>
        <button class="btn btn--sm" @click="poolOpen = true"><Icon name="plus" :size="14" />Create pool</button>
      </div>
      <div class="grid grid-auto" style="--min: 260px">
        <button v-for="p in pools" :key="p.name" class="card card--hover pool" :class="{ sel: p.name === selectedPool }" @click="selectedPool = p.name">
          <div class="row between"><span class="t1">{{ p.name }}</span><StatusDot :tone="p.state === 'running' ? 'ok' : 'off'" :label="p.state" /></div>
          <div class="t3 small mono ellipsis mt-8">{{ p.type }} · {{ p.path }}</div>
          <UsageBar class="mt-16" :value="p.capacity ? (p.allocation / p.capacity) * 100 : 0" color="var(--c-disk)" />
          <div class="row between small mt-8 num"><span>{{ bytes(p.allocation) }} used</span><span class="t3">{{ bytes(p.available) }} free</span></div>
        </button>
      </div>

      <div v-if="pool" class="card mt-16" style="padding: 0">
        <div class="row-wrap between" style="padding: 14px 16px; border-bottom: 1px solid var(--line)">
          <div class="row" style="--gap: 8px">
            <span class="t1">{{ pool.name }}</span>
            <span class="tag" :class="pool.autostart ? 'tag--info' : ''">{{ pool.autostart ? 'autostart' : 'manual start' }}</span>
          </div>
          <div class="row-wrap" style="--gap: 6px">
            <button class="btn btn--sm" @click="volOpen = true"><Icon name="plus" :size="13" />Volume</button>
            <label class="btn btn--sm" :class="{ disabled: upload.active }"><Icon name="upload" :size="13" />Upload ISO<input type="file" accept=".iso,.img,.qcow2,.raw" hidden :disabled="upload.active" @change="uploadFile"></label>
            <button class="btn btn--sm" :disabled="dl.running.value" @click="dlOpen = true"><Icon name="download" :size="13" />Download from URL</button>
            <button class="btn btn--sm btn--ghost" @click="poolAction(pool, 'refresh'); loadVols()"><Icon name="refresh" :size="13" /></button>
            <button v-if="pool.state === 'running'" class="btn btn--sm btn--ghost" @click="poolAction(pool, 'stop')">Stop</button>
            <button v-else class="btn btn--sm btn--ghost" @click="poolAction(pool, 'start')">Start</button>
            <button class="btn btn--sm btn--ghost" @click="poolAction(pool, pool.autostart ? 'autostart-off' : 'autostart-on')">{{ pool.autostart ? 'Disable autostart' : 'Autostart' }}</button>
            <button class="btn btn--sm btn--danger" @click="poolAction(pool, 'delete')">Remove</button>
          </div>
        </div>
        <Transition name="fade">
          <div v-if="upload.active || upload.error" class="transfer">
            <div class="row between small"><span class="t1">Uploading {{ upload.name }}</span><span class="num">{{ bytes(upload.sent) }} / {{ bytes(upload.total) }}</span></div>
            <UsageBar class="mt-8" :value="upload.total ? (upload.sent / upload.total) * 100 : 0" color="var(--c-rx)" :threshold="false" thick />
            <div class="row between mt-8"><span class="c-bad small">{{ upload.error }}</span><button v-if="upload.active" class="btn btn--sm btn--ghost" @click="cancelUpload">Cancel</button><button v-else class="btn btn--sm btn--ghost" @click="upload.error = ''">Dismiss</button></div>
          </div>
        </Transition>
        <Transition name="fade">
          <div v-if="dl.running.value || dl.progress.value" class="transfer">
            <div class="row between small"><span class="t1">Downloading on the node</span><span class="num">{{ bytes(dl.progress.value?.done) }}{{ dl.progress.value?.total ? ` / ${bytes(dl.progress.value.total)}` : '' }}</span></div>
            <UsageBar class="mt-8" :value="dl.progress.value?.total ? (dl.progress.value.done / dl.progress.value.total) * 100 : 0" color="var(--c-rx)" :threshold="false" thick />
            <div class="row between mt-8"><span class="small" :class="dl.result.value && !dl.result.value.ok ? 'c-bad' : 't3'">{{ dl.result.value ? (dl.result.value.ok ? 'Done' : dl.result.value.error) : '' }}</span><button v-if="dl.running.value" class="btn btn--sm btn--ghost" @click="dl.stop()">Cancel</button></div>
          </div>
        </Transition>
        <table class="table">
          <thead><tr><th>Volume</th><th>Format</th><th class="r">Allocated</th><th class="r">Capacity</th><th>Path</th><th /></tr></thead>
          <tbody>
            <tr v-for="v in vols" :key="v.path">
              <td><div class="row" style="--gap: 8px"><Icon :name="v.format === 'iso' ? 'cdrom' : 'disk'" :size="13" :class="v.format === 'iso' ? 'c-info' : 'c-disk'" /><span class="t1 mono">{{ v.name }}</span></div></td>
              <td class="mono">{{ v.format || v.type }}</td>
              <td class="r num">{{ bytes(v.allocation) }}</td>
              <td class="r num">{{ bytes(v.capacity) }}</td>
              <td class="mono small t3 wrap-any">{{ v.path }}</td>
              <td class="r"><button class="btn btn--sm btn--ghost" @click="deleteVol(v)">Delete</button></td>
            </tr>
            <tr v-if="!vols.length"><td colspan="6" class="t3">No volumes.</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <Drawer :open="!!smartFor" :title="`SMART · ${smartFor}`" @close="smartFor = ''">
      <div v-if="!smart" class="row t2"><span class="spin" />Reading SMART data…</div>
      <div v-else-if="smart.error" class="c-bad">{{ smart.error }}</div>
      <div v-else class="stack">
        <div class="row" style="--gap: 12px">
          <StatusDot :tone="smart.smart_status?.passed ? 'ok' : 'bad'" :pulse="!smart.smart_status?.passed" />
          <span class="t1" style="font-size: 18px">{{ smart.smart_status?.passed ? 'Healthy' : 'Failing' }}</span>
        </div>
        <dl class="kv">
          <dt>Model</dt><dd>{{ smart.model_name }}</dd>
          <dt>Serial</dt><dd class="mono">{{ smart.serial_number }}</dd>
          <dt>Firmware</dt><dd class="mono">{{ smart.firmware_version }}</dd>
          <dt>Power on</dt><dd class="num">{{ smart.power_on_time?.hours }} h</dd>
          <dt>Temperature</dt><dd class="num">{{ smart.temperature?.current }} °C</dd>
          <template v-if="smart.nvme_smart_health_information_log">
            <dt>Wear</dt><dd class="num">{{ smart.nvme_smart_health_information_log.percentage_used }}%</dd>
            <dt>Written</dt><dd class="num">{{ bytes(smart.nvme_smart_health_information_log.data_units_written * 512000) }}</dd>
            <dt>Media errors</dt><dd class="num">{{ smart.nvme_smart_health_information_log.media_errors }}</dd>
          </template>
        </dl>
        <table v-if="smartAttrs.length" class="table">
          <thead><tr><th>Attribute</th><th class="r">Value</th><th class="r">Worst</th><th class="r">Thresh</th><th class="r">Raw</th></tr></thead>
          <tbody>
            <tr v-for="a in smartAttrs" :key="a.id"><td>{{ a.name }}</td><td class="r num">{{ a.value }}</td><td class="r num">{{ a.worst }}</td><td class="r num">{{ a.thresh }}</td><td class="r num">{{ a.raw?.string }}</td></tr>
          </tbody>
        </table>
      </div>
    </Drawer>

    <Modal :open="poolOpen" title="Create storage pool" @close="poolOpen = false">
      <div class="form-grid">
        <div class="field"><label>Name</label><input v-model="newPool.name" class="input" placeholder="isos"></div>
        <div class="field"><label>Type</label><select v-model="newPool.type" class="select"><option value="dir">Directory</option><option value="netfs">Network share (NFS/CIFS)</option><option value="logical">LVM volume group</option></select></div>
        <div v-if="newPool.type !== 'logical'" class="field full"><label>Target path</label><input v-model="newPool.target" class="input mono"></div>
        <template v-if="newPool.type === 'netfs'">
          <div class="field"><label>Host</label><input v-model="newPool.sourceHost" class="input" placeholder="nas.lan"></div>
          <div class="field"><label>Export path</label><input v-model="newPool.sourcePath" class="input mono" placeholder="/export/vms"></div>
          <div class="field"><label>Protocol</label><select v-model="newPool.sourceFormat" class="select"><option>nfs</option><option>cifs</option></select></div>
        </template>
        <div v-if="newPool.type === 'logical'" class="field"><label>Volume group</label><input v-model="newPool.sourceName" class="input mono"></div>
      </div>
      <template #foot><button class="btn" @click="poolOpen = false">Cancel</button><button class="btn btn--primary" :disabled="!newPool.name || busy === 'pool'" @click="createPool">Create</button></template>
    </Modal>

    <Modal :open="volOpen" :title="`New volume in ${selectedPool}`" @close="volOpen = false">
      <div class="form-grid">
        <div class="field full"><label>Name</label><input v-model="newVol.name" class="input mono" placeholder="data-disk"></div>
        <div class="field"><label>Size (GiB)</label><input v-model.number="newVol.sizeGiB" type="number" min="1" class="input num"></div>
        <div class="field"><label>Format</label><select v-model="newVol.format" class="select"><option>qcow2</option><option>raw</option></select></div>
      </div>
      <template #foot><button class="btn" @click="volOpen = false">Cancel</button><button class="btn btn--primary" :disabled="!newVol.name || busy === 'vol'" @click="createVol">Create</button></template>
    </Modal>

    <Modal :open="dlOpen" title="Download an image onto the node" @close="dlOpen = false">
      <p class="t2 small">The node fetches the file itself, so the image never passes through your browser.</p>
      <div class="stack mt-16">
        <div class="field"><label>URL</label><input v-model="dlUrl" class="input mono" placeholder="https://cdimage.debian.org/…/debian-12-amd64-netinst.iso"></div>
        <div class="field"><label>File name (optional)</label><input v-model="dlName" class="input mono"></div>
      </div>
      <template #foot><button class="btn" @click="dlOpen = false">Cancel</button><button class="btn btn--primary" :disabled="!/^https?:\/\//.test(dlUrl)" @click="startDownload">Download</button></template>
    </Modal>
  </div>
</template>

<style scoped>
.pool { text-align: left; cursor: pointer; display: block; width: 100%; }
.pool.sel { border-color: var(--text); }
.transfer { padding: 12px 16px; border-bottom: 1px solid var(--line); }
label.btn.disabled { opacity: 0.45; pointer-events: none; }
</style>
