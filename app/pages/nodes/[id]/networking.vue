<script setup lang="ts">
const props = defineProps<{ nodeId: string }>()
const { state } = useLive()
const { confirm } = useUi()
const { busy, run } = useAction()
const caps = computed(() => state.nodes[props.nodeId]?.capabilities || {})
const showVirtual = ref(false)

const ifaces = computed(() => {
  const list = state.telemetry[props.nodeId]?.net || []
  return list.filter((i: any) => showVirtual.value || !['loopback', 'veth', 'tap', 'macvtap'].includes(i.kind) && !i.name.startsWith('vnet'))
})
const hiddenCount = computed(() => (state.telemetry[props.nodeId]?.net || []).length - ifaces.value.length)

const selected = ref<string>('')
watch(ifaces, (l) => { if (!selected.value && l.length) selected.value = (l.find((i: any) => i.kind === 'ethernet' && i.state === 'up') || l[0]).name }, { immediate: true })
const range = ref('live')
const hist = ref<any[]>([])
async function loadHist() {
  if (range.value === 'live' || !selected.value) return
  hist.value = (await api(`/api/nodes/${props.nodeId}/history`, { query: { iface: selected.value, range: range.value } })).points
}
watch([range, selected], loadHist)
const points = computed(() => (range.value === 'live' ? state.ifaces[props.nodeId]?.[selected.value] || [] : hist.value))

const details = ref<any>(null)
async function loadDetails() { details.value = await rpc(props.nodeId, 'network.details').catch(() => null) }
const networks = ref<any[]>([])
async function loadNets() { if (caps.value.libvirt) networks.value = await rpc(props.nodeId, 'net.list').catch(() => []) }
onMounted(() => { loadDetails(); loadNets() })

const routes = computed(() => (details.value?.routes || []).concat(details.value?.routes6 || []).slice(0, 80))

const netOpen = ref(false)
const nn = reactive({ name: '', mode: 'nat', ipv4: '192.168.150.1/24', dhcp: true, dhcpStart: '', dhcpEnd: '', bridge: '', forwardDev: '' })
async function createNet() {
  const ok = await run('net', () => rpc(props.nodeId, 'net.create', { ...nn }), 'Network created')
  if (ok !== undefined) { netOpen.value = false; loadNets() }
}
async function netAction(n: any, action: string) {
  if (action === 'delete' && !(await confirm({ title: `Delete network ${n.name}?`, body: 'VMs attached to it lose connectivity.', confirm: 'Delete', danger: true }))) return
  await run('netact', () => rpc(props.nodeId, 'net.action', { name: n.name, action }))
  loadNets()
}
const leasesFor = ref<any>(null)
const leases = ref<any[]>([])
async function openLeases(n: any) {
  leasesFor.value = n
  leases.value = await rpc(props.nodeId, 'net.leases', { name: n.name }).catch(() => [])
}
</script>

<template>
  <div>
    <div class="section-head">
      <h2 class="section-title">Interfaces</h2>
      <label class="check small"><input v-model="showVirtual" type="checkbox">Show virtual ({{ showVirtual ? 'all' : `${hiddenCount} hidden` }})</label>
    </div>
    <div class="grid grid-auto" style="--min: 290px">
      <InterfaceCard v-for="(i, idx) in ifaces" :key="i.name" :iface="i" :node="nodeId" :index="idx" :selected="selected === i.name" @select="selected = i.name" />
    </div>

    <section v-if="selected" class="section">
      <div class="section-head"><h2 class="section-title mono">{{ selected }}</h2><RangePicker v-model="range" :options="['live', '1h', '6h', '24h', '7d', '30d']" /></div>
      <div class="card">
        <LineChart :points="points" :series="[{ key: 'rx', label: 'Received', color: 'var(--c-rx)' }, { key: 'tx', label: 'Sent', color: 'var(--c-tx)' }]" :format="(v) => rate(v)" :animate-key="range + selected" :height="220" />
      </div>
    </section>

    <section v-if="caps.libvirt" class="section">
      <div class="section-head"><h2 class="section-title">Virtual networks <span class="t3 small">libvirt</span></h2><button class="btn btn--sm" @click="netOpen = true"><Icon name="plus" :size="14" />Create network</button></div>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Name</th><th>State</th><th>Mode</th><th>Bridge</th><th>IPv4</th><th>DHCP</th><th>Autostart</th><th /></tr></thead>
          <tbody>
            <tr v-for="n in networks" :key="n.name">
              <td class="t1">{{ n.name }}</td>
              <td><StatusDot :tone="n.active ? 'ok' : 'off'" :label="n.active ? 'active' : 'inactive'" /></td>
              <td class="mono">{{ n.forward }}{{ n.forwardDev ? ` → ${n.forwardDev}` : '' }}</td>
              <td class="mono">{{ n.bridge }}</td>
              <td class="mono small">{{ n.ips.filter((i: any) => i.family === 'ipv4').map((i: any) => `${i.address}/${i.prefix || i.netmask}`).join(', ') || '–' }}</td>
              <td class="mono small">{{ n.ips.find((i: any) => i.dhcpStart) ? `${n.ips.find((i: any) => i.dhcpStart).dhcpStart} – ${n.ips.find((i: any) => i.dhcpStart).dhcpEnd}` : '–' }}</td>
              <td>{{ n.autostart ? 'yes' : 'no' }}</td>
              <td class="r">
                <div class="row" style="--gap: 4px; justify-content: flex-end">
                  <button class="btn btn--sm btn--ghost" @click="openLeases(n)">Leases</button>
                  <button v-if="n.active" class="btn btn--sm" @click="netAction(n, 'stop')">Stop</button>
                  <button v-else class="btn btn--sm" @click="netAction(n, 'start')">Start</button>
                  <button class="btn btn--sm btn--ghost" @click="netAction(n, n.autostart ? 'autostart-off' : 'autostart-on')">{{ n.autostart ? 'No autostart' : 'Autostart' }}</button>
                  <button class="btn btn--sm btn--danger" @click="netAction(n, 'delete')">Delete</button>
                </div>
              </td>
            </tr>
            <tr v-if="!networks.length"><td colspan="8" class="t3">No virtual networks.</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <div class="grid grid-2 section">
      <div>
        <div class="section-head"><h2 class="section-title">Routes</h2><button class="btn btn--sm btn--ghost" @click="loadDetails"><Icon name="refresh" :size="14" /></button></div>
        <div class="table-wrap" style="max-height: 420px">
          <table class="table">
            <thead><tr><th>Destination</th><th>Gateway</th><th>Device</th><th class="r">Metric</th></tr></thead>
            <tbody>
              <tr v-for="(r, i) in routes" :key="i">
                <td class="mono" :class="{ 'c-info': r.dst === 'default' }">{{ r.dst }}</td>
                <td class="mono">{{ r.gateway || '–' }}</td>
                <td class="mono">{{ r.dev }}</td>
                <td class="r num">{{ r.metric ?? '' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div class="stack">
        <div>
          <div class="section-head"><h2 class="section-title">DNS</h2></div>
          <div class="card mono small"><div v-for="d in details?.dns || []" :key="d" class="t1">{{ d }}</div><div v-if="!details?.dns?.length" class="t3">–</div></div>
        </div>
        <div v-if="details?.wireguard?.length">
          <div class="section-head"><h2 class="section-title">WireGuard peers</h2></div>
          <div class="list">
            <div v-for="p in details.wireguard" :key="p.publicKey" class="list-item" style="display: block">
              <div class="row between"><span class="mono t1 ellipsis">{{ p.publicKey.slice(0, 16) }}…</span><StatusDot :tone="p.latestHandshake && Date.now() / 1000 - p.latestHandshake < 180 ? 'ok' : 'off'" :label="p.latestHandshake ? ago(p.latestHandshake * 1000) : 'never'" /></div>
              <div class="t3 small mono">{{ p.interface }} · {{ p.endpoint || 'no endpoint' }} · {{ p.allowedIps }}</div>
              <div class="small num"><span class="c-rx">↓</span> {{ bytes(p.rx) }} <span class="c-tx">↑</span> {{ bytes(p.tx) }}</div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <Modal :open="netOpen" title="Create virtual network" @close="netOpen = false">
      <div class="form-grid">
        <div class="field"><label>Name</label><input v-model="nn.name" class="input" placeholder="lab"></div>
        <div class="field"><label>Mode</label>
          <select v-model="nn.mode" class="select"><option value="nat">NAT</option><option value="route">Routed</option><option value="open">Open</option><option value="isolated">Isolated</option><option value="bridge">Existing host bridge</option></select>
        </div>
        <template v-if="nn.mode !== 'bridge'">
          <div class="field"><label>IPv4 address / prefix</label><input v-model="nn.ipv4" class="input mono"></div>
          <div class="field"><label>Forward device (optional)</label><input v-model="nn.forwardDev" class="input mono" placeholder="any"></div>
          <div class="field full"><label class="check"><input v-model="nn.dhcp" type="checkbox">DHCP</label></div>
          <template v-if="nn.dhcp">
            <div class="field"><label>Range start</label><input v-model="nn.dhcpStart" class="input mono" placeholder="auto (.100)"></div>
            <div class="field"><label>Range end</label><input v-model="nn.dhcpEnd" class="input mono" placeholder="auto (.254)"></div>
          </template>
        </template>
        <div v-else class="field full"><label>Bridge</label><input v-model="nn.bridge" class="input mono" placeholder="br0"></div>
      </div>
      <template #foot><button class="btn" @click="netOpen = false">Cancel</button><button class="btn btn--primary" :disabled="!nn.name || busy === 'net'" @click="createNet">Create</button></template>
    </Modal>

    <Modal :open="!!leasesFor" :title="`DHCP leases · ${leasesFor?.name}`" @close="leasesFor = null">
      <div v-if="!leases.length" class="t3">No leases.</div>
      <table v-else class="table"><thead><tr><th>Address</th><th>MAC</th><th>Host</th><th>Expires</th></tr></thead>
        <tbody><tr v-for="l in leases" :key="l.mac + l.address"><td class="mono t1">{{ l.address }}</td><td class="mono">{{ l.mac }}</td><td>{{ l.hostname || '–' }}</td><td class="small">{{ l.expires }}</td></tr></tbody>
      </table>
    </Modal>
  </div>
</template>
