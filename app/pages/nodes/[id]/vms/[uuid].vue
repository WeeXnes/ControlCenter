<script setup lang="ts">
const props = defineProps<{ nodeId: string }>()
const route = useRoute()
const uuid = computed(() => String(route.params.uuid))
const { state } = useLive()
const { confirm, toast } = useUi()
const { busy, run } = useAction()

const live = computed(() => (state.vms[props.nodeId] || []).find((v: any) => v.uuid === uuid.value))
const detail = ref<any>(null)
const loadError = ref('')
const tab = ref(String(route.query.tab || 'overview'))
watch(tab, (t) => navigateTo({ query: { ...route.query, tab: t } }, { replace: true }))
useHead({ title: () => live.value?.name || 'VM' })

async function load() {
  try {
    detail.value = await rpc(props.nodeId, 'vm.get', { uuid: uuid.value })
    loadError.value = ''
  } catch (e: any) {
    loadError.value = e.message
  }
}
onMounted(load)
// Re-read details when the state changes (start/stop alter ports, IPs, pending changes).
watch(() => live.value?.state, (s, o) => { if (o && s !== o) load() })

const vm = computed(() => ({ ...(detail.value || {}), ...(live.value || {}) }))
const running = computed(() => vm.value.state === 'running')
const guest = computed(() => (live.value?.guestNode ? state.nodes[live.value.guestNode] : null))

// Live series built client-side from the 5 s VM updates; history comes from the panel.
const liveSeries = ref<any[]>([])
watch(live, (v) => {
  if (!v || v.state !== 'running') return
  liveSeries.value.push({ ts: Date.now(), cpu: v.cpu, mem: v.memoryUsed, rx: v.rxRate, tx: v.txRate, dr: v.diskReadRate, dw: v.diskWriteRate })
  if (liveSeries.value.length > 360) liveSeries.value.shift()
}, { immediate: true })
const range = ref('live')
const hist = ref<any[]>([])
watch(range, async (r) => {
  if (r === 'live') return
  hist.value = (await api(`/api/nodes/${props.nodeId}/history`, { query: { vm: uuid.value, range: r } })).points
})
const points = computed(() => (range.value === 'live' ? liveSeries.value : hist.value))

async function act(action: string, label: string, opts?: { confirm?: string; danger?: boolean }) {
  if (opts?.confirm && !(await confirm({ title: opts.confirm, confirm: label, danger: opts.danger }))) return
  await run(action, () => rpc(props.nodeId, 'vm.action', { uuid: uuid.value, action }))
  setTimeout(load, 1200)
}

// ---------- Delete ----------
const delOpen = ref(false)
const delDisks = ref<string[]>([])
function openDelete() {
  delDisks.value = (detail.value?.disks || []).filter((d: any) => d.device === 'disk' && d.path).map((d: any) => d.path)
  delOpen.value = true
}
async function doDelete() {
  const ok = await run('delete', () => rpc(props.nodeId, 'vm.delete', { uuid: uuid.value, removeStorage: delDisks.value }))
  if (ok !== undefined) {
    toast(`${vm.value.name} deleted`, 'ok')
    navigateTo(`/nodes/${props.nodeId}/vms`)
  }
}

// ---------- Clone ----------
async function clone() {
  const name = prompt('Name of the clone', `${vm.value.name}-clone`)
  if (!name) return
  await run('clone', () => rpc(props.nodeId, 'vm.clone', { uuid: uuid.value, name }), `Cloned to ${name}`)
}

// ---------- Disks ----------
const diskOpen = ref(false)
const pools = ref<any[]>([])
const isos = ref<any[]>([])
const newDisk = reactive({ mode: 'new', device: 'disk', bus: 'virtio', pool: 'default', sizeGiB: 20, path: '', format: 'qcow2', cache: 'none' })
async function openDisk() {
  diskOpen.value = true
  const [p, i] = await Promise.all([rpc(props.nodeId, 'pool.list').catch(() => []), rpc(props.nodeId, 'virt.isos').catch(() => [])])
  pools.value = p.filter((x: any) => x.state === 'running')
  isos.value = i
  if (pools.value.length && !pools.value.find((x) => x.name === newDisk.pool)) newDisk.pool = pools.value[0].name
}
async function addDisk() {
  const ok = await run('disk', () => rpc(props.nodeId, 'vm.disk.add', { uuid: uuid.value, ...newDisk, mode: newDisk.device === 'cdrom' ? 'existing' : newDisk.mode, bus: newDisk.device === 'cdrom' ? 'sata' : newDisk.bus }), 'Disk added')
  if (ok !== undefined) { diskOpen.value = false; load() }
}
async function removeDisk(d: any) {
  let deleteVolume = false
  if (!(await confirm({ title: `Detach ${d.target}?`, body: d.path ? `${d.path}\n\nThe file is kept unless you delete it next.` : undefined, confirm: 'Detach', danger: true }))) return
  if (d.device === 'disk' && d.path) deleteVolume = await confirm({ title: 'Also delete the disk image?', body: `${d.path} will be permanently deleted.`, confirm: 'Delete file', danger: true })
  await run('disk', () => rpc(props.nodeId, 'vm.disk.remove', { uuid: uuid.value, target: d.target, deleteVolume }), 'Disk removed')
  load()
}
const mediaFor = ref<any>(null)
const mediaPath = ref('')
async function openMedia(d: any) {
  mediaFor.value = d
  mediaPath.value = ''
  isos.value = await rpc(props.nodeId, 'virt.isos').catch(() => [])
}
async function changeMedia(eject = false) {
  await run('media', () => rpc(props.nodeId, 'vm.disk.media', { uuid: uuid.value, target: mediaFor.value.target, path: eject ? '' : mediaPath.value }), eject ? 'Ejected' : 'Media inserted')
  mediaFor.value = null
  load()
}

// ---------- NICs ----------
const nicOpen = ref(false)
const networks = ref<any[]>([])
const newNic = reactive({ type: 'network', source: 'default', model: 'virtio', mac: '' })
const bridges = computed(() => (state.telemetry[props.nodeId]?.net || []).filter((i: any) => i.kind === 'bridge').map((i: any) => i.name))
async function openNic() {
  nicOpen.value = true
  networks.value = await rpc(props.nodeId, 'net.list').catch(() => [])
}
async function addNic() {
  const ok = await run('nic', () => rpc(props.nodeId, 'vm.nic.add', { uuid: uuid.value, ...newNic }), 'Interface added')
  if (ok !== undefined) { nicOpen.value = false; load() }
}
async function nicLink(n: any) {
  await run('nic', () => rpc(props.nodeId, 'vm.nic.update', { uuid: uuid.value, mac: n.mac, link: n.link === 'up' ? 'down' : 'up' }))
  load()
}
async function removeNic(n: any) {
  if (!(await confirm({ title: `Remove interface ${n.mac}?`, confirm: 'Remove', danger: true }))) return
  await run('nic', () => rpc(props.nodeId, 'vm.nic.remove', { uuid: uuid.value, mac: n.mac }), 'Interface removed')
  load()
}

// ---------- Snapshots ----------
const snaps = ref<any[]>([])
const snapName = ref('')
const snapDesc = ref('')
async function loadSnaps() { snaps.value = await rpc(props.nodeId, 'vm.snapshot.list', { uuid: uuid.value }).catch(() => []) }
watch(tab, (t) => { if (t === 'snapshots') loadSnaps() }, { immediate: true })
async function createSnap() {
  await run('snap', () => rpc(props.nodeId, 'vm.snapshot.create', { uuid: uuid.value, name: snapName.value || undefined, description: snapDesc.value }), 'Snapshot created')
  snapName.value = ''; snapDesc.value = ''
  loadSnaps()
}
async function revertSnap(s: any) {
  if (!(await confirm({ title: `Revert to ${s.name}?`, body: 'Changes since that snapshot are lost.', confirm: 'Revert', danger: true }))) return
  await run('snap', () => rpc(props.nodeId, 'vm.snapshot.revert', { uuid: uuid.value, name: s.name }), 'Reverted')
  loadSnaps(); load()
}
async function deleteSnap(s: any) {
  if (!(await confirm({ title: `Delete snapshot ${s.name}?`, confirm: 'Delete', danger: true }))) return
  await run('snap', () => rpc(props.nodeId, 'vm.snapshot.delete', { uuid: uuid.value, name: s.name }), 'Snapshot deleted')
  loadSnaps()
}

// ---------- Settings ----------
const cfg = reactive({ vcpus: 1, memoryMiB: 1024, boot: [] as string[], bootMenu: true, autostart: false, description: '', cpuMode: 'host-passthrough', videoModel: 'virtio', rename: '' })
watch(detail, (d) => {
  if (!d) return
  cfg.vcpus = d.maxVcpus
  cfg.memoryMiB = Math.round(d.maxMemory / 1048576)
  cfg.boot = d.boot?.length ? [...d.boot] : ['hd']
  cfg.bootMenu = d.bootMenu
  cfg.autostart = d.autostart
  cfg.description = d.description || ''
  cfg.cpuMode = d.cpuMode === 'host-model' ? 'host-model' : 'host-passthrough'
  cfg.videoModel = d.videoModel || 'virtio'
  cfg.rename = d.name
}, { immediate: true })
const bootDevices = ['hd', 'cdrom', 'network']
function moveBoot(dev: string, dir: -1 | 1) {
  const i = cfg.boot.indexOf(dev)
  const j = i + dir
  if (i < 0 || j < 0 || j >= cfg.boot.length) return
  ;[cfg.boot[i], cfg.boot[j]] = [cfg.boot[j]!, cfg.boot[i]!]
}
function toggleBoot(dev: string) {
  cfg.boot = cfg.boot.includes(dev) ? cfg.boot.filter((b) => b !== dev) : [...cfg.boot, dev]
}
async function saveSettings() {
  const body: any = { uuid: uuid.value, vcpus: cfg.vcpus, memoryMiB: cfg.memoryMiB, boot: cfg.boot, bootMenu: cfg.bootMenu, autostart: cfg.autostart, description: cfg.description, cpuMode: cfg.cpuMode, videoModel: cfg.videoModel }
  if (cfg.rename && cfg.rename !== detail.value?.name) body.rename = cfg.rename
  await run('save', () => rpc(props.nodeId, 'vm.update', body), running.value ? 'Saved. Some changes apply after the next shutdown.' : 'Saved')
  load()
}

const xml = ref('')
const xmlOpen = ref(false)
async function openXml() {
  xml.value = await rpc(props.nodeId, 'vm.xml', { uuid: uuid.value })
  xmlOpen.value = true
}
async function saveXml() {
  const ok = await run('xml', () => rpc(props.nodeId, 'vm.defineXml', { uuid: uuid.value, xml: xml.value }), 'Configuration saved')
  if (ok !== undefined) { xmlOpen.value = false; load() }
}

const consoleMode = ref<'vnc' | 'serial'>('vnc')
watch(detail, (d) => { if (d && !d.hasVnc && d.hasSerial) consoleMode.value = 'serial' })
</script>

<template>
  <div>
    <div class="vm-head">
      <div style="min-width: 0">
        <div class="row" style="--gap: 10px">
          <NuxtLink :to="`/nodes/${nodeId}/vms`" class="btn btn--ghost btn--icon btn--sm" aria-label="Back"><Icon name="chevron-left" /></NuxtLink>
          <h2 class="page-title" style="font-size: 1.8rem">{{ vm.name || '…' }}</h2>
          <StatusDot v-if="vm.state" :tone="vmStateTone(vm.state)" :label="vmStateLabel(vm.state)" :pulse="running" />
          <span v-if="detail?.pendingChanges" class="tag tag--warn" title="Saved settings apply after the VM is shut down and started again">changes pending</span>
        </div>
        <div v-if="guest" class="row small mt-8" style="--gap: 8px; margin-left: 40px">
          <Icon name="link" :size="13" class="c-vm" />Guest daemon <NuxtLink :to="`/nodes/${guest.id}`" class="t1">{{ guest.name }}</NuxtLink>
          <StatusDot :tone="guest.online ? 'ok' : 'off'" />
        </div>
      </div>
      <div class="row-wrap" style="--gap: 6px">
        <button v-if="!running && vm.state !== 'paused'" class="btn btn--primary" :disabled="!!busy" @click="act('start', 'Run')"><Icon name="play" :size="13" />Run</button>
        <template v-if="running">
          <button class="btn" :disabled="!!busy" @click="act('shutdown', 'Shut down')"><Icon name="power" :size="13" />Shut down</button>
          <button class="btn" :disabled="!!busy" @click="act('reboot', 'Reboot')"><Icon name="refresh" :size="13" />Reboot</button>
          <button class="btn" :disabled="!!busy" @click="act('pause', 'Pause')"><Icon name="pause" :size="13" />Pause</button>
          <button class="btn btn--danger" :disabled="!!busy" @click="act('forceoff', 'Force off', { confirm: `Force off ${vm.name}?`, danger: true })">Force off</button>
          <button class="btn btn--danger" :disabled="!!busy" @click="act('reset', 'Force reset', { confirm: `Force reset ${vm.name}?`, danger: true })">Reset</button>
        </template>
        <button v-if="vm.state === 'paused'" class="btn btn--primary" @click="act('resume', 'Resume')"><Icon name="play" :size="13" />Resume</button>
        <button class="btn" :disabled="running || !!busy" title="Requires the VM to be shut off" @click="clone"><Icon name="copy" :size="13" />Clone</button>
        <button class="btn btn--danger" :disabled="!!busy" @click="openDelete"><Icon name="trash" :size="13" />Delete</button>
      </div>
    </div>

    <p v-if="loadError" class="c-bad mt-16">{{ loadError }}</p>

    <nav class="tabs mt-24">
      <button v-for="t in ['overview', 'console', 'disks', 'network', 'snapshots', 'settings']" :key="t" class="tab" :class="{ active: tab === t }" @click="tab = t">
        {{ t[0]!.toUpperCase() + t.slice(1) }}
        <span v-if="t === 'disks' && detail" class="count">{{ detail.disks?.length }}</span>
        <span v-if="t === 'network' && detail" class="count">{{ detail.nics?.length }}</span>
      </button>
    </nav>

    <!-- Overview -->
    <div v-if="tab === 'overview'">
      <div class="stats" style="--n: 4">
        <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-cpu)" />CPU</div><div class="stat-value"><AnimatedNumber :value="running ? vm.cpu : null" :digits="1" /><span class="stat-unit">% of {{ vm.vcpus }} vCPU</span></div></div>
        <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-mem)" />Memory</div><div class="stat-value">{{ running && vm.memoryUsed ? bytesParts(vm.memoryUsed)[0] : '–' }}<span class="stat-unit">{{ running && vm.memoryUsed ? bytesParts(vm.memoryUsed)[1] : '' }} / {{ bytes(vm.memory) }}</span></div></div>
        <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-disk)" />Disk I/O</div><div class="stat-value" style="font-size: 18px">{{ running ? byteRate(vm.diskReadRate) : '–' }}</div><div class="stat-sub num">write {{ running ? byteRate(vm.diskWriteRate) : '–' }}</div></div>
        <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-rx)" />Network</div><div class="stat-value" style="font-size: 18px"><span class="c-rx">↓</span>{{ running ? rate(vm.rxRate) : '–' }}</div><div class="stat-sub num"><span class="c-tx">↑</span> {{ running ? rate(vm.txRate) : '–' }}</div></div>
      </div>
      <div class="section-head mt-24"><h3 class="section-title">Usage</h3><RangePicker v-model="range" :options="['live', '1h', '6h', '24h', '7d']" /></div>
      <div class="grid grid-2">
        <div class="card"><LineChart :points="points" :series="[{ key: 'cpu', label: 'CPU', color: 'var(--c-cpu)' }]" :max="100" :format="(v) => `${Math.round(v)}%`" :animate-key="range" :height="160" /></div>
        <div class="card"><LineChart :points="points" :series="[{ key: 'rx', label: 'Received', color: 'var(--c-rx)' }, { key: 'tx', label: 'Sent', color: 'var(--c-tx)' }]" :format="(v) => rate(v)" :animate-key="range" :height="160" /></div>
        <div class="card"><LineChart :points="points" :series="[{ key: 'mem', label: 'Memory used', color: 'var(--c-mem)' }]" :max="vm.memory" :format="(v) => bytes(v)" :animate-key="range" :height="160" /></div>
        <div class="card"><LineChart :points="points" :series="[{ key: 'dr', label: 'Read', color: 'var(--c-disk)' }, { key: 'dw', label: 'Write', color: 'var(--c-mem)' }]" :format="(v) => byteRate(v)" :animate-key="range" :height="160" /></div>
      </div>
      <ExposedRoutes :vm-host="nodeId" :vm-uuid="uuid" />
      <div class="grid grid-2 section">
        <div class="card">
          <h3 class="section-title" style="margin-bottom: 14px">Configuration</h3>
          <dl class="kv">
            <dt>UUID</dt><dd class="mono small">{{ vm.uuid }}</dd>
            <dt>vCPUs</dt><dd class="num">{{ vm.vcpus }} <span class="t3">(max {{ vm.maxVcpus }}) · {{ detail?.cpuMode }}</span></dd>
            <dt>Memory</dt><dd class="num">{{ bytes(vm.memory) }} <span class="t3">(max {{ bytes(vm.maxMemory) }})</span></dd>
            <dt>Firmware</dt><dd>{{ vm.firmware?.toUpperCase() }} <span class="t3">· {{ vm.machine }} · {{ vm.arch }}</span></dd>
            <dt>Boot order</dt><dd class="mono">{{ detail?.boot?.join(' → ') || '–' }}</dd>
            <dt>Autostart</dt><dd>{{ vm.autostart ? 'On host boot' : 'Off' }}</dd>
            <dt>Guest agent</dt><dd>{{ detail?.hasAgent ? 'Channel configured' : 'Not configured' }}</dd>
            <dt>Console</dt><dd>{{ [detail?.hasVnc && 'VNC', detail?.hasSerial && 'serial'].filter(Boolean).join(' + ') || 'none' }}</dd>
            <dt v-if="vm.description">Description</dt><dd v-if="vm.description">{{ vm.description }}</dd>
          </dl>
        </div>
        <div class="card">
          <h3 class="section-title" style="margin-bottom: 14px">Addresses</h3>
          <div v-if="!(detail?.ips || vm.ips)?.length" class="t3">{{ running ? 'No address reported yet (install qemu-guest-agent or use a libvirt network with DHCP).' : 'The VM is not running.' }}</div>
          <div v-for="ip in detail?.ips || vm.ips" :key="ip.addr" class="row between list-row">
            <span class="mono t1">{{ ip.addr }}</span>
            <span class="t3 small mono">{{ ip.iface }} · {{ ip.source }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- Console -->
    <div v-else-if="tab === 'console'">
      <div class="row between" style="margin-bottom: 12px">
        <div class="btn-group">
          <button :class="{ active: consoleMode === 'vnc' }" :disabled="detail && !detail.hasVnc" @click="consoleMode = 'vnc'">Graphical (VNC)</button>
          <button :class="{ active: consoleMode === 'serial' }" :disabled="detail && !detail.hasSerial" @click="consoleMode = 'serial'">Serial</button>
        </div>
        <span class="t3 small">{{ consoleMode === 'serial' ? 'Press Ctrl+] to detach from the serial console.' : 'The console is tunnelled through the daemon; VNC only listens on the host loopback.' }}</span>
      </div>
      <div v-if="!running" class="card empty">
        The VM is not running.
        <button class="btn btn--primary" @click="act('start', 'Run')"><Icon name="play" :size="13" />Run</button>
      </div>
      <VncConsole v-else-if="consoleMode === 'vnc'" :key="`vnc-${uuid}`" :node="nodeId" :uuid="uuid" :vm-name="vm.name" />
      <XTerm v-else :key="`serial-${uuid}`" :node="nodeId" kind="serial" :params="{ uuid }" :title="`${vm.name} · serial`" height="70vh" />
    </div>

    <!-- Disks -->
    <div v-else-if="tab === 'disks'">
      <div class="section-head"><span class="t2">{{ running ? 'VirtIO disks can be hot-plugged; SATA changes apply on the next boot.' : '' }}</span><button class="btn btn--sm btn--primary" @click="openDisk"><Icon name="plus" :size="14" />Add disk</button></div>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Device</th><th>Bus</th><th>Source</th><th>Format</th><th class="r">Used</th><th class="r">Capacity</th><th /></tr></thead>
          <tbody>
            <tr v-for="d in detail?.disks || []" :key="d.target">
              <td><span class="row" style="--gap: 8px"><Icon :name="d.device === 'cdrom' ? 'cdrom' : 'disk'" :size="14" :class="d.device === 'cdrom' ? 'c-info' : 'c-disk'" /><span class="mono t1">{{ d.target }}</span><span class="t3">{{ d.device }}</span></span></td>
              <td class="mono">{{ d.bus }}</td>
              <td class="mono small wrap-any">{{ d.path || (d.device === 'cdrom' ? 'empty' : '–') }}</td>
              <td class="mono">{{ d.format }}</td>
              <td class="r num">{{ d.allocation ? bytes(d.allocation) : '–' }}</td>
              <td class="r num">{{ d.capacity ? bytes(d.capacity) : '–' }}</td>
              <td class="r">
                <div class="row" style="--gap: 4px; justify-content: flex-end">
                  <button v-if="d.device === 'cdrom'" class="btn btn--sm" @click="openMedia(d)">{{ d.path ? 'Change' : 'Insert' }}</button>
                  <button class="btn btn--sm btn--ghost" @click="removeDisk(d)">Remove</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Network -->
    <div v-else-if="tab === 'network'">
      <div class="section-head"><span /><button class="btn btn--sm btn--primary" @click="openNic"><Icon name="plus" :size="14" />Add interface</button></div>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>MAC</th><th>Type</th><th>Source</th><th>Model</th><th>Host device</th><th>Link</th><th>Addresses</th><th /></tr></thead>
          <tbody>
            <tr v-for="n in detail?.nics || []" :key="n.mac">
              <td class="mono t1">{{ n.mac }}</td>
              <td>{{ n.type }}</td>
              <td class="mono">{{ n.source }}</td>
              <td class="mono">{{ n.model }}</td>
              <td class="mono t3">{{ n.target || '–' }}</td>
              <td><StatusDot :tone="n.link === 'up' ? 'ok' : 'off'" :label="n.link" /></td>
              <td class="mono small">{{ (detail?.ips || []).filter((i: any) => i.mac === n.mac).map((i: any) => i.addr).join(', ') || '–' }}</td>
              <td class="r">
                <div class="row" style="--gap: 4px; justify-content: flex-end">
                  <button class="btn btn--sm" @click="nicLink(n)">{{ n.link === 'up' ? 'Unplug' : 'Plug' }}</button>
                  <button class="btn btn--sm btn--ghost" @click="removeNic(n)">Remove</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Snapshots -->
    <div v-else-if="tab === 'snapshots'">
      <form class="card row-wrap" style="margin-bottom: 16px" @submit.prevent="createSnap">
        <input v-model="snapName" class="input input--sm" style="max-width: 220px" placeholder="Name (optional)">
        <input v-model="snapDesc" class="input input--sm grow" placeholder="Description">
        <button class="btn btn--sm btn--primary" :disabled="busy === 'snap'"><span v-if="busy === 'snap'" class="spin" /><Icon v-else name="camera" :size="14" />Take snapshot</button>
      </form>
      <div v-if="!snaps.length" class="card empty">No snapshots.</div>
      <div v-else class="list">
        <div v-for="s in snaps" :key="s.name" class="list-item">
          <Icon name="camera" :class="s.current ? 'c-vm' : 't3'" />
          <div class="grow">
            <div class="t1">{{ s.name }} <span v-if="s.current" class="tag tag--vm" style="margin-left: 6px">current</span></div>
            <div class="t3 small">{{ dateTime(s.createdAt * 1000) }} · {{ s.state }}{{ s.memory ? ' · with memory' : '' }}{{ s.description ? ` · ${s.description}` : '' }}</div>
          </div>
          <button class="btn btn--sm" @click="revertSnap(s)"><Icon name="history" :size="13" />Revert</button>
          <button class="btn btn--sm btn--ghost" @click="deleteSnap(s)">Delete</button>
        </div>
      </div>
    </div>

    <!-- Settings -->
    <div v-else-if="tab === 'settings'" class="settings stack" style="--gap: 20px">
      <CpuPinning v-if="detail" :node="nodeId" :vm="vm" @saved="load" />
      <div class="card stack" style="--gap: 18px">
        <div class="form-grid">
          <div class="field"><label>Name</label><input v-model="cfg.rename" class="input" :disabled="running"><span v-if="running" class="hint">Shut down to rename.</span></div>
          <div class="field"><label>vCPUs</label><input v-model.number="cfg.vcpus" type="number" min="1" class="input num"></div>
          <div class="field"><label>Memory (MiB)</label><input v-model.number="cfg.memoryMiB" type="number" min="64" step="256" class="input num"><span class="hint">{{ bytes(cfg.memoryMiB * 1048576) }}</span></div>
          <div class="field"><label>CPU mode</label>
            <select v-model="cfg.cpuMode" class="select"><option value="host-passthrough">host-passthrough (fastest)</option><option value="host-model">host-model (migratable)</option></select>
          </div>
          <div class="field"><label>Video</label>
            <select v-model="cfg.videoModel" class="select"><option>virtio</option><option>vga</option><option>qxl</option><option>bochs</option></select>
          </div>
          <div class="field"><label>Autostart</label><label class="check"><input v-model="cfg.autostart" type="checkbox">Start with the host</label></div>
          <div class="field full"><label>Description</label><textarea v-model="cfg.description" class="textarea" rows="2" /></div>
        </div>
        <div class="field">
          <label>Boot order</label>
          <div class="list">
            <div v-for="dev in [...cfg.boot, ...bootDevices.filter((d) => !cfg.boot.includes(d))]" :key="dev" class="list-item" style="padding: 8px 12px">
              <label class="check grow"><input type="checkbox" :checked="cfg.boot.includes(dev)" @change="toggleBoot(dev)">{{ { hd: 'Disk', cdrom: 'CD/DVD', network: 'Network (PXE)' }[dev] || dev }}</label>
              <template v-if="cfg.boot.includes(dev)">
                <button class="btn btn--ghost btn--icon btn--sm" aria-label="Up" @click="moveBoot(dev, -1)"><Icon name="arrowUp" :size="13" /></button>
                <button class="btn btn--ghost btn--icon btn--sm" aria-label="Down" @click="moveBoot(dev, 1)"><Icon name="arrowDown" :size="13" /></button>
              </template>
            </div>
          </div>
          <label class="check mt-8"><input v-model="cfg.bootMenu" type="checkbox">Show the firmware boot menu</label>
        </div>
        <div class="row between">
          <button class="btn" @click="openXml"><Icon name="file" :size="14" />Edit XML</button>
          <button class="btn btn--primary" :disabled="busy === 'save'" @click="saveSettings"><span v-if="busy === 'save'" class="spin" />Save</button>
        </div>
      </div>
    </div>

    <!-- Modals -->
    <Modal :open="delOpen" :title="`Delete ${vm.name}?`" @close="delOpen = false">
      <p class="t2">The VM definition is removed{{ running ? ' and the VM is forced off' : '' }}. Select which disk images to delete as well:</p>
      <div class="stack mt-16" style="--gap: 8px">
        <label v-for="d in (detail?.disks || []).filter((d: any) => d.device === 'disk' && d.path)" :key="d.path" class="check mono small">
          <input v-model="delDisks" type="checkbox" :value="d.path">{{ d.path }} <span class="t3">({{ bytes(d.capacity) }})</span>
        </label>
      </div>
      <template #foot>
        <button class="btn" @click="delOpen = false">Cancel</button>
        <button class="btn btn--danger" :disabled="busy === 'delete'" @click="doDelete"><span v-if="busy === 'delete'" class="spin" />Delete VM{{ delDisks.length ? ` and ${delDisks.length} disk${delDisks.length > 1 ? 's' : ''}` : '' }}</button>
      </template>
    </Modal>

    <Modal :open="diskOpen" title="Add disk" @close="diskOpen = false">
      <div class="stack" style="--gap: 16px">
        <div class="btn-group" style="align-self: flex-start">
          <button :class="{ active: newDisk.device === 'disk' && newDisk.mode === 'new' }" @click="newDisk.device = 'disk'; newDisk.mode = 'new'">New volume</button>
          <button :class="{ active: newDisk.device === 'disk' && newDisk.mode === 'existing' }" @click="newDisk.device = 'disk'; newDisk.mode = 'existing'">Existing image</button>
          <button :class="{ active: newDisk.device === 'cdrom' }" @click="newDisk.device = 'cdrom'">CD/DVD drive</button>
        </div>
        <div v-if="newDisk.device === 'disk' && newDisk.mode === 'new'" class="form-grid">
          <div class="field"><label>Pool</label><select v-model="newDisk.pool" class="select"><option v-for="p in pools" :key="p.name" :value="p.name">{{ p.name }} · {{ bytes(p.available) }} free</option></select></div>
          <div class="field"><label>Size (GiB)</label><input v-model.number="newDisk.sizeGiB" type="number" min="1" class="input num"></div>
          <div class="field"><label>Format</label><select v-model="newDisk.format" class="select"><option>qcow2</option><option>raw</option></select></div>
        </div>
        <div v-if="newDisk.device === 'disk' && newDisk.mode === 'existing'" class="field"><label>Path</label><input v-model="newDisk.path" class="input mono" placeholder="/var/lib/libvirt/images/data.qcow2"></div>
        <div v-if="newDisk.device === 'cdrom'" class="field"><label>ISO (optional)</label>
          <select v-model="newDisk.path" class="select"><option value="">Empty drive</option><option v-for="i in isos.filter((i) => i.kind === 'iso')" :key="i.path" :value="i.path">{{ i.name }}</option></select>
        </div>
        <div v-if="newDisk.device === 'disk'" class="form-grid">
          <div class="field"><label>Bus</label><select v-model="newDisk.bus" class="select"><option>virtio</option><option>sata</option><option>scsi</option><option>usb</option></select></div>
          <div class="field"><label>Cache</label><select v-model="newDisk.cache" class="select"><option>none</option><option>writeback</option><option>writethrough</option><option>directsync</option><option>unsafe</option></select></div>
        </div>
      </div>
      <template #foot>
        <button class="btn" @click="diskOpen = false">Cancel</button>
        <button class="btn btn--primary" :disabled="busy === 'disk'" @click="addDisk"><span v-if="busy === 'disk'" class="spin" />Add</button>
      </template>
    </Modal>

    <Modal :open="!!mediaFor" :title="`Media for ${mediaFor?.target}`" @close="mediaFor = null">
      <div class="field"><label>ISO image</label>
        <select v-model="mediaPath" class="select"><option value="" disabled>Choose an ISO</option><option v-for="i in isos.filter((i) => i.kind === 'iso')" :key="i.path" :value="i.path">{{ i.name }} · {{ bytes(i.size) }}</option></select>
        <input v-model="mediaPath" class="input mono input--sm" placeholder="or a path on the host">
      </div>
      <template #foot>
        <button v-if="mediaFor?.path" class="btn" @click="changeMedia(true)">Eject</button>
        <button class="btn btn--primary" :disabled="!mediaPath" @click="changeMedia()">Insert</button>
      </template>
    </Modal>

    <Modal :open="nicOpen" title="Add network interface" @close="nicOpen = false">
      <div class="form-grid">
        <div class="field"><label>Type</label><select v-model="newNic.type" class="select"><option value="network">Virtual network</option><option value="bridge">Host bridge</option><option value="direct">Direct (macvtap)</option></select></div>
        <div class="field"><label>Source</label>
          <select v-if="newNic.type === 'network'" v-model="newNic.source" class="select"><option v-for="n in networks" :key="n.name" :value="n.name">{{ n.name }}</option></select>
          <select v-else-if="newNic.type === 'bridge'" v-model="newNic.source" class="select"><option v-for="b in bridges" :key="b" :value="b">{{ b }}</option></select>
          <input v-else v-model="newNic.source" class="input mono" placeholder="enp3s0">
        </div>
        <div class="field"><label>Model</label><select v-model="newNic.model" class="select"><option>virtio</option><option>e1000e</option><option>e1000</option><option>rtl8139</option></select></div>
        <div class="field"><label>MAC (optional)</label><input v-model="newNic.mac" class="input mono" placeholder="auto"></div>
      </div>
      <template #foot>
        <button class="btn" @click="nicOpen = false">Cancel</button>
        <button class="btn btn--primary" :disabled="busy === 'nic' || !newNic.source" @click="addNic">Add</button>
      </template>
    </Modal>

    <Modal :open="xmlOpen" title="Domain XML" :width="900" @close="xmlOpen = false">
      <p class="t3 small" style="margin-bottom: 10px">The persistent definition. Saving re-defines the VM; running VMs pick it up after the next shutdown. The UUID must stay the same.</p>
      <textarea v-model="xml" class="textarea mono" spellcheck="false" style="min-height: 60vh; font-size: 12px" />
      <template #foot>
        <button class="btn" @click="xmlOpen = false">Cancel</button>
        <button class="btn btn--primary" :disabled="busy === 'xml'" @click="saveXml">Save XML</button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.vm-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.list-row { padding: 8px 0; border-bottom: 1px solid var(--line); }
.list-row:last-child { border-bottom: 0; }
.settings { max-width: 860px; }
</style>
