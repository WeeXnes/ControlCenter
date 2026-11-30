<script setup lang="ts">
const props = defineProps<{ nodeId: string }>()
const { state } = useLive()
const hasUfw = computed(() => !!state.nodes[props.nodeId]?.capabilities?.ufw)
const { confirm } = useUi()
const { busy, run } = useAction()
const st = ref<any>(null)
async function load() { st.value = await rpc(props.nodeId, 'fw.status').catch((e) => ({ error: e.message })) }
onMounted(() => { if (!hasUfw.value) load() })

const zone = ref('')
watch(st, (s) => { if (s?.zones && !zone.value) zone.value = s.defaultZone })
const z = computed(() => st.value?.zones?.find((x: any) => x.name === zone.value))
const list = (s?: string) => (s || '').split(' ').filter(Boolean)

const port = ref('')
const service = ref('')
async function fwd(action: string, extra: any) {
  await run('fw', () => rpc(props.nodeId, 'fw.firewalld', { action, zone: zone.value, ...extra }), 'Firewall updated')
  port.value = ''; service.value = ''
  load()
}
async function removeFwd(kind: 'service' | 'port', v: string) {
  if (!(await confirm({ title: `Close ${v}?`, body: `Removes it from zone ${zone.value} (runtime and permanent).`, confirm: 'Remove', danger: true }))) return
  fwd(kind === 'service' ? 'remove-service' : 'remove-port', kind === 'service' ? { service: v } : { port: v })
}

const rule = reactive({ action: 'allow', port: '', from: '' })
async function ufw(action: string, extra: any = {}) {
  if ((action === 'disable' || action === 'delete') && !(await confirm({ title: action === 'disable' ? 'Disable the firewall?' : `Delete rule ${extra.num}?`, confirm: 'Confirm', danger: true }))) return
  await run('fw', () => rpc(props.nodeId, 'fw.ufw', { action, ...extra }), 'Firewall updated')
  load()
}
</script>

<template>
  <UfwPanel v-if="hasUfw" :node="nodeId" />
  <div v-else>
    <div v-if="!st" class="skeleton" style="height: 160px" />
    <div v-else-if="st.error" class="c-bad">{{ st.error }}</div>
    <template v-else>
      <div class="row" style="--gap: 12px; margin-bottom: 20px">
        <StatusDot :tone="st.running ? 'ok' : 'bad'" :pulse="st.running" />
        <span class="t1" style="font-size: 17px">{{ st.backend }} is {{ st.running ? 'active' : 'inactive' }}</span>
        <span class="grow" />
        <template v-if="st.backend === 'ufw'">
          <button v-if="st.running" class="btn btn--sm btn--danger" @click="ufw('disable')">Disable</button>
          <button v-else class="btn btn--sm btn--primary" @click="ufw('enable')">Enable</button>
        </template>
        <button v-if="st.backend === 'firewalld'" class="btn btn--sm" @click="fwd('reload', {})">Reload</button>
        <button class="btn btn--sm btn--ghost" @click="load"><Icon name="refresh" :size="14" /></button>
      </div>

      <template v-if="st.backend === 'firewalld' && st.zones">
        <div class="btn-group" style="margin-bottom: 16px; flex-wrap: wrap">
          <button v-for="zz in st.zones.filter((x: any) => x.active || x.name === st.defaultZone)" :key="zz.name" :class="{ active: zone === zz.name }" @click="zone = zz.name">{{ zz.name }}{{ zz.name === st.defaultZone ? ' (default)' : '' }}</button>
        </div>
        <div v-if="z" class="grid grid-2">
          <div class="card">
            <div class="micro" style="margin-bottom: 10px">Allowed services</div>
            <div class="row-wrap" style="--gap: 6px">
              <span v-for="s in list(z.services)" :key="s" class="tag tag--ok">{{ s }}<button class="text-btn" aria-label="Remove" @click="removeFwd('service', s)">×</button></span>
            </div>
            <form class="row mt-16" @submit.prevent="fwd('add-service', { service })">
              <select v-model="service" class="select select--sm grow"><option value="" disabled>Add service</option><option v-for="s in st.services" :key="s">{{ s }}</option></select>
              <button class="btn btn--sm" :disabled="!service || busy === 'fw'">Add</button>
            </form>
          </div>
          <div class="card">
            <div class="micro" style="margin-bottom: 10px">Open ports</div>
            <div class="row-wrap" style="--gap: 6px">
              <span v-for="p in list(z.ports)" :key="p" class="tag tag--info">{{ p }}<button class="text-btn" aria-label="Remove" @click="removeFwd('port', p)">×</button></span>
              <span v-if="!list(z.ports).length" class="t3 small">none</span>
            </div>
            <form class="row mt-16" @submit.prevent="fwd('add-port', { port })">
              <input v-model="port" class="input input--sm grow mono" placeholder="8080/tcp or 6000-6010/udp">
              <button class="btn btn--sm" :disabled="!port || busy === 'fw'">Open</button>
            </form>
          </div>
          <div class="card" style="grid-column: 1 / -1">
            <dl class="kv">
              <dt>Interfaces</dt><dd class="mono">{{ z.interfaces || '–' }}</dd>
              <dt>Sources</dt><dd class="mono">{{ z.sources || '–' }}</dd>
              <dt>Masquerade</dt><dd>{{ z.masquerade }}</dd>
              <dt>Forward ports</dt><dd class="mono">{{ z['forward-ports'] || '–' }}</dd>
              <dt>Rich rules</dt><dd class="mono small">{{ z['rich rules'] || '–' }}</dd>
            </dl>
          </div>
        </div>
      </template>

      <template v-else-if="st.backend === 'ufw'">
        <form class="card row-wrap" style="margin-bottom: 16px" @submit.prevent="ufw(rule.action, { port: rule.port, from: rule.from || undefined }); rule.port = ''">
          <select v-model="rule.action" class="select select--sm" style="width: 120px"><option>allow</option><option>deny</option><option>reject</option><option>limit</option></select>
          <input v-model="rule.port" class="input input--sm mono" style="width: 200px" placeholder="22/tcp">
          <input v-model="rule.from" class="input input--sm mono grow" placeholder="from (optional): 10.0.0.0/8">
          <button class="btn btn--sm btn--primary" :disabled="!rule.port">Add rule</button>
        </form>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th class="r">#</th><th>To</th><th>Action</th><th>From</th><th /></tr></thead>
            <tbody>
              <tr v-for="r in st.rules" :key="r.num"><td class="r num">{{ r.num }}</td><td class="mono t1">{{ r.to }}</td><td><span class="tag" :class="r.action === 'ALLOW' ? 'tag--ok' : 'tag--bad'">{{ r.action }} {{ r.direction }}</span></td><td class="mono">{{ r.from }}</td><td class="r"><button class="btn btn--sm btn--ghost" @click="ufw('delete', { num: r.num })">Delete</button></td></tr>
              <tr v-if="!st.rules?.length"><td colspan="5" class="t3">No rules.</td></tr>
            </tbody>
          </table>
        </div>
      </template>

      <template v-else>
        <p class="t2 small" style="margin-bottom: 12px">{{ st.backend }} rules are shown read-only. Install firewalld or ufw to manage rules here.</p>
        <pre class="codebox" style="max-height: 70vh; overflow: auto">{{ st.raw }}</pre>
      </template>
    </template>
  </div>
</template>
