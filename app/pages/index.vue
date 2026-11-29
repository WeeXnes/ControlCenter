<script setup lang="ts">
useHead({ title: 'Overview' })
const { state, nodeList } = useLive()

const online = computed(() => nodeList.value.filter((n) => n.online))
const allVms = computed(() => Object.entries(state.vms).flatMap(([host, list]) => (list || []).map((v: any) => ({ ...v, host }))))
const running = computed(() => allVms.value.filter((v) => v.state === 'running'))
const avgCpu = computed(() => (online.value.length ? online.value.reduce((a, n) => a + (n.live?.cpu ?? 0), 0) / online.value.length : null))
const memUsed = computed(() => online.value.reduce((a, n) => a + (n.live?.memUsed ?? 0), 0))
const memTotal = computed(() => online.value.reduce((a, n) => a + (n.live?.memTotal ?? 0), 0))
const rx = computed(() => online.value.reduce((a, n) => a + (n.live?.rx ?? 0), 0))
const tx = computed(() => online.value.reduce((a, n) => a + (n.live?.tx ?? 0), 0))

// Fleet throughput: sum each node's live series, aligned to 2 s buckets.
const fleet = computed(() => {
  const buckets = new Map<number, { ts: number; rx: number; tx: number; cpu: number; n: number }>()
  for (const n of online.value) {
    for (const p of state.series[n.id] || []) {
      const k = Math.round(p.ts / 2000) * 2000
      const b = buckets.get(k) || { ts: k, rx: 0, tx: 0, cpu: 0, n: 0 }
      b.rx += p.rx; b.tx += p.tx; b.cpu += p.cpu; b.n++
      buckets.set(k, b)
    }
  }
  return [...buckets.values()].sort((a, b) => a.ts - b.ts).slice(-300).map((b) => ({ ...b, cpu: b.cpu / Math.max(1, b.n) }))
})

const nodesOrdered = computed(() => {
  // Hypervisors first, then standalone nodes, then guests (which also appear under their host).
  return [...nodeList.value].sort((a, b) => Number(!!a.boundTo) - Number(!!b.boundTo) || b.vms.total - a.vms.total || Number(b.online) - Number(a.online))
})
const [memU, memUnit] = [computed(() => bytesParts(memUsed.value)[0]), computed(() => bytesParts(memUsed.value)[1])]
</script>

<template>
  <div class="content content--wide">
    <div class="page-head">
      <div>
        <h1 class="page-title">Overview</h1>
        <p class="lede">Every node and virtual machine, live.</p>
      </div>
      <div class="row">
        <NuxtLink to="/logs" class="btn"><Icon name="logs" :size="14" />Collect logs</NuxtLink>
        <NuxtLink to="/settings?tab=nodes&add=1" class="btn btn--primary"><Icon name="plus" :size="14" />Add node</NuxtLink>
      </div>
    </div>

    <div class="stats" style="--n: 5">
      <div class="stat">
        <div class="micro"><StatusDot tone="ok" />Nodes online</div>
        <div class="stat-value">{{ online.length }}<span class="stat-unit">/ {{ nodeList.length }}</span></div>
      </div>
      <div class="stat">
        <div class="micro"><i class="legend-dot" style="background: var(--c-vm)" />VMs running</div>
        <div class="stat-value">{{ running.length }}<span class="stat-unit">/ {{ allVms.length }}</span></div>
      </div>
      <div class="stat">
        <div class="micro"><i class="legend-dot" style="background: var(--c-cpu)" />Average CPU</div>
        <div class="stat-value"><AnimatedNumber :value="avgCpu" :digits="1" /><span class="stat-unit">%</span></div>
      </div>
      <div class="stat">
        <div class="micro"><i class="legend-dot" style="background: var(--c-mem)" />Memory in use</div>
        <div class="stat-value">{{ memU }}<span class="stat-unit">{{ memUnit }} / {{ bytes(memTotal) }}</span></div>
      </div>
      <div class="stat">
        <div class="micro"><i class="legend-dot" style="background: var(--c-rx)" />Throughput</div>
        <div class="stat-value" style="font-size: 20px"><span class="c-rx">↓</span>{{ rate(rx) }}</div>
        <div class="stat-sub num"><span class="c-tx">↑</span> {{ rate(tx) }}</div>
      </div>
    </div>

    <div class="grid grid-2 mt-24">
      <div class="card">
        <div class="card-head"><h3 class="section-title">Fleet network</h3><span class="micro">live</span></div>
        <LineChart :points="fleet" :series="[{ key: 'rx', label: 'Received', color: 'var(--c-rx)' }, { key: 'tx', label: 'Sent', color: 'var(--c-tx)' }]" :format="(v) => rate(v)" :height="170" />
      </div>
      <div class="card">
        <div class="card-head"><h3 class="section-title">Fleet CPU</h3><span class="micro">average · live</span></div>
        <LineChart :points="fleet" :series="[{ key: 'cpu', label: 'CPU', color: 'var(--c-cpu)' }]" :max="100" :format="(v) => `${Math.round(v)}%`" :height="170" />
      </div>
    </div>

    <section class="section">
      <div class="section-head"><h2 class="section-title">Nodes</h2></div>
      <div v-if="!state.ready" class="grid grid-auto" style="--min: 320px">
        <div v-for="i in 3" :key="i" class="skeleton" style="height: 220px" />
      </div>
      <div v-else-if="nodeList.length === 0" class="card onboard">
        <div>
          <h3 class="section-title">Add your first node</h3>
          <p class="t2 mt-8">Virtual machines, services, storage, terminals and logs all live under a node. A node is any server running <code>controlcenter-daemon</code>, including the one this panel runs on.</p>
        </div>
        <JoinNode initial-target="local" @joined="(id) => navigateTo(`/nodes/${id}`)" />
      </div>
      <div v-else class="grid grid-auto" style="--min: 320px">
        <NodeCard v-for="(n, i) in nodesOrdered" :key="n.id" :node="n" :index="i" />
      </div>
    </section>

    <section v-if="allVms.length" class="section">
      <div class="section-head"><h2 class="section-title">Virtual machines</h2></div>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Name</th><th>State</th><th>Host</th><th>Guest daemon</th><th class="r">vCPU</th><th class="r">CPU</th><th class="r">Memory</th><th>Addresses</th></tr></thead>
          <tbody>
            <tr v-for="v in allVms" :key="v.uuid" class="clickable" @click="navigateTo(`/nodes/${v.host}/vms/${v.uuid}`)">
              <td class="t1">{{ v.name }}</td>
              <td><StatusDot :tone="vmStateTone(v.state)" :label="vmStateLabel(v.state)" :pulse="v.state === 'running'" /></td>
              <td>{{ state.nodes[v.host]?.name }}</td>
              <td>
                <NuxtLink v-if="v.guestNode && state.nodes[v.guestNode]" :to="`/nodes/${v.guestNode}`" class="row" style="--gap: 6px" @click.stop>
                  <StatusDot :tone="state.nodes[v.guestNode]!.online ? 'ok' : 'off'" />{{ state.nodes[v.guestNode]!.name }}
                </NuxtLink>
                <span v-else class="t3">–</span>
              </td>
              <td class="r num">{{ v.vcpus }}</td>
              <td class="r num" :style="{ color: v.state === 'running' ? usageColor(v.cpu, 'var(--text)') : undefined }">{{ v.state === 'running' ? pct(v.cpu, 1) : '–' }}</td>
              <td class="r num">{{ bytes(v.memory) }}</td>
              <td class="mono small">{{ (v.ips || []).map((i: any) => i.addr.split('/')[0]).join(', ') || '–' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

<style scoped>
.onboard { display: grid; grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.4fr); gap: 32px; padding: 28px; }
@media (max-width: 900px) { .onboard { grid-template-columns: minmax(0, 1fr); } }
</style>
