<script setup lang="ts">
const props = defineProps<{ nodeId: string }>()
const { confirm, toast } = useUi()
const data = ref<any>(null)
const checking = ref(false)
const error = ref('')
const job = useJob()
const out = ref<HTMLElement | null>(null)
watch(() => job.output.value, () => nextTick(() => { if (out.value) out.value.scrollTop = out.value.scrollHeight }))

async function check() {
  checking.value = true
  error.value = ''
  try { data.value = await rpc(props.nodeId, 'updates.check') } catch (e: any) { error.value = e.message } finally { checking.value = false }
}
onMounted(check)

async function apply() {
  if (!(await confirm({ title: `Install ${data.value?.updates.length} updates?`, body: 'Services may restart while packages are upgraded.', confirm: 'Install' }))) return
  const ok = await job.start(props.nodeId, 'updates.apply', {})
  toast(ok ? 'Updates installed' : job.result.value?.error || 'Update failed', ok ? 'ok' : 'bad')
  check()
}
const security = computed(() => (data.value?.updates || []).filter((u: any) => u.security).length)
</script>

<template>
  <div>
    <div class="stats" style="--n: 3">
      <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--c-cpu)" />Available updates</div><div class="stat-value">{{ data ? data.updates.length : '–' }}</div><div class="stat-sub">{{ data?.manager }} · checked {{ data ? ago(data.checkedAt) : '–' }}</div></div>
      <div class="stat"><div class="micro"><i class="legend-dot" style="background: var(--danger)" />Security</div><div class="stat-value" :class="{ 'c-bad': security }">{{ data ? security : '–' }}</div></div>
      <div class="stat"><div class="micro">Restart</div><div class="stat-value" style="font-size: 18px" :class="data?.rebootRequired ? 'c-warn' : 't2'">{{ data?.rebootRequired ? 'Required' : 'Not required' }}</div></div>
    </div>
    <div class="row between mt-24">
      <span class="t3 small">{{ checking ? 'Checking for updates… (this refreshes package metadata)' : '' }}</span>
      <div class="row">
        <button class="btn btn--sm" :disabled="checking || job.running.value" @click="check"><span v-if="checking" class="spin" /><Icon v-else name="refresh" :size="14" />Check</button>
        <button class="btn btn--sm btn--primary" :disabled="!data?.updates.length || job.running.value" @click="apply"><span v-if="job.running.value" class="spin" />Install all</button>
      </div>
    </div>
    <p v-if="error || data?.error" class="c-bad small mt-8">{{ error || data?.error }}</p>
    <pre v-if="job.output.value || job.running.value" ref="out" class="codebox mt-16" style="max-height: 380px; overflow: auto">{{ job.output.value || 'Starting…' }}</pre>
    <div v-if="data?.updates.length" class="table-wrap mt-16">
      <table class="table">
        <thead><tr><th>Package</th><th>Installed</th><th>Available</th><th>Repository</th></tr></thead>
        <tbody>
          <tr v-for="u in data.updates" :key="u.name"><td class="mono t1">{{ u.name }} <span v-if="u.security" class="tag tag--bad" style="margin-left: 6px">security</span></td><td class="mono small t3">{{ u.current || '' }}</td><td class="mono small c-ok">{{ u.available }}</td><td class="small">{{ u.repo || '' }}</td></tr>
        </tbody>
      </table>
    </div>
    <div v-else-if="data && !checking" class="card empty mt-16">The system is up to date.</div>
  </div>
</template>
