<script setup lang="ts">
useHead({ title: 'Network monitor' })
const { state, nodeList } = useLive()

const nodeFilter = ref('all')
const kindFilter = ref('all')
const showVirtual = ref(false)
const sort = ref<'traffic' | 'name'>('traffic')
const group = ref(true)
const q = ref('')

const all = computed(() => nodeList.value.filter((n) => n.online).flatMap((n) => (state.telemetry[n.id]?.net || []).map((i: any) => ({ ...i, node: n.id, nodeName: n.name }))))
const kinds = computed(() => [...new Set(all.value.map((i) => i.kind))].sort())
const virtualKinds = ['loopback', 'veth', 'tap', 'macvtap']
const filtered = computed(() => all.value.filter((i) =>
  (nodeFilter.value === 'all' || i.node === nodeFilter.value) &&
  (kindFilter.value === 'all' || i.kind === kindFilter.value) &&
  (showVirtual.value || kindFilter.value !== 'all' || (!virtualKinds.includes(i.kind) && !i.name.startsWith('vnet'))) &&
  (!q.value || `${i.name} ${i.nodeName} ${(i.addrs || []).map((a: any) => a.addr).join(' ')}`.toLowerCase().includes(q.value.toLowerCase())),
).sort((a, b) => (sort.value === 'traffic' ? b.rxRate + b.txRate - (a.rxRate + a.txRate) : a.nodeName.localeCompare(b.nodeName) || a.name.localeCompare(b.name))))

const grouped = computed(() => {
  const m = new Map<string, { node: string; name: string; list: any[] }>()
  for (const i of filtered.value) {
    if (!m.has(i.node)) m.set(i.node, { node: i.node, name: i.nodeName, list: [] })
    m.get(i.node)!.list.push(i)
  }
  return [...m.values()]
})

// Physical-ish totals so bridges and their ports aren't counted twice.
const edge = computed(() => all.value.filter((i) => !i.master && !['loopback', 'veth', 'bridge', 'tap', 'macvtap'].includes(i.kind)))
const totalRx = computed(() => edge.value.reduce((a, i) => a + i.rxRate, 0))
const totalTx = computed(() => edge.value.reduce((a, i) => a + i.txRate, 0))
const upCount = computed(() => all.value.filter((i) => i.state === 'up').length)
const errors = computed(() => all.value.reduce((a, i) => a + (i.rxErrors || 0) + (i.txErrors || 0), 0))

const top = computed(() => [...edge.value].sort((a, b) => b.rxRate + b.txRate - (a.rxRate + a.txRate)).slice(0, 8))
const topMax = computed(() => Math.max(1, ...top.value.map((i) => i.rxRate + i.txRate)))

// Subnet map: which nodes share which IPv4 networks.
function networkOf(addr: string, prefix: number) {
  const p = addr.split('.').map(Number)
  if (p.length !== 4) return null
  const n = ((p[0]! << 24) | (p[1]! << 16) | (p[2]! << 8) | p[3]!) >>> 0
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0
  const net = (n & mask) >>> 0
  return `${net >>> 24}.${(net >> 16) & 255}.${(net >> 8) & 255}.${net & 255}/${prefix}`
}
const subnets = computed(() => {
  const m = new Map<string, { cidr: string; members: { node: string; nodeName: string; iface: string; addr: string; kind: string }[] }>()
  for (const i of all.value) {
    if (i.kind === 'loopback') continue
    for (const a of i.addrs || []) {
      if (a.family !== 'inet' || a.prefix >= 32) continue
      const cidr = networkOf(a.addr, a.prefix)
      if (!cidr) continue
      if (!m.has(cidr)) m.set(cidr, { cidr, members: [] })
      m.get(cidr)!.members.push({ node: i.node, nodeName: i.nodeName, iface: i.name, addr: a.addr, kind: i.kind })
    }
  }
  return [...m.values()].sort((a, b) => b.members.length - a.members.length)
})

const selected = ref<{ node: string; iface: string } | null>(null)
const selPoints = computed(() => (selected.value ? state.ifaces[selected.value.node]?.[selected.value.iface] || [] : []))
const selIface = computed(() => (selected.value ? all.value.find((i) => i.node === selected.value!.node && i.name === selected.value!.iface) : null))
</script>

<template>
  <div class="content content--wide">
    <div class="page-head">
      <div>
        <h1 class="page-title">Network monitor</h1>
        <p class="lede">Every interface on every node, with live throughput and the subnets they share.</p>
      </div>
    </div>

    <div class="stats" style="--n: 5">
      <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-rx)" />Total in</div><div class="stat-value">{{ rateParts(totalRx)[0] }}<span class="stat-unit">{{ rateParts(totalRx)[1] }}</span></div></div>
      <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-tx)" />Total out</div><div class="stat-value">{{ rateParts(totalTx)[0] }}<span class="stat-unit">{{ rateParts(totalTx)[1] }}</span></div></div>
      <div class="stat"><div class="micro"><StatusDot tone="ok" />Interfaces up</div><div class="stat-value">{{ upCount }}<span class="stat-unit">/ {{ all.length }}</span></div></div>
      <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-cpu)" />Subnets</div><div class="stat-value">{{ subnets.length }}</div></div>
      <div class="stat"><div class="micro"><i class="legend-dot" :style="{ background: errors ? 'var(--warning)' : 'var(--text-3)' }" />Errors</div><div class="stat-value" :class="{ 'c-warn': errors }">{{ errors }}</div></div>
    </div>

    <div class="grid grid-2 mt-24">
      <div class="card">
        <div class="card-head"><h3 class="section-title">Top interfaces</h3><span class="micro">live</span></div>
        <div class="stack" style="--gap: 10px">
          <button v-for="i in top" :key="i.node + i.name" class="talker" @click="selected = { node: i.node, iface: i.name }">
            <div class="row between small"><span class="mono t1">{{ i.nodeName }} <span class="t3">·</span> {{ i.name }}</span><span class="num"><span class="c-rx">↓</span>{{ rate(i.rxRate) }} <span class="c-tx">↑</span>{{ rate(i.txRate) }}</span></div>
            <div class="split">
              <span :style="{ width: `${(i.rxRate / topMax) * 100}%`, background: 'var(--c-rx)' }" />
              <span :style="{ width: `${(i.txRate / topMax) * 100}%`, background: 'var(--c-tx)' }" />
            </div>
          </button>
          <div v-if="!top.length" class="t3 small">No traffic data yet.</div>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h3 class="section-title">Subnets</h3><span class="micro">IPv4</span></div>
        <div class="subnets">
          <div v-for="s in subnets.slice(0, 12)" :key="s.cidr" class="subnet">
            <div class="row between"><span class="mono t1">{{ s.cidr }}</span><span class="num t3 small">{{ s.members.length }}</span></div>
            <div class="row-wrap mt-8" style="--gap: 6px">
              <button v-for="m in s.members" :key="m.node + m.iface + m.addr" class="tag chip" :title="`${m.iface} · ${m.addr}`" @click="selected = { node: m.node, iface: m.iface }">
                <i class="legend-dot" :style="{ background: m.kind === 'wireguard' || m.kind === 'tun' ? 'var(--c-mem)' : m.kind === 'bridge' ? 'var(--c-vm)' : 'var(--c-cpu)' }" />{{ m.nodeName }} <span class="t3">.{{ m.addr.split('.').pop() }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <Transition name="fade">
      <section v-if="selected && selIface" class="section">
        <div class="section-head">
          <h2 class="section-title"><span class="mono">{{ selIface.nodeName }} · {{ selIface.name }}</span></h2>
          <div class="row"><NuxtLink :to="`/nodes/${selected.node}/networking`" class="btn btn--sm">Open node networking</NuxtLink><button class="btn btn--sm btn--ghost btn--icon" @click="selected = null"><Icon name="x" :size="14" /></button></div>
        </div>
        <div class="card"><LineChart :points="selPoints" :series="[{ key: 'rx', label: 'Received', color: 'var(--c-rx)' }, { key: 'tx', label: 'Sent', color: 'var(--c-tx)' }]" :format="(v) => rate(v)" :animate-key="selected.node + selected.iface" :height="200" /></div>
      </section>
    </Transition>

    <section class="section">
      <div class="section-head">
        <h2 class="section-title">Interfaces</h2>
        <div class="row-wrap">
          <input v-model="q" class="input input--sm" style="width: 200px" placeholder="Search name or IP">
          <select v-model="nodeFilter" class="select select--sm" style="width: 170px"><option value="all">All nodes</option><option v-for="n in nodeList" :key="n.id" :value="n.id">{{ n.name }}</option></select>
          <select v-model="kindFilter" class="select select--sm" style="width: 140px"><option value="all">All kinds</option><option v-for="k in kinds" :key="k">{{ k }}</option></select>
          <div class="btn-group"><button :class="{ active: sort === 'traffic' }" @click="sort = 'traffic'">by traffic</button><button :class="{ active: sort === 'name' }" @click="sort = 'name'">by name</button></div>
          <label class="check small"><input v-model="group" type="checkbox">Group by node</label>
          <label class="check small"><input v-model="showVirtual" type="checkbox">Virtual</label>
        </div>
      </div>
      <template v-if="group">
        <div v-for="g in grouped" :key="g.node" style="margin-bottom: 28px">
          <NuxtLink :to="`/nodes/${g.node}/networking`" class="row micro" style="--gap: 8px; margin-bottom: 10px"><StatusDot tone="ok" />{{ g.name }} · {{ g.list.length }}</NuxtLink>
          <div class="grid grid-auto" style="--min: 290px">
            <InterfaceCard v-for="(i, idx) in g.list" :key="i.name" :iface="i" :node="g.node" :index="idx" :selected="selected?.node === g.node && selected?.iface === i.name" @select="selected = { node: g.node, iface: i.name }" />
          </div>
        </div>
      </template>
      <div v-else class="grid grid-auto" style="--min: 290px">
        <InterfaceCard v-for="(i, idx) in filtered" :key="i.node + i.name" :iface="i" :node="i.node" :node-name="i.nodeName" :index="idx" :selected="selected?.node === i.node && selected?.iface === i.name" @select="selected = { node: i.node, iface: i.name }" />
      </div>
      <div v-if="!filtered.length" class="card empty">{{ all.length ? 'No interfaces match the filters.' : 'No online nodes.' }}</div>
    </section>
  </div>
</template>

<style scoped>
.talker { background: none; border: 0; padding: 0; text-align: left; cursor: pointer; color: inherit; display: block; width: 100%; }
.talker:hover .mono { text-decoration: underline; text-underline-offset: 3px; }
.split { display: flex; gap: 2px; height: 6px; margin-top: 6px; background: var(--surface-3); border-radius: 99px; overflow: hidden; }
.split span { display: block; height: 100%; transition: width 600ms var(--ease); }
.subnets { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; max-height: 340px; overflow: auto; }
.subnet { border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
.chip { cursor: pointer; background: none; }
.chip:hover { border-color: var(--text-3); color: var(--text); }
</style>
