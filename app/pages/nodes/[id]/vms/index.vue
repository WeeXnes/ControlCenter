<script setup lang="ts">
const props = defineProps<{ nodeId: string }>()
const { state } = useLive()
const route = useRoute()
const vms = computed(() => (state.vms[props.nodeId] || []).slice().sort((a: any, b: any) => Number(b.state === 'running') - Number(a.state === 'running') || a.name.localeCompare(b.name)))
const creating = ref(route.query.create === '1')
const { busy, run } = useAction()
const filter = ref('')
const shown = computed(() => vms.value.filter((v: any) => !filter.value || v.name.toLowerCase().includes(filter.value.toLowerCase())))

const totals = computed(() => {
  const r = vms.value.filter((v: any) => v.state === 'running')
  return {
    running: r.length,
    vcpus: r.reduce((a: number, v: any) => a + v.vcpus, 0),
    mem: r.reduce((a: number, v: any) => a + v.memory, 0),
    rx: r.reduce((a: number, v: any) => a + (v.rxRate || 0), 0),
    tx: r.reduce((a: number, v: any) => a + (v.txRate || 0), 0),
  }
})
const host = computed(() => state.telemetry[props.nodeId])

async function act(v: any, action: string) {
  await run(`${v.uuid}:${action}`, () => rpc(props.nodeId, 'vm.action', { uuid: v.uuid, action }))
}
const caps = computed(() => state.nodes[props.nodeId]?.capabilities || {})
const checking = ref(false)
async function recheck() {
  checking.value = true
  try {
    await rpc(props.nodeId, 'host.info')
    await rpc(props.nodeId, 'vm.list').catch(() => null)
  } catch {} finally { checking.value = false }
}
function onCreated(uuid: string) {
  creating.value = false
  navigateTo(`/nodes/${props.nodeId}/vms/${uuid}?tab=console`)
}
</script>

<template>
  <div v-if="!caps.libvirt || !caps.root" class="card setup">
    <div class="row" style="--gap: 12px"><Icon name="vm" :size="20" class="c-vm" /><h3 class="section-title">{{ !caps.root ? 'The daemon is not running as root' : 'libvirt was not found on this node' }}</h3></div>
    <p class="t2">
      <template v-if="!caps.root">Managing VMs, services and packages needs root. Run the daemon through its service (<code>sudo controlcenter-daemon join …</code> sets that up), not as a normal user.</template>
      <template v-else>The daemon manages VMs through <code>virsh</code> on <code>qemu:///system</code>. Install libvirt and QEMU on this node and start the system daemon:</template>
    </p>
    <template v-if="caps.root">
      <div class="micro">Arch</div>
      <pre class="codebox">sudo pacman -S libvirt qemu-base virt-install edk2-ovmf swtpm dnsmasq osinfo-db
sudo systemctl enable --now libvirtd.service</pre>
      <div class="micro">Debian / Ubuntu</div>
      <pre class="codebox">sudo apt install libvirt-daemon-system qemu-system-x86 virtinst ovmf swtpm-tools
sudo systemctl enable --now libvirtd</pre>
      <div class="micro">Fedora</div>
      <pre class="codebox">sudo dnf install @virtualization edk2-ovmf swtpm
sudo systemctl enable --now libvirtd</pre>
      <p class="t3 small">Already installed? <code>virsh</code> must be on the daemon's PATH and <code>virsh -c qemu:///system list</code> must work as root.</p>
    </template>
    <div class="row"><button class="btn btn--primary" :disabled="checking" @click="recheck"><span v-if="checking" class="spin" /><Icon v-else name="refresh" :size="14" />Check again</button></div>
  </div>
  <div v-else>
    <div class="stats" style="--n: 4">
      <div class="stat"><div class="micro"><StatusDot tone="ok" />Running</div><div class="stat-value">{{ totals.running }}<span class="stat-unit">/ {{ vms.length }}</span></div></div>
      <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-cpu)" />vCPUs allocated</div><div class="stat-value">{{ totals.vcpus }}<span class="stat-unit">/ {{ state.nodes[nodeId]?.cpuThreads }} threads</span></div></div>
      <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-mem)" />Memory allocated</div><div class="stat-value">{{ bytesParts(totals.mem)[0] }}<span class="stat-unit">{{ bytesParts(totals.mem)[1] }} / {{ bytes(host?.mem?.total) }}</span></div></div>
      <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-rx)" />VM traffic</div><div class="stat-value" style="font-size: 20px"><span class="c-rx">↓</span>{{ rate(totals.rx) }}</div><div class="stat-sub num"><span class="c-tx">↑</span> {{ rate(totals.tx) }}</div></div>
    </div>

    <div class="section-head mt-24">
      <input v-model="filter" class="input input--sm" style="max-width: 260px" placeholder="Filter VMs">
      <div class="row">
        <NuxtLink :to="`/nodes/${nodeId}/storage`" class="btn btn--sm"><Icon name="disk" :size="14" />Storage pools</NuxtLink>
        <NuxtLink :to="`/nodes/${nodeId}/networking`" class="btn btn--sm"><Icon name="network" :size="14" />Virtual networks</NuxtLink>
        <button class="btn btn--primary btn--sm" @click="creating = true"><Icon name="plus" :size="14" />Create VM</button>
      </div>
    </div>

    <div v-if="state.ready && !vms.length" class="card empty">
      <p>No virtual machines on this host yet.</p>
      <button class="btn btn--primary" @click="creating = true">Create a VM</button>
    </div>
    <div v-else class="table-wrap">
      <table class="table">
        <thead>
          <tr><th>Name</th><th>State</th><th>Guest daemon</th><th class="r">vCPU</th><th class="r">CPU</th><th class="r">Memory</th><th class="r">Disk I/O</th><th class="r">Network</th><th>Addresses</th><th /></tr>
        </thead>
        <TransitionGroup name="list" tag="tbody">
          <tr v-for="v in shown" :key="v.uuid" class="clickable" @click="navigateTo(`/nodes/${nodeId}/vms/${v.uuid}`)">
            <td>
              <div class="t1">{{ v.name }}</div>
              <div class="t3 small row" style="--gap: 6px"><span class="mono">{{ v.firmware.toUpperCase() }}</span><span v-if="v.autostart" class="c-info">autostart</span></div>
            </td>
            <td><StatusDot :tone="vmStateTone(v.state)" :label="vmStateLabel(v.state)" :pulse="v.state === 'running'" /></td>
            <td>
              <NuxtLink v-if="v.guestNode && state.nodes[v.guestNode]" :to="`/nodes/${v.guestNode}`" class="row" style="--gap: 6px" @click.stop>
                <StatusDot :tone="state.nodes[v.guestNode]!.online ? 'ok' : 'off'" />{{ state.nodes[v.guestNode]!.name }}
              </NuxtLink>
              <span v-else class="t3">–</span>
            </td>
            <td class="r num">{{ v.vcpus }}</td>
            <td class="r" style="width: 120px">
              <template v-if="v.state === 'running'">
                <div class="num" :style="{ color: usageColor(v.cpu, 'var(--c-cpu)') }">{{ v.cpu.toFixed(1) }}%</div>
                <UsageBar :value="v.cpu" color="var(--c-cpu)" />
              </template>
              <span v-else class="t3">–</span>
            </td>
            <td class="r num">
              <span class="c-mem">{{ v.state === 'running' && v.memoryUsed ? bytes(v.memoryUsed) : '' }}</span>
              <span class="t3">{{ v.state === 'running' && v.memoryUsed ? ' / ' : '' }}{{ bytes(v.memory) }}</span>
            </td>
            <td class="r num small">{{ v.state === 'running' ? `${byteRate(v.diskReadRate)} · ${byteRate(v.diskWriteRate)}` : '–' }}</td>
            <td class="r num small">
              <template v-if="v.state === 'running'"><span class="c-rx">↓</span>{{ rate(v.rxRate) }} <span class="c-tx">↑</span>{{ rate(v.txRate) }}</template>
              <span v-else class="t3">–</span>
            </td>
            <td class="mono small">{{ (v.ips || []).map((i: any) => i.addr.split('/')[0]).join(', ') || '–' }}</td>
            <td class="r" @click.stop>
              <div class="row" style="--gap: 4px; justify-content: flex-end">
                <button v-if="v.state !== 'running' && v.state !== 'paused'" class="btn btn--sm" :disabled="busy === `${v.uuid}:start`" @click="act(v, 'start')"><Icon name="play" :size="12" />Run</button>
                <button v-if="v.state === 'running'" class="btn btn--sm" :disabled="busy === `${v.uuid}:shutdown`" @click="act(v, 'shutdown')"><Icon name="power" :size="12" />Shut down</button>
                <button v-if="v.state === 'paused'" class="btn btn--sm" @click="act(v, 'resume')"><Icon name="play" :size="12" />Resume</button>
                <NuxtLink v-if="v.state === 'running'" :to="`/nodes/${nodeId}/vms/${v.uuid}?tab=console`" class="btn btn--sm btn--ghost btn--icon" title="Console"><Icon name="vm" :size="14" /></NuxtLink>
              </div>
            </td>
          </tr>
        </TransitionGroup>
      </table>
    </div>
    <p v-if="state.vms[nodeId] === undefined" class="t3 small mt-16">Waiting for the VM list from libvirt…</p>

    <VmCreate :open="creating" :node="nodeId" @close="creating = false" @created="onCreated" />
  </div>
</template>

<style scoped>
.setup { display: flex; flex-direction: column; gap: 14px; max-width: 820px; }
.setup .micro { margin-bottom: -6px; }
</style>
