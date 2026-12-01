<script setup lang="ts">
// "Create VM" wizard, modelled on cockpit-machines: name, OS, install source, storage, memory, CPUs.
const props = defineProps<{ open: boolean; node: string }>()
const emit = defineEmits<{ close: []; created: [uuid: string] }>()
const { state } = useLive()
const { toast } = useUi()

const loading = ref(false)
const creating = ref(false)
const caps = ref<any>(null)
const osList = ref<any[]>([])
const isos = ref<any[]>([])
const pools = ref<any[]>([])
const networks = ref<any[]>([])

const f = reactive({
  name: '',
  osQuery: '',
  osId: '',
  osFamily: 'linux' as 'linux' | 'windows' | 'other',
  sourceType: 'iso' as 'iso' | 'disk' | 'pxe' | 'none',
  isoPath: '',
  diskPath: '',
  storageType: 'new' as 'new' | 'existing' | 'none',
  pool: 'default',
  sizeGiB: 20,
  existingPath: '',
  memoryMiB: 2048,
  vcpus: 2,
  firmware: 'bios' as 'bios' | 'uefi',
  secureBoot: false,
  tpm: false,
  netType: 'network' as 'network' | 'bridge' | 'direct' | 'none',
  netSource: 'default',
  start: true,
  autostart: false,
})

const hostMem = computed(() => state.telemetry[props.node]?.mem?.total || 0)
const hostThreads = computed(() => state.nodes[props.node]?.cpuThreads || 1)
const bridges = computed(() => (state.telemetry[props.node]?.net || []).filter((i: any) => i.kind === 'bridge' && !i.name.startsWith('virbr')).map((i: any) => i.name))
const physical = computed(() => (state.telemetry[props.node]?.net || []).filter((i: any) => i.kind === 'ethernet' || i.kind === 'wifi').map((i: any) => i.name))

async function load() {
  loading.value = true
  try {
    const [c, os, iso, p, n] = await Promise.all([
      rpc(props.node, 'virt.host').catch(() => null),
      rpc(props.node, 'virt.osList').catch(() => []),
      rpc(props.node, 'virt.isos').catch(() => []),
      rpc(props.node, 'pool.list').catch(() => []),
      rpc(props.node, 'net.list').catch(() => []),
    ])
    caps.value = c
    osList.value = os
    isos.value = iso
    pools.value = p.filter((x: any) => x.state === 'running')
    networks.value = n
    // Disks go to a pool meant for disks (QCOW, then default), never the ISO pool if avoidable.
    const diskPool = pools.value.find((x) => x.name === 'QCOW') || pools.value.find((x) => x.name === 'default') || pools.value.find((x) => !/iso/i.test(x.name)) || pools.value[0]
    if (diskPool) f.pool = diskPool.name
    // VMs go onto the LAN by default when a bridged network exists (e.g. "lan" on virtbr0).
    const bridged = networks.value.find((n: any) => n.forward === 'bridge' && n.active)
    const net = bridged || networks.value.find((n: any) => n.name === f.netSource) || networks.value[0]
    if (net) { f.netType = 'network'; f.netSource = net.name }
    if (!networks.value.length && bridges.value.length) { f.netType = 'bridge'; f.netSource = bridges.value[0] }
    if (c?.uefi) f.firmware = 'uefi'
  } finally {
    loading.value = false
  }
}
watch(() => props.open, (o) => { if (o) load() })

const osMatches = computed(() => {
  const q = f.osQuery.trim().toLowerCase()
  if (!q) return []
  return osList.value.filter((o) => o.name.toLowerCase().includes(q) || o.shortId.toLowerCase().includes(q)).slice(0, 8)
})
function pickOs(o: any) {
  f.osId = o.id
  f.osQuery = o.name
  f.osFamily = /win/i.test(o.family) || /windows/i.test(o.name) ? 'windows' : /linux|bsd|unix/i.test(o.family) ? 'linux' : 'other'
  if (f.osFamily === 'windows') { f.memoryMiB = Math.max(f.memoryMiB, 4096); f.sizeGiB = Math.max(f.sizeGiB, 64); f.firmware = caps.value?.uefi ? 'uefi' : 'bios'; f.tpm = true }
}
watch(() => f.isoPath, (p) => {
  // Suggest a name and OS family from the ISO file name.
  if (!p) return
  const base = p.split('/').pop()!.replace(/\.(iso|img)$/i, '')
  if (!f.name) f.name = base.toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/-+/g, '-').slice(0, 40)
  if (/win/i.test(base)) f.osFamily = 'windows'
})

// ---------- Existing volume picker + "Create qcow2" dialog ----------
const volPool = ref('')
const vols = ref<any[]>([])
async function loadVols() {
  if (!volPool.value) return
  vols.value = (await rpc(props.node, 'vol.list', { pool: volPool.value }).catch(() => [])).filter((v: any) => v.format !== 'iso')
}
watch(volPool, loadVols)
watch(() => f.storageType, (t) => { if (t === 'existing' && !volPool.value && pools.value.length) volPool.value = f.pool })

const qcowOpen = ref(false)
const qcow = reactive({ pool: '', name: '', sizeGiB: 32, format: 'qcow2' as 'qcow2' | 'raw' })
const qcowBusy = ref(false)
function openQcow() {
  qcow.pool = volPool.value || f.pool
  qcow.name = f.name ? `${f.name}.qcow2` : ''
  qcowOpen.value = true
}
const qcowName = computed(() => {
  const n = qcow.name.trim()
  return n && !/\.(qcow2|raw|img)$/i.test(n) ? `${n}.${qcow.format}` : n
})
async function createQcow() {
  qcowBusy.value = true
  try {
    await rpc(props.node, 'vol.create', { pool: qcow.pool, name: qcowName.value, sizeGiB: qcow.sizeGiB, format: qcow.format })
    volPool.value = qcow.pool
    await loadVols()
    const v = vols.value.find((x) => x.name === qcowName.value)
    f.storageType = 'existing'
    if (v) f.existingPath = v.path
    toast(`${qcowName.value} created in ${qcow.pool}`, 'ok')
    qcowOpen.value = false
  } catch (e: any) {
    toast(e.message, 'bad')
  } finally {
    qcowBusy.value = false
  }
}

const memGiB = computed({ get: () => +(f.memoryMiB / 1024).toFixed(1), set: (v: number) => { f.memoryMiB = Math.round(v * 1024) } })
const nameOk = computed(() => /^[A-Za-z0-9][A-Za-z0-9._+\-]{0,63}$/.test(f.name))
const valid = computed(() => nameOk.value && (f.sourceType !== 'iso' || f.isoPath) && (f.sourceType !== 'disk' || f.diskPath) && (f.storageType !== 'existing' || f.existingPath))

async function create() {
  creating.value = true
  try {
    const r = await rpc<{ uuid: string }>(props.node, 'vm.create', {
      name: f.name,
      osId: f.osId || undefined,
      osFamily: f.osFamily,
      memoryMiB: f.memoryMiB,
      vcpus: f.vcpus,
      firmware: f.firmware,
      secureBoot: f.firmware === 'uefi' && f.secureBoot,
      tpm: f.tpm,
      source: { type: f.sourceType, path: f.sourceType === 'iso' ? f.isoPath : f.sourceType === 'disk' ? f.diskPath : undefined },
      storage: f.sourceType === 'disk' ? { type: 'none' } : { type: f.storageType, pool: f.pool, sizeGiB: f.sizeGiB, path: f.existingPath },
      network: { type: f.netType, source: f.netSource },
      start: f.start,
      autostart: f.autostart,
    })
    toast(`${f.name} created`, 'ok')
    emit('created', r.uuid)
    f.name = ''
  } catch (e: any) {
    toast(e.message, 'bad')
  } finally {
    creating.value = false
  }
}
</script>

<template>
  <Modal :open="open" title="Create virtual machine" :width="860" :closable="!creating" @close="emit('close')">
    <div v-if="loading" class="row t2"><span class="spin" />Reading host capabilities…</div>
    <div v-else class="wizard">
      <div class="stack" style="--gap: 18px">
        <div class="field">
          <label>Name</label>
          <input v-model="f.name" class="input" placeholder="web-01" autofocus>
          <span v-if="f.name && !nameOk" class="hint c-bad">Letters, digits, dot, dash, underscore; must start with a letter or digit.</span>
        </div>

        <div class="field">
          <label>Installation type</label>
          <div class="btn-group">
            <button :class="{ active: f.sourceType === 'iso' }" @click="f.sourceType = 'iso'">ISO image</button>
            <button :class="{ active: f.sourceType === 'disk' }" @click="f.sourceType = 'disk'; f.storageType = 'none'">Import disk</button>
            <button :class="{ active: f.sourceType === 'pxe' }" @click="f.sourceType = 'pxe'">Network boot</button>
            <button :class="{ active: f.sourceType === 'none' }" @click="f.sourceType = 'none'">Empty</button>
          </div>
        </div>

        <div v-if="f.sourceType === 'iso'" class="field">
          <label>Installation ISO</label>
          <select v-model="f.isoPath" class="select">
            <option value="" disabled>{{ isos.filter((i) => i.kind === 'iso').length ? 'Choose an ISO on this host' : 'No ISOs found in storage pools' }}</option>
            <option v-for="i in isos.filter((i) => i.kind === 'iso')" :key="i.path" :value="i.path">{{ i.name }} · {{ bytes(i.size) }}</option>
          </select>
          <span class="hint">Upload or download ISOs on the <NuxtLink :to="`/nodes/${node}/storage`" class="t1" @click="emit('close')">Storage</NuxtLink> tab. Or enter a path:</span>
          <input v-model="f.isoPath" class="input mono input--sm" placeholder="/var/lib/libvirt/images/debian.iso">
        </div>
        <div v-if="f.sourceType === 'disk'" class="field">
          <label>Existing disk image</label>
          <select v-model="f.diskPath" class="select">
            <option value="" disabled>Choose a disk image</option>
            <option v-for="i in isos.filter((i) => i.kind === 'disk')" :key="i.path" :value="i.path">{{ i.name }} · {{ bytes(i.size) }}</option>
          </select>
          <input v-model="f.diskPath" class="input mono input--sm" placeholder="/var/lib/libvirt/images/cloud.qcow2">
        </div>

        <div class="field os">
          <label>Operating system</label>
          <input v-model="f.osQuery" class="input" :placeholder="osList.length ? 'Search, e.g. Debian 12, Windows 11, Fedora' : 'osinfo-query not installed: pick a family below'" @input="f.osId = ''">
          <div v-if="osMatches.length && !f.osId" class="os-menu">
            <button v-for="o in osMatches" :key="o.id" class="menu-item" @click="pickOs(o)">{{ o.name }} <span class="t3 mono small">{{ o.shortId }}</span></button>
          </div>
          <div class="btn-group" style="align-self: flex-start">
            <button :class="{ active: f.osFamily === 'linux' }" @click="f.osFamily = 'linux'">Linux / BSD</button>
            <button :class="{ active: f.osFamily === 'windows' }" @click="f.osFamily = 'windows'">Windows</button>
            <button :class="{ active: f.osFamily === 'other' }" @click="f.osFamily = 'other'">Other</button>
          </div>
          <span class="hint">Windows guests get SATA disks, e1000e networking, Hyper-V enlightenments and a TPM.</span>
        </div>

        <div v-if="f.sourceType !== 'disk'" class="field">
          <label>Storage</label>
          <div class="btn-group" style="align-self: flex-start">
            <button :class="{ active: f.storageType === 'new' }" @click="f.storageType = 'new'">New volume</button>
            <button :class="{ active: f.storageType === 'existing' }" @click="f.storageType = 'existing'">Existing</button>
            <button :class="{ active: f.storageType === 'none' }" @click="f.storageType = 'none'">No disk</button>
          </div>
          <div v-if="f.storageType === 'new'" class="form-grid mt-8">
            <div class="field">
              <label>Pool</label>
              <select v-model="f.pool" class="select">
                <option v-for="p in pools" :key="p.name" :value="p.name">{{ p.name }} · {{ bytes(p.available) }} free</option>
              </select>
            </div>
            <div class="field">
              <label>Size (GiB)</label>
              <input v-model.number="f.sizeGiB" type="number" min="1" class="input num">
            </div>
          </div>
          <div v-if="f.storageType === 'existing'" class="stack mt-8" style="--gap: 8px">
            <div class="row">
              <select v-model="volPool" class="select select--sm" style="width: 150px"><option v-for="p in pools" :key="p.name" :value="p.name">{{ p.name }}</option></select>
              <select v-model="f.existingPath" class="select select--sm grow">
                <option value="" disabled>{{ vols.length ? 'Choose a disk image' : 'No disk images in this pool' }}</option>
                <option v-for="v in vols" :key="v.path" :value="v.path">{{ v.name }} · {{ bytes(v.capacity) }}</option>
              </select>
            </div>
            <input v-model="f.existingPath" class="input mono input--sm" placeholder="/var/lib/libvirt/images/disk.qcow2">
          </div>
          <button class="btn btn--sm mt-8" style="align-self: flex-start" @click="openQcow"><Icon name="plus" :size="13" />Create qcow2…</button>
        </div>
      </div>

      <div class="stack" style="--gap: 18px">
        <div class="field">
          <label class="row between"><span>Memory</span><span class="num t3">host {{ bytes(hostMem) }}</span></label>
          <div class="row">
            <input v-model.number="memGiB" type="range" min="0.5" :max="Math.max(1, Math.floor(hostMem / 1073741824))" step="0.5" class="grow range" :style="{ '--c': 'var(--c-mem)' }">
            <input v-model.number="memGiB" type="number" step="0.5" min="0.25" class="input num" style="width: 90px">
            <span class="t3">GiB</span>
          </div>
        </div>
        <div class="field">
          <label class="row between"><span>vCPUs</span><span class="num t3">host {{ hostThreads }} threads</span></label>
          <div class="row">
            <input v-model.number="f.vcpus" type="range" min="1" :max="Math.max(hostThreads, 2)" step="1" class="grow range" :style="{ '--c': 'var(--c-cpu)' }">
            <input v-model.number="f.vcpus" type="number" min="1" class="input num" style="width: 90px">
          </div>
        </div>
        <div class="field">
          <label>Firmware</label>
          <div class="btn-group" style="align-self: flex-start">
            <button :class="{ active: f.firmware === 'bios' }" @click="f.firmware = 'bios'">BIOS</button>
            <button :class="{ active: f.firmware === 'uefi' }" :disabled="caps && !caps.uefi" @click="f.firmware = 'uefi'">UEFI</button>
          </div>
          <div v-if="f.firmware === 'uefi'" class="row-wrap mt-8">
            <label class="check"><input v-model="f.secureBoot" type="checkbox">Secure Boot</label>
            <label class="check"><input v-model="f.tpm" type="checkbox">TPM 2.0</label>
          </div>
          <span v-if="caps && !caps.uefi" class="hint">UEFI needs OVMF/edk2 on the host.</span>
        </div>
        <div class="field">
          <label>Network</label>
          <select v-model="f.netSource" class="select" @change="f.netType = networks.find((n) => n.name === f.netSource) ? 'network' : bridges.includes(f.netSource) ? 'bridge' : 'direct'">
            <optgroup v-if="networks.length" label="Virtual networks">
              <option v-for="n in networks" :key="n.name" :value="n.name">{{ n.name }} · {{ n.forward }}{{ n.active ? '' : ' (inactive)' }}</option>
            </optgroup>
            <optgroup v-if="bridges.length" label="Host bridges">
              <option v-for="b in bridges" :key="b" :value="b">{{ b }}</option>
            </optgroup>
            <optgroup v-if="physical.length" label="Direct (macvtap)">
              <option v-for="p in physical" :key="p" :value="p">{{ p }}</option>
            </optgroup>
          </select>
          <label class="check small"><input type="checkbox" :checked="f.netType === 'none'" @change="f.netType = ($event.target as HTMLInputElement).checked ? 'none' : 'network'">No network</label>
        </div>
        <div class="divider" style="margin: 0" />
        <label class="check"><input v-model="f.start" type="checkbox">Start the VM after creating it</label>
        <label class="check"><input v-model="f.autostart" type="checkbox">Start when the host boots</label>
        <div class="summary small">
          <div class="micro">Summary</div>
          <div class="t2 mt-8">
            <span class="t1">{{ f.name || 'unnamed' }}</span> · {{ f.vcpus }} vCPU · {{ memGiB }} GiB ·
            {{ f.storageType === 'new' && f.sourceType !== 'disk' ? `${f.sizeGiB} GiB qcow2 in ${f.pool}` : f.sourceType === 'disk' ? 'imported disk' : f.storageType === 'existing' ? 'existing disk' : 'no disk' }} ·
            {{ f.firmware.toUpperCase() }} · q35 · VNC console
          </div>
        </div>
      </div>
    </div>
    <template #foot>
      <button class="btn" :disabled="creating" @click="emit('close')">Cancel</button>
      <button class="btn btn--primary" :disabled="!valid || creating" @click="create"><span v-if="creating" class="spin" />{{ f.start ? 'Create and run' : 'Create' }}</button>
    </template>
  </Modal>

  <Modal :open="qcowOpen" title="Create disk image" :width="480" @close="qcowOpen = false">
    <div class="form-grid">
      <div class="field"><label>Pool</label><select v-model="qcow.pool" class="select"><option v-for="p in pools" :key="p.name" :value="p.name">{{ p.name }} · {{ bytes(p.available) }} free</option></select></div>
      <div class="field"><label>Format</label><select v-model="qcow.format" class="select"><option value="qcow2">qcow2 (thin, snapshots)</option><option value="raw">raw</option></select></div>
      <div class="field full"><label>File name</label><input v-model="qcow.name" class="input mono" placeholder="test1.qcow2"><span v-if="qcowName" class="hint">Creates <code>{{ qcowName }}</code></span></div>
      <div class="field"><label>Size (GiB)</label><input v-model.number="qcow.sizeGiB" type="number" min="1" class="input num"></div>
    </div>
    <p class="t3 small mt-16">The new image is selected as this VM's disk.</p>
    <template #foot>
      <button class="btn" @click="qcowOpen = false">Cancel</button>
      <button class="btn btn--primary" :disabled="!qcow.pool || !qcowName || qcowBusy" @click="createQcow"><span v-if="qcowBusy" class="spin" />Create</button>
    </template>
  </Modal>
</template>

<style scoped>
.wizard { display: grid; grid-template-columns: 1.15fr 1fr; gap: 32px; }
.os { position: relative; }
.os-menu { position: absolute; top: 66px; left: 0; right: 0; background: var(--surface); border: 1px solid var(--line-strong); border-radius: 10px; padding: 4px; z-index: 5; }
.menu-item { display: flex; justify-content: space-between; width: 100%; text-align: left; background: none; border: 0; padding: 7px 10px; border-radius: 6px; color: var(--text); cursor: pointer; }
.menu-item:hover { background: var(--surface-2); }
.summary { border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; }
.range { accent-color: var(--c); }
@media (max-width: 860px) { .wizard { grid-template-columns: minmax(0, 1fr); } }
</style>
