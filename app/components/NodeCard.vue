<script setup lang="ts">
const props = defineProps<{ node: any; index?: number }>()
const { state } = useLive()
const series = computed(() => state.series[props.node.id] || [])
const cpuVals = computed(() => series.value.map((p) => p.cpu))
const netVals = computed(() => series.value.map((p) => p.rx + p.tx))
const host = computed(() => (props.node.boundTo ? state.nodes[props.node.boundTo.host] : null))
const l = computed(() => props.node.live)
</script>

<template>
  <NuxtLink :to="`/nodes/${node.id}`" class="card card--hover node-card rise" :style="{ '--i': index ?? 0 }">
    <div class="row between">
      <div class="row" style="--gap: 10px; min-width: 0">
        <StatusDot :tone="node.online ? 'ok' : 'off'" :pulse="node.online" />
        <div style="min-width: 0">
          <div class="t1 ellipsis name">{{ node.name }}</div>
          <div class="t3 small ellipsis">{{ node.os || 'Unknown OS' }}</div>
        </div>
      </div>
      <div class="row" style="--gap: 6px">
        <span v-if="node.vms.total" class="tag tag--vm" :title="`${node.vms.running} of ${node.vms.total} VMs running`"><Icon name="vm" :size="12" />{{ node.vms.running }}/{{ node.vms.total }}</span>
        <span v-if="node.boundTo" class="tag tag--vm" :title="`Runs inside VM ${node.boundTo.vmName}${host ? ' on ' + host.name : ''}`">VM</span>
      </div>
    </div>

    <template v-if="l">
      <div class="metrics">
        <div>
          <div class="micro row" style="--gap: 6px"><i class="legend-dot" style="background: var(--c-cpu)" />CPU</div>
          <div class="num t1 big"><AnimatedNumber :value="l.cpu" />%</div>
          <UsageBar :value="l.cpu" color="var(--c-cpu)" />
        </div>
        <div>
          <div class="micro row" style="--gap: 6px"><i class="legend-dot" style="background: var(--c-mem)" />Memory</div>
          <div class="num t1 big"><AnimatedNumber :value="l.mem" />%</div>
          <UsageBar :value="l.mem" color="var(--c-mem)" />
        </div>
        <div>
          <div class="micro row" style="--gap: 6px"><i class="legend-dot" style="background: var(--c-disk)" />Disk</div>
          <div class="num t1 big"><AnimatedNumber :value="l.disk" />%</div>
          <UsageBar :value="l.disk" color="var(--c-disk)" />
        </div>
      </div>
      <div class="sparks">
        <Sparkline :values="cpuVals" color="var(--c-cpu)" :max="100" :height="28" />
        <Sparkline :values="netVals" color="var(--c-rx)" :height="28" />
      </div>
      <div class="row between small t3 foot">
        <span class="num"><span class="c-rx">↓</span> {{ rate(l.rx) }} <span class="c-tx" style="margin-left: 6px">↑</span> {{ rate(l.tx) }}</span>
        <span class="num">up {{ duration(l.uptime) }}</span>
      </div>
    </template>
    <div v-else class="t3 small offline">Offline · last seen {{ ago(node.lastSeen) }}</div>
  </NuxtLink>
</template>

<style scoped>
.node-card { display: flex; flex-direction: column; gap: 16px; }
.name { font-weight: 500; font-size: 15px; }
.metrics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
.metrics .big { font-size: 20px; letter-spacing: -0.02em; margin: 2px 0 6px; }
.sparks { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
.foot { border-top: 1px solid var(--line); padding-top: 12px; }
.offline { padding: 26px 0 12px; }
</style>
