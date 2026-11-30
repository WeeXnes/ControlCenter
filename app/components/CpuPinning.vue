<script setup lang="ts">
// CPU pinning editor: host CPUs grouped by physical core (hyper-thread siblings together).
// Pick a vCPU (or the emulator threads), then click host CPUs to pin it there.
const props = defineProps<{ node: string; vm: any }>()
const emit = defineEmits<{ saved: [] }>()
const { state } = useLive()
const { busy, run } = useAction()

const topo = ref<any[]>([])
onMounted(async () => { topo.value = await rpc(props.node, 'virt.cpuTopology').catch(() => []) })

const vcpuCount = computed(() => props.vm.maxVcpus || props.vm.vcpus || 1)
// Selection per vCPU index; key -1 is the emulator threads.
const sel = reactive<Record<number, number[]>>({})
const active = ref(0)

function parse(set?: string | null): number[] {
  if (!set) return []
  const out = new Set<number>()
  for (const part of set.split(',')) {
    if (part.startsWith('^')) { out.delete(+part.slice(1)); continue }
    const [a, b] = part.split('-').map(Number)
    for (let i = a!; i <= (b ?? a!); i++) out.add(i)
  }
  return [...out].sort((x, y) => x - y)
}
function fmt(list: number[]): string {
  const s = [...list].sort((a, b) => a - b)
  const out: string[] = []
  for (let i = 0; i < s.length; i++) {
    let j = i
    while (j + 1 < s.length && s[j + 1] === s[j]! + 1) j++
    out.push(j > i ? `${s[i]}-${s[j]}` : `${s[i]}`)
    i = j
  }
  return out.join(',')
}
function load() {
  for (const k of Object.keys(sel)) delete sel[+k]
  const p = props.vm.pinning || {}
  for (const v of p.vcpus || []) sel[v.vcpu] = parse(v.cpuset)
  if (p.emulator) sel[-1] = parse(p.emulator)
}
watch(() => props.vm.uuid, load, { immediate: true })

// Host CPUs pinned by other VMs on this host.
const others = computed(() => {
  const m = new Map<number, string[]>()
  for (const v of state.vms[props.node] || []) {
    if (v.uuid === props.vm.uuid) continue
    for (const pin of v.pinning?.vcpus || []) for (const c of parse(pin.cpuset)) m.set(c, [...(m.get(c) || []), v.name])
  }
  return m
})

const cores = computed(() => {
  const groups = new Map<string, { key: string; socket: number; core: number; node: number; cpus: number[] }>()
  for (const c of topo.value) {
    const key = `${c.socket}:${c.core}`
    if (!groups.has(key)) groups.set(key, { key, socket: c.socket, core: c.core, node: c.node, cpus: [] })
    groups.get(key)!.cpus.push(c.cpu)
  }
  return [...groups.values()].sort((a, b) => a.socket - b.socket || Math.min(...a.cpus) - Math.min(...b.cpus))
})
const sockets = computed(() => [...new Set(cores.value.map((c) => c.socket))])

function owners(cpu: number) {
  return Object.entries(sel).filter(([, l]) => l.includes(cpu)).map(([k]) => +k)
}
function toggle(cpu: number) {
  const l = sel[active.value] || (sel[active.value] = [])
  const i = l.indexOf(cpu)
  if (i >= 0) l.splice(i, 1)
  else l.push(cpu)
}
const label = (k: number) => (k === -1 ? 'emu' : `v${k}`)

/**
 * Auto-pin: one host thread per vCPU, filling whole physical cores (siblings together) so guest
 * SMT pairs map to real cores. Skips cores other VMs use and keeps the first core for the host;
 * emulator threads go to that first core.
 */
function autoPin() {
  const free = cores.value.filter((c, i) => i > 0 && !c.cpus.some((x) => others.value.has(x)))
  const threads = free.flatMap((c) => c.cpus)
  if (threads.length < vcpuCount.value) {
    alertMsg.value = `Only ${threads.length} free host threads for ${vcpuCount.value} vCPUs; pinned what fits.`
  } else alertMsg.value = ''
  for (const k of Object.keys(sel)) delete sel[+k]
  for (let v = 0; v < vcpuCount.value && v < threads.length; v++) sel[v] = [threads[v]!]
  if (cores.value[0]) sel[-1] = [...cores.value[0].cpus]
}
const alertMsg = ref('')

const overlap = computed(() => Object.values(sel).flat().filter((c) => others.value.has(c)))

async function save(clear = false) {
  const vcpus = Array.from({ length: vcpuCount.value }, (_, v) => ({ vcpu: v, cpuset: sel[v]?.length ? fmt(sel[v]) : '' })).filter((x) => x.cpuset)
  const ok = await run('pin', () => rpc(props.node, 'vm.cpupin', clear ? { uuid: props.vm.uuid, clear: true } : { uuid: props.vm.uuid, vcpus, emulator: sel[-1]?.length ? fmt(sel[-1]) : '' }),
    clear ? 'Pinning removed' : props.vm.state === 'running' ? 'Pinning applied live and saved' : 'Pinning saved')
  if (ok !== undefined) { if (clear) for (const k of Object.keys(sel)) delete sel[+k]; emit('saved') }
}
const pinnedCount = computed(() => Array.from({ length: vcpuCount.value }, (_, v) => sel[v]?.length ? 1 : 0).reduce((a: number, b) => a + b, 0))
</script>

<template>
  <div class="card stack" style="--gap: 16px">
    <div class="row between">
      <div>
        <h3 class="section-title">CPU pinning</h3>
        <p class="t3 small mt-8">Pin vCPUs to fixed host threads so the scheduler stops moving them around. Sibling threads of one physical core are grouped.</p>
      </div>
      <span class="tag" :class="pinnedCount ? 'tag--vm' : ''">{{ pinnedCount }}/{{ vcpuCount }} pinned</span>
    </div>

    <div class="row-wrap" style="--gap: 6px">
      <span class="micro">Editing</span>
      <button v-for="v in vcpuCount" :key="v - 1" class="chip" :class="{ on: active === v - 1, has: sel[v - 1]?.length }" @click="active = v - 1">
        vCPU {{ v - 1 }}<span v-if="sel[v - 1]?.length" class="num t3">→{{ fmt(sel[v - 1]!) }}</span>
      </button>
      <button class="chip emu" :class="{ on: active === -1, has: sel[-1]?.length }" @click="active = -1">Emulator<span v-if="sel[-1]?.length" class="num t3">→{{ fmt(sel[-1]!) }}</span></button>
    </div>

    <div v-if="!topo.length" class="skeleton" style="height: 120px" />
    <div v-for="s in sockets" v-else :key="s">
      <div v-if="sockets.length > 1" class="micro" style="margin-bottom: 6px">Socket {{ s }}</div>
      <div class="cores">
        <div v-for="c in cores.filter((x) => x.socket === s)" :key="c.key" class="core" :title="`Core ${c.core} · NUMA ${c.node}`">
          <button v-for="cpu in c.cpus" :key="cpu" class="thread"
            :class="{ mine: owners(cpu).some((k) => k >= 0), emu: owners(cpu).includes(-1), act: (sel[active] || []).includes(cpu), taken: others.has(cpu) }"
            :title="others.has(cpu) ? `CPU ${cpu} · pinned by ${others.get(cpu)!.join(', ')}` : `CPU ${cpu}`" @click="toggle(cpu)">
            <span class="num">{{ cpu }}</span>
            <span class="who">{{ owners(cpu).map(label).join(' ') }}</span>
          </button>
        </div>
      </div>
    </div>

    <div class="row-wrap small t3" style="--gap: 14px">
      <span class="row" style="--gap: 6px"><i class="legend-dot" style="background: var(--c-vm)" />this VM</span>
      <span class="row" style="--gap: 6px"><i class="legend-dot" style="background: var(--c-swap)" />emulator threads</span>
      <span class="row" style="--gap: 6px"><i class="legend-dot" style="background: var(--c-tx)" />used by another VM</span>
    </div>
    <p v-if="overlap.length" class="small c-warn">Shares host CPUs {{ fmt([...new Set(overlap)]) }} with another VM.</p>
    <p v-if="alertMsg" class="small c-warn">{{ alertMsg }}</p>

    <div class="row between">
      <div class="row">
        <button class="btn btn--sm" @click="autoPin"><Icon name="bolt" :size="13" />Auto-pin</button>
        <button class="btn btn--sm btn--ghost" @click="load">Reset</button>
        <button class="btn btn--sm btn--ghost" :disabled="busy === 'pin'" @click="save(true)">Remove pinning</button>
      </div>
      <button class="btn btn--primary btn--sm" :disabled="busy === 'pin'" @click="save()"><span v-if="busy === 'pin'" class="spin" />Apply pinning</button>
    </div>
  </div>
</template>

<style scoped>
.chip { display: inline-flex; gap: 6px; align-items: center; height: 26px; padding: 0 10px; border-radius: 99px; border: 1px solid var(--line-strong); background: none; color: var(--text-2); cursor: pointer; font-family: var(--mono); font-size: 12px; }
.chip.has { color: var(--text); border-color: color-mix(in srgb, var(--c-vm) 50%, var(--line-strong)); }
.chip.emu.has { border-color: color-mix(in srgb, var(--c-swap) 50%, var(--line-strong)); }
.chip.on { background: var(--surface-3); color: var(--text); border-color: var(--text); }
.cores { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 8px; }
.core { display: flex; gap: 4px; padding: 4px; border: 1px solid var(--line); border-radius: 10px; }
.thread { flex: 1; min-width: 0; height: 46px; border-radius: 7px; border: 1px solid var(--line-strong); background: var(--surface); color: var(--text-2); cursor: pointer; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; transition: background-color 150ms, border-color 150ms, transform 120ms; }
.thread:hover { border-color: var(--text-3); }
.thread:active { transform: scale(0.96); }
.thread .who { font-family: var(--mono); font-size: 9.5px; color: var(--text-3); height: 12px; overflow: hidden; }
.thread.taken { box-shadow: inset 0 -3px 0 var(--c-tx); }
.thread.mine { background: color-mix(in srgb, var(--c-vm) 18%, var(--surface)); border-color: color-mix(in srgb, var(--c-vm) 60%, transparent); color: var(--text); }
.thread.emu { background: color-mix(in srgb, var(--c-swap) 16%, var(--surface)); border-color: color-mix(in srgb, var(--c-swap) 55%, transparent); color: var(--text); }
.thread.act { outline: 2px solid var(--text); outline-offset: 1px; }
</style>
