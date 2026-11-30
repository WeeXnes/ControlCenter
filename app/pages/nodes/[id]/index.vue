<script setup lang="ts">
const props = defineProps<{ nodeId: string }>()
const { state } = useLive()
const node = computed(() => state.nodes[props.nodeId]!)
const t = computed(() => state.telemetry[props.nodeId])
const range = ref('live')
const history = ref<any[]>([])
const loading = ref(false)
const { confirm } = useUi()
const { run } = useAction()

async function loadHistory() {
  if (range.value === 'live') return
  loading.value = true
  try {
    const r = await api<{ points: any[] }>(`/api/nodes/${props.nodeId}/history`, { query: { range: range.value } })
    history.value = r.points
  } finally {
    loading.value = false
  }
}
watch(range, loadHistory)
let timer: any
onMounted(() => { timer = setInterval(() => { if (range.value !== 'live') loadHistory() }, 60_000) })
onBeforeUnmount(() => clearInterval(timer))

const points = computed(() => (range.value === 'live' ? state.series[props.nodeId] || [] : history.value))
const hostInfo = ref<any>(null)
onMounted(async () => { hostInfo.value = (await api(`/api/nodes/${props.nodeId}`)).host })

const mem = computed(() => t.value?.mem)
const temps = computed(() => (t.value?.temps || []).slice().sort((a: any, b: any) => b.c - a.c).slice(0, 8))
const cores = computed<number[]>(() => t.value?.cpuCores || [])

async function kill(p: any) {
  if (!(await confirm({ title: `Stop ${p.name} (PID ${p.pid})?`, body: 'Sends SIGTERM to the process.', confirm: 'Send SIGTERM', danger: true }))) return
  await run('kill', () => rpc(props.nodeId, 'host.kill', { pid: p.pid, signal: 'TERM' }), 'Signal sent')
}

// Binding a daemon to the VM it runs in.
const host = computed(() => (node.value.boundTo ? state.nodes[node.value.boundTo.host] : null))
const bindOpen = ref(false)
const bindChoice = ref('')
const vmChoices = computed(() => Object.entries(state.vms).filter(([h]) => h !== props.nodeId).flatMap(([h, list]) => (list || []).map((v: any) => ({ value: `${h}|${v.uuid}`, label: `${v.name} on ${state.nodes[h]?.name || h}` }))))
async function setBind(mode: 'auto' | 'none' | 'manual') {
  const body: any = { mode }
  if (mode === 'manual') {
    const [h, u] = bindChoice.value.split('|')
    body.host = h; body.uuid = u
  }
  await run('bind', () => api(`/api/nodes/${props.nodeId}`, { method: 'PATCH', body: { bind: body } }), 'Binding updated')
  bindOpen.value = false
  await useLive().refresh()
}

const fmtRate = (v: number) => rate(v)
const fmtBytes = (v: number) => bytes(v)
</script>

<template>
  <div v-if="!node.online || !t" class="card empty">{{ node.online ? 'Waiting for telemetry…' : 'Offline. History is still available below.' }}</div>
  <template v-if="t && node.online">
    <div class="ov-top">
      <div class="card rings">
        <Ring :value="t.cpu" color="var(--c-cpu)" label="CPU" :sub="t.cpuFreqMhz ? `${(t.cpuFreqMhz / 1000).toFixed(2)} GHz` : undefined" />
        <Ring :value="mem?.percent" color="var(--c-mem)" label="Memory" :sub="bytes(mem?.used)" />
        <Ring :value="node.live?.disk" color="var(--c-disk)" label="Root disk" :sub="bytes(t.mounts?.find((m: any) => m.mount === '/')?.free) + ' free'" />
      </div>
      <div class="stats" style="--n: 4; border: 0">
        <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-swap)" />Load</div><div class="stat-value">{{ (t.load?.[0] ?? 0).toFixed(2) }}</div><div class="stat-sub num">{{ (t.load?.[1] ?? 0).toFixed(2) }} · {{ (t.load?.[2] ?? 0).toFixed(2) }}</div></div>
        <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-rx)" />Network</div><div class="stat-value" style="font-size: 20px"><span class="c-rx">↓</span>{{ rate(node.live?.rx) }}</div><div class="stat-sub num"><span class="c-tx">↑</span> {{ rate(node.live?.tx) }}</div></div>
        <div class="stat"><div class="micro">Uptime</div><div class="stat-value">{{ duration(t.uptime) }}</div><div class="stat-sub">{{ t.processCount }} processes</div></div>
        <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-temp)" />Temperature</div><div class="stat-value" :style="{ color: (node.live?.temp ?? 0) > 85 ? 'var(--danger)' : undefined }">{{ node.live?.temp ? Math.round(node.live.temp) : '–' }}<span class="stat-unit">°C</span></div><div class="stat-sub">{{ temps.length }} sensors</div></div>
      </div>
    </div>
  </template>

  <section class="section">
    <div class="section-head">
      <h2 class="section-title">Usage</h2>
      <div class="row"><span v-if="loading" class="spin" /><RangePicker v-model="range" /></div>
    </div>
    <div class="grid grid-2">
      <div class="card"><div class="card-head"><span class="micro">CPU</span></div>
        <LineChart :points="points" :series="[{ key: 'cpu', label: 'CPU', color: 'var(--c-cpu)' }]" :max="100" :format="(v) => `${Math.round(v)}%`" :animate-key="range" :legend="false" />
      </div>
      <div class="card"><div class="card-head"><span class="micro">Memory</span></div>
        <LineChart :points="points" :series="[{ key: 'memUsed', label: 'Used', color: 'var(--c-mem)' }, { key: 'swap', label: 'Swap', color: 'var(--c-swap)', area: false }]" :max="mem?.total" :format="fmtBytes" :animate-key="range" />
      </div>
      <div class="card"><div class="card-head"><span class="micro">Network</span></div>
        <LineChart :points="points" :series="[{ key: 'rx', label: 'Received', color: 'var(--c-rx)' }, { key: 'tx', label: 'Sent', color: 'var(--c-tx)' }]" :format="fmtRate" :animate-key="range" />
      </div>
      <div class="card"><div class="card-head"><span class="micro">Disk I/O</span></div>
        <LineChart :points="points" :series="[{ key: 'dr', label: 'Read', color: 'var(--c-disk)' }, { key: 'dw', label: 'Write', color: 'var(--c-mem)' }]" :format="(v) => byteRate(v)" :animate-key="range" />
      </div>
    </div>
  </section>

  <template v-if="t && node.online">
    <section class="section">
      <div class="section-head"><h2 class="section-title">CPU cores</h2><span class="micro">{{ cores.length }} threads · {{ node.cpuModel }}</span></div>
      <div class="cores">
        <div v-for="(c, i) in cores" :key="i" class="core" :title="`CPU ${i}: ${c.toFixed(1)}%`">
          <div class="core-fill" :style="{ height: `${c}%`, background: usageColor(c, 'var(--c-cpu)') }" />
          <span class="num">{{ i }}</span>
        </div>
      </div>
    </section>

    <div class="grid grid-2 section">
      <div>
        <div class="section-head"><h2 class="section-title">Filesystems</h2></div>
        <div class="list">
          <div v-for="m in t.mounts" :key="m.mount + m.device" class="list-item" style="display: block">
            <div class="row between">
              <span class="row" style="--gap: 8px; min-width: 0"><span class="t1 mono ellipsis">{{ m.mount }}</span><span class="tag">{{ m.fs }}</span></span>
              <span class="num small"><span class="t1">{{ bytes(m.used) }}</span> <span class="t3">/ {{ bytes(m.total) }}</span></span>
            </div>
            <UsageBar class="mt-8" :value="m.percent" color="var(--c-disk)" />
            <div class="t3 small mono ellipsis mt-8">{{ m.device }}</div>
          </div>
        </div>
      </div>
      <div>
        <div class="section-head"><h2 class="section-title">System</h2></div>
        <div class="card">
          <dl class="kv">
            <dt>Hostname</dt><dd class="mono">{{ hostInfo?.hostname }}</dd>
            <dt>OS</dt><dd>{{ hostInfo?.os }}</dd>
            <dt>Kernel</dt><dd class="mono">{{ hostInfo?.kernel }} ({{ hostInfo?.arch }})</dd>
            <dt>CPU</dt><dd>{{ hostInfo?.cpuModel }} · {{ hostInfo?.cpuThreads }} threads</dd>
            <dt>Memory</dt><dd class="num">{{ bytes(mem?.total) }} <span class="t3">· {{ bytes(mem?.cached) }} cached · swap {{ bytes(mem?.swapUsed) }} / {{ bytes(mem?.swapTotal) }}</span></dd>
            <dt>Booted</dt><dd>{{ hostInfo?.bootTime ? dateTime(hostInfo.bootTime * 1000) : '–' }}</dd>
            <dt>Virtualization</dt><dd>{{ hostInfo?.identity?.virtualization || 'none' }}<span v-if="hostInfo?.identity?.productName" class="t3"> · {{ hostInfo.identity.sysVendor }} {{ hostInfo.identity.productName }}</span></dd>
            <dt>SMBIOS UUID</dt><dd class="mono small">{{ hostInfo?.identity?.productUuid || '–' }}</dd>
            <dt>Daemon</dt><dd class="mono">{{ hostInfo?.daemonVersion }}<span class="t3"> · {{ hostInfo?.capabilities?.root ? 'root' : 'unprivileged' }}</span></dd>
          </dl>
          <div v-if="temps.length" class="divider" />
          <div v-if="temps.length" class="temps">
            <div v-for="tp in temps" :key="tp.chip + tp.label" class="row between small">
              <span class="t2 ellipsis">{{ tp.chip }} · {{ tp.label }}</span>
              <span class="num" :style="{ color: tp.c > 85 ? 'var(--danger)' : tp.c > 70 ? 'var(--warning)' : 'var(--c-temp)' }">{{ tp.c.toFixed(0) }}°C</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </template>

  <ExposedRoutes :node-id="nodeId" />

  <section class="section">
    <div class="section-head"><h2 class="section-title">Virtual machine binding</h2></div>
    <div class="card row-wrap between">
      <div v-if="node.boundTo" class="row" style="--gap: 12px">
        <Icon name="link" class="c-vm" />
        <div>
          <div class="t1">Runs inside <NuxtLink v-if="host" :to="`/nodes/${host.id}/vms/${node.boundTo.uuid}`" class="c-vm">{{ node.boundTo.vmName }}</NuxtLink> on {{ host?.name || 'an offline host' }}</div>
          <div class="t3 small">{{ node.boundTo.mode === 'manual' ? 'Bound manually' : node.boundTo.via === 'uuid' ? 'Matched automatically by SMBIOS UUID' : 'Matched automatically by MAC address' }}</div>
        </div>
      </div>
      <div v-else class="t2">{{ node.bindMode === 'none' ? 'Automatic VM matching is turned off for this node.' : 'Not running inside a VM managed here, or not matched yet.' }}</div>
      <div class="row">
        <button v-if="node.boundTo || node.bindMode === 'none'" class="btn btn--sm" @click="setBind(node.bindMode === 'none' ? 'auto' : 'none')">
          <Icon :name="node.bindMode === 'none' ? 'link' : 'unlink'" :size="14" />{{ node.bindMode === 'none' ? 'Match automatically' : 'Unbind' }}
        </button>
        <button class="btn btn--sm" @click="bindOpen = true"><Icon name="vm" :size="14" />Bind to VM…</button>
      </div>
    </div>
  </section>

  <section v-if="t && node.online" class="section">
    <div class="section-head"><h2 class="section-title">Top processes</h2><span class="micro">by CPU · live</span></div>
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th>Process</th><th>User</th><th class="r">PID</th><th class="r">CPU</th><th class="r">Memory</th><th /></tr></thead>
        <TransitionGroup name="list" tag="tbody">
          <tr v-for="p in t.processes" :key="p.pid">
            <td class="t1 mono">{{ p.name }}</td>
            <td>{{ p.user }}</td>
            <td class="r num">{{ p.pid }}</td>
            <td class="r num" :style="{ color: usageColor(p.cpu / Math.max(1, cores.length) * 4, 'var(--c-cpu)') }">{{ p.cpu.toFixed(1) }}%</td>
            <td class="r num c-mem">{{ bytes(p.rss) }}</td>
            <td class="r"><button class="btn btn--ghost btn--sm" @click="kill(p)">Stop</button></td>
          </tr>
        </TransitionGroup>
      </table>
    </div>
  </section>

  <Modal :open="bindOpen" title="Bind to a virtual machine" @close="bindOpen = false">
    <p class="t2">Show this node as the guest of a VM. Usually this happens automatically when the SMBIOS UUID matches.</p>
    <div class="field mt-16">
      <label>Virtual machine</label>
      <select v-model="bindChoice" class="select">
        <option value="" disabled>Choose a VM</option>
        <option v-for="c in vmChoices" :key="c.value" :value="c.value">{{ c.label }}</option>
      </select>
    </div>
    <template #foot>
      <button class="btn" @click="setBind('auto')">Reset to automatic</button>
      <button class="btn btn--primary" :disabled="!bindChoice" @click="setBind('manual')">Bind</button>
    </template>
  </Modal>
</template>

<style scoped>
.ov-top { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 24px; align-items: center; }
.rings { display: flex; gap: 22px; padding: 18px 22px; }
.cores { display: grid; grid-template-columns: repeat(auto-fill, minmax(34px, 1fr)); gap: 6px; }
.core { position: relative; height: 58px; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; background: var(--surface); }
.core-fill { position: absolute; left: 0; right: 0; bottom: 0; opacity: 0.85; transition: height 700ms var(--ease), background-color 300ms; }
.core span { position: absolute; top: 3px; left: 0; right: 0; text-align: center; font-size: 10px; color: var(--text-3); }
.temps { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 24px; }
@media (max-width: 1100px) { .ov-top { grid-template-columns: minmax(0, 1fr); } .rings { justify-content: space-around; flex-wrap: wrap; } }
</style>
