<script setup lang="ts">
// One network interface: kind, state, addresses and a live rx/tx graph.
const props = defineProps<{ iface: any; node: string; nodeName?: string; index?: number; selected?: boolean }>()
const emit = defineEmits<{ select: [] }>()
const { state } = useLive()
const series = computed(() => state.ifaces[props.node]?.[props.iface.name] || [])
const up = computed(() => props.iface.state === 'up' || (props.iface.state === 'unknown' && (props.iface.rxRate > 0 || props.iface.addrs?.length)))
const kindColor: Record<string, string> = {
  ethernet: 'var(--c-cpu)', wifi: 'var(--c-rx)', bridge: 'var(--c-vm)', wireguard: 'var(--c-mem)', tun: 'var(--c-mem)', vlan: 'var(--c-disk)',
  bond: 'var(--c-disk)', veth: 'var(--text-3)', loopback: 'var(--text-3)', tap: 'var(--c-vm)', macvtap: 'var(--c-vm)', vxlan: 'var(--c-tx)',
}
const color = computed(() => kindColor[props.iface.kind] || 'var(--text-3)')
const ipv4 = computed(() => (props.iface.addrs || []).filter((a: any) => a.family === 'inet'))
const ipv6 = computed(() => (props.iface.addrs || []).filter((a: any) => a.family === 'inet6' && a.scope !== 'link'))
const peak = computed(() => Math.max(1, ...series.value.map((p) => Math.max(p.rx, p.tx))))
</script>

<template>
  <div class="card iface rise" :class="{ sel: selected }" :style="{ '--i': index ?? 0, '--k': color }" @click="emit('select')">
    <div class="row between">
      <div class="row" style="--gap: 10px; min-width: 0">
        <StatusDot :tone="up ? 'ok' : 'off'" :pulse="up && (iface.rxRate + iface.txRate) > 0" />
        <span class="t1 mono ellipsis">{{ iface.name }}</span>
        <span class="kind"><i class="legend-dot" :style="{ background: color }" />{{ iface.kind }}</span>
      </div>
      <span v-if="nodeName" class="t3 small ellipsis">{{ nodeName }}</span>
      <span v-else-if="iface.speed" class="num small t3">{{ iface.speed >= 1000 ? `${iface.speed / 1000} Gb/s` : `${iface.speed} Mb/s` }}</span>
    </div>
    <div class="rates">
      <div>
        <div class="micro"><span class="c-rx">↓</span> In</div>
        <div class="num t1 val">{{ rateParts(iface.rxRate)[0] }}<span class="u">{{ rateParts(iface.rxRate)[1] }}</span></div>
      </div>
      <div>
        <div class="micro"><span class="c-tx">↑</span> Out</div>
        <div class="num t1 val">{{ rateParts(iface.txRate)[0] }}<span class="u">{{ rateParts(iface.txRate)[1] }}</span></div>
      </div>
    </div>
    <div class="graph">
      <Sparkline :values="series.map((p) => p.rx)" color="var(--c-rx)" :height="40" :max="peak * 1.1" />
      <Sparkline class="over" :values="series.map((p) => p.tx)" color="var(--c-tx)" :height="40" :max="peak * 1.1" :fill="false" />
    </div>
    <div class="addrs mono small">
      <div v-for="a in ipv4" :key="a.addr" class="t1">{{ a.addr }}/{{ a.prefix }}</div>
      <div v-for="a in ipv6.slice(0, 2)" :key="a.addr" class="t3 ellipsis">{{ a.addr }}/{{ a.prefix }}</div>
      <div v-if="!ipv4.length && !ipv6.length" class="t3">{{ iface.master ? `enslaved to ${iface.master}` : 'no address' }}</div>
    </div>
    <div class="row between small t3 foot">
      <span class="mono">{{ iface.mac || '–' }}</span>
      <span class="num">{{ bytes(iface.rxBytes) }} ↓ · {{ bytes(iface.txBytes) }} ↑</span>
    </div>
    <div v-if="iface.rxErrors || iface.txErrors || iface.rxDropped > 1000" class="small c-warn">{{ iface.rxErrors + iface.txErrors }} errors · {{ iface.rxDropped + iface.txDropped }} dropped</div>
  </div>
</template>

<style scoped>
.iface { display: flex; flex-direction: column; gap: 12px; cursor: pointer; position: relative; overflow: hidden; }
.iface::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 2px; background: var(--k); opacity: 0.8; }
.iface:hover { border-color: var(--line-strong); }
.iface.sel { border-color: var(--text); }
.kind { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-2); font-family: var(--mono); }
.rates { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.val { font-size: 19px; letter-spacing: -0.02em; }
.u { font-size: 11px; color: var(--text-3); margin-left: 4px; }
.graph { position: relative; height: 40px; }
.graph .over { position: absolute; inset: 0; }
.addrs { min-height: 20px; }
.foot { border-top: 1px solid var(--line); padding-top: 10px; }
</style>
