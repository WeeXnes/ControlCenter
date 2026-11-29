<script setup lang="ts">
const props = defineProps<{ nodeId: string }>()
const { confirm } = useUi()
const { busy, run } = useAction()
const type = ref('service')
const units = ref<any[]>([])
const loading = ref(false)
const q = ref('')
const stateFilter = ref<'all' | 'active' | 'failed' | 'inactive'>('all')

async function load() {
  loading.value = true
  try { units.value = await rpc(props.nodeId, 'svc.list', { type: type.value }) } finally { loading.value = false }
}
onMounted(load)
watch(type, load)

const counts = computed(() => ({
  active: units.value.filter((u) => u.active === 'active').length,
  failed: units.value.filter((u) => u.active === 'failed').length,
  inactive: units.value.filter((u) => u.active !== 'active' && u.active !== 'failed').length,
}))
const shown = computed(() => units.value.filter((u) => {
  if (stateFilter.value === 'active' && u.active !== 'active') return false
  if (stateFilter.value === 'failed' && u.active !== 'failed') return false
  if (stateFilter.value === 'inactive' && (u.active === 'active' || u.active === 'failed')) return false
  const s = q.value.toLowerCase()
  return !s || u.unit.toLowerCase().includes(s) || (u.description || '').toLowerCase().includes(s)
}).sort((a, b) => Number(b.active === 'failed') - Number(a.active === 'failed') || a.unit.localeCompare(b.unit)))

const tone = (u: any) => (u.active === 'active' ? 'ok' : u.active === 'failed' ? 'bad' : u.active === 'activating' || u.active === 'deactivating' ? 'warn' : 'off')

const open = ref<any>(null)
const detail = ref<any>(null)
async function openUnit(u: any) {
  open.value = u
  detail.value = null
  detail.value = await rpc(props.nodeId, 'svc.get', { unit: u.unit }).catch(() => null)
}
async function action(u: any, a: string) {
  if (['stop', 'disable-now', 'mask'].includes(a) && !(await confirm({ title: `${a} ${u.unit}?`, confirm: a, danger: true }))) return
  await run(a, () => rpc(props.nodeId, 'svc.action', { unit: u.unit, action: a }), `${u.unit}: ${a} done`)
  await load()
  if (open.value?.unit === u.unit) openUnit(units.value.find((x) => x.unit === u.unit) || u)
}
</script>

<template>
  <div>
    <div class="row-wrap between" style="margin-bottom: 16px">
      <div class="row-wrap">
        <div class="btn-group">
          <button v-for="t in ['service', 'timer', 'socket', 'target', 'mount', 'path']" :key="t" :class="{ active: type === t }" @click="type = t">{{ t }}s</button>
        </div>
        <div class="btn-group">
          <button :class="{ active: stateFilter === 'all' }" @click="stateFilter = 'all'">all {{ units.length }}</button>
          <button :class="{ active: stateFilter === 'active' }" @click="stateFilter = 'active'"><span class="c-ok">●</span> {{ counts.active }}</button>
          <button :class="{ active: stateFilter === 'failed' }" @click="stateFilter = 'failed'"><span class="c-bad">●</span> {{ counts.failed }}</button>
          <button :class="{ active: stateFilter === 'inactive' }" @click="stateFilter = 'inactive'"><span class="t3">○</span> {{ counts.inactive }}</button>
        </div>
      </div>
      <div class="row"><input v-model="q" class="input input--sm" style="width: 240px" placeholder="Filter units"><button class="btn btn--sm btn--ghost" @click="load"><span v-if="loading" class="spin" /><Icon v-else name="refresh" :size="14" /></button></div>
    </div>
    <div class="table-wrap" style="max-height: 70vh">
      <table class="table">
        <thead><tr><th>Unit</th><th>Description</th><th>State</th><th>Startup</th><th /></tr></thead>
        <tbody>
          <tr v-for="u in shown" :key="u.unit" class="clickable" @click="openUnit(u)">
            <td class="mono t1">{{ u.unit }}</td>
            <td class="small ellipsis" style="max-width: 360px">{{ u.description }}</td>
            <td><StatusDot :tone="tone(u)" :label="`${u.active}${u.sub && u.sub !== u.active ? ` (${u.sub})` : ''}`" /></td>
            <td><span class="tag" :class="{ 'tag--info': u.enabled === 'enabled', 'tag--bad': u.enabled === 'masked' }">{{ u.enabled || 'static' }}</span></td>
            <td class="r" @click.stop>
              <div class="row" style="--gap: 4px; justify-content: flex-end">
                <button v-if="u.active !== 'active'" class="btn btn--sm" :disabled="!!busy" @click="action(u, 'start')">Start</button>
                <button v-else class="btn btn--sm" :disabled="!!busy" @click="action(u, 'restart')">Restart</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <Drawer :open="!!open" :width="820" @close="open = null">
      <template #head>
        <div class="row" style="--gap: 10px; min-width: 0"><StatusDot :tone="open ? tone(open) : 'off'" :pulse="open?.active === 'active'" /><h3 class="section-title mono ellipsis">{{ open?.unit }}</h3></div>
      </template>
      <div v-if="open" class="stack" style="--gap: 20px">
        <div class="row-wrap" style="--gap: 6px">
          <button class="btn btn--sm" :disabled="!!busy" @click="action(open, 'start')"><Icon name="play" :size="12" />Start</button>
          <button class="btn btn--sm" :disabled="!!busy" @click="action(open, 'restart')"><Icon name="refresh" :size="12" />Restart</button>
          <button class="btn btn--sm" :disabled="!!busy" @click="action(open, 'reload')">Reload</button>
          <button class="btn btn--sm btn--danger" :disabled="!!busy" @click="action(open, 'stop')"><Icon name="stop" :size="12" />Stop</button>
          <span class="grow" />
          <button v-if="open.enabled !== 'enabled'" class="btn btn--sm" :disabled="!!busy" @click="action(open, 'enable')">Enable</button>
          <button v-else class="btn btn--sm" :disabled="!!busy" @click="action(open, 'disable')">Disable</button>
          <button v-if="open.enabled === 'masked'" class="btn btn--sm" @click="action(open, 'unmask')">Unmask</button>
          <button v-else class="btn btn--sm btn--ghost" @click="action(open, 'mask')">Mask</button>
          <button v-if="open.active === 'failed'" class="btn btn--sm" @click="action(open, 'reset-failed')">Reset failed</button>
        </div>
        <div v-if="!detail" class="skeleton" style="height: 140px" />
        <dl v-else class="kv">
          <dt>Description</dt><dd>{{ detail.Description }}</dd>
          <dt>State</dt><dd>{{ detail.ActiveState }} ({{ detail.SubState }}) · {{ detail.UnitFileState }}</dd>
          <dt>Since</dt><dd>{{ detail.ActiveEnterTimestamp || '–' }}</dd>
          <dt>Main PID</dt><dd class="num">{{ detail.MainPID !== '0' ? detail.MainPID : '–' }}</dd>
          <dt>Memory</dt><dd class="num c-mem">{{ /^\d+$/.test(detail.MemoryCurrent) ? bytes(+detail.MemoryCurrent) : '–' }}</dd>
          <dt>CPU time</dt><dd class="num c-cpu">{{ /^\d+$/.test(detail.CPUUsageNSec) ? duration(+detail.CPUUsageNSec / 1e9) : '–' }}</dd>
          <dt>Tasks</dt><dd class="num">{{ /^\d+$/.test(detail.TasksCurrent) ? detail.TasksCurrent : '–' }}</dd>
          <dt>Restarts</dt><dd class="num">{{ detail.NRestarts || 0 }} · policy {{ detail.Restart }}</dd>
          <dt v-if="detail.NextElapseUSecRealtime">Next run</dt><dd v-if="detail.NextElapseUSecRealtime">{{ detail.NextElapseUSecRealtime }}</dd>
          <dt>File</dt><dd class="mono small">{{ detail.FragmentPath }}</dd>
          <dt>Wanted by</dt><dd class="mono small">{{ detail.WantedBy || '–' }}</dd>
        </dl>
        <div>
          <div class="micro" style="margin-bottom: 8px">Logs</div>
          <JournalView :key="open.unit" :node="nodeId" :unit="open.unit" height="40vh" />
        </div>
        <details v-if="detail?.UnitFile">
          <summary class="micro" style="cursor: pointer">Unit file</summary>
          <pre class="codebox mt-8">{{ detail.UnitFile }}</pre>
        </details>
      </div>
    </Drawer>
  </div>
</template>
