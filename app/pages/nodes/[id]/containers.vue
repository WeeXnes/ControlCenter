<script setup lang="ts">
const props = defineProps<{ nodeId: string }>()
const { state } = useLive()
const { confirm, toast } = useUi()
const { busy, run } = useAction()
const caps = computed(() => state.nodes[props.nodeId]?.capabilities || {})
const engine = ref(caps.value.docker ? 'docker' : 'podman')
const data = ref<any>(null)
const images = ref<any[]>([])
const view = ref<'containers' | 'images'>('containers')
const loading = ref(false)

async function load() {
  loading.value = true
  try {
    data.value = await rpc(props.nodeId, 'ctr.list', { engine: engine.value })
    if (view.value === 'images') images.value = await rpc(props.nodeId, 'ctr.images', { engine: engine.value })
  } catch (e: any) { toast(e.message, 'bad') } finally { loading.value = false }
}
onMounted(load)
watch([engine, view], load)
let timer: any
onMounted(() => { timer = setInterval(() => { if (view.value === 'containers') load() }, 10_000) })
onBeforeUnmount(() => clearInterval(timer))

const rows = computed(() => (data.value?.containers || []).map((c: any) => {
  const id = c.ID || c.Id || c.id
  const st = (data.value?.stats || []).find((s: any) => (s.ID || s.Id || s.id || '').startsWith(String(id).slice(0, 12)) || s.Name === c.Names)
  const running = (c.State || '').toLowerCase() === 'running' || /^up/i.test(c.Status || '')
  return { id, name: Array.isArray(c.Names) ? c.Names[0] : c.Names, image: c.Image, status: c.Status, state: (c.State || '').toLowerCase(), running, ports: Array.isArray(c.Ports) ? c.Ports.map((p: any) => `${p.host_port || p.hostPort || ''}→${p.container_port || p.containerPort || ''}`).join(', ') : c.Ports, cpu: st?.CPUPerc || st?.CPU, mem: st?.MemUsage || st?.MemUsageBytes, created: c.CreatedAt || c.Created }
}))
const counts = computed(() => ({ running: rows.value.filter((r: any) => r.running).length, total: rows.value.length }))

async function act(c: any, action: string) {
  if (action === 'remove' && !(await confirm({ title: `Remove ${c.name}?`, body: 'The container is force-removed. Volumes are kept.', confirm: 'Remove', danger: true }))) return
  await run(`${c.id}:${action}`, () => rpc(props.nodeId, 'ctr.action', { engine: engine.value, id: c.id, action }))
  load()
}

const logsFor = ref<any>(null)
const logJob = useJob()
function openLogs(c: any) {
  logsFor.value = c
  logJob.start(props.nodeId, 'ctr.logs.follow', { engine: engine.value, id: c.id })
}
function closeLogs() { logJob.stop(); logsFor.value = null }
const shellFor = ref<any>(null)

const pull = useJob()
const pullImage = ref('')
async function doPull() {
  const ok = await pull.start(props.nodeId, 'ctr.pull', { engine: engine.value, image: pullImage.value })
  toast(ok ? `Pulled ${pullImage.value}` : pull.result.value?.error || 'Pull failed', ok ? 'ok' : 'bad')
  if (ok) load()
}
async function rmi(i: any) {
  if (!(await confirm({ title: `Remove image ${i.Repository}:${i.Tag}?`, confirm: 'Remove', danger: true }))) return
  await run('rmi', () => rpc(props.nodeId, 'ctr.imageRemove', { engine: engine.value, id: i.ID || i.Id }), 'Image removed')
  load()
}
async function prune() {
  if (!(await confirm({ title: 'Prune unused data?', body: 'Removes stopped containers, dangling images, unused networks and build cache.', confirm: 'Prune', danger: true }))) return
  const out = await run('prune', () => rpc(props.nodeId, 'ctr.prune', { engine: engine.value }))
  if (out) toast(String(out).split('\n').pop() || 'Pruned', 'ok')
  load()
}
</script>

<template>
  <div>
    <div class="row-wrap between" style="margin-bottom: 16px">
      <div class="row-wrap">
        <div v-if="caps.docker && caps.podman" class="btn-group"><button :class="{ active: engine === 'docker' }" @click="engine = 'docker'">docker</button><button :class="{ active: engine === 'podman' }" @click="engine = 'podman'">podman</button></div>
        <div class="btn-group"><button :class="{ active: view === 'containers' }" @click="view = 'containers'">Containers {{ counts.running }}/{{ counts.total }}</button><button :class="{ active: view === 'images' }" @click="view = 'images'">Images</button></div>
      </div>
      <div class="row">
        <button class="btn btn--sm btn--ghost" :disabled="busy === 'prune'" @click="prune">Prune</button>
        <button class="btn btn--sm btn--ghost" @click="load"><span v-if="loading" class="spin" /><Icon v-else name="refresh" :size="14" /></button>
      </div>
    </div>

    <div v-if="view === 'containers'" class="table-wrap">
      <table class="table">
        <thead><tr><th>Name</th><th>Image</th><th>State</th><th class="r">CPU</th><th class="r">Memory</th><th>Ports</th><th /></tr></thead>
        <tbody>
          <tr v-for="c in rows" :key="c.id">
            <td class="t1 mono">{{ c.name }}</td>
            <td class="mono small ellipsis" style="max-width: 260px">{{ c.image }}</td>
            <td><StatusDot :tone="c.running ? 'ok' : c.state === 'paused' ? 'warn' : c.state === 'exited' && !/\(0\)/.test(c.status) ? 'bad' : 'off'" :label="c.status" /></td>
            <td class="r num c-cpu">{{ c.running ? c.cpu || '–' : '' }}</td>
            <td class="r num small c-mem">{{ c.running ? c.mem || '–' : '' }}</td>
            <td class="mono small">{{ c.ports }}</td>
            <td class="r">
              <div class="row" style="--gap: 4px; justify-content: flex-end">
                <button v-if="!c.running" class="btn btn--sm" :disabled="!!busy" @click="act(c, 'start')"><Icon name="play" :size="12" /></button>
                <button v-else class="btn btn--sm" :disabled="!!busy" @click="act(c, 'restart')"><Icon name="refresh" :size="12" /></button>
                <button v-if="c.running" class="btn btn--sm" :disabled="!!busy" @click="act(c, 'stop')"><Icon name="stop" :size="12" /></button>
                <button class="btn btn--sm btn--ghost" @click="openLogs(c)">Logs</button>
                <button v-if="c.running" class="btn btn--sm btn--ghost" @click="shellFor = c">Shell</button>
                <button class="btn btn--sm btn--ghost" @click="act(c, 'remove')"><Icon name="trash" :size="12" /></button>
              </div>
            </td>
          </tr>
          <tr v-if="!rows.length"><td colspan="7" class="t3">No containers.</td></tr>
        </tbody>
      </table>
    </div>

    <div v-else class="stack">
      <form class="card row" @submit.prevent="doPull">
        <input v-model="pullImage" class="input input--sm grow mono" placeholder="nginx:latest">
        <button class="btn btn--sm btn--primary" :disabled="!pullImage || pull.running.value"><span v-if="pull.running.value" class="spin" />Pull</button>
      </form>
      <pre v-if="pull.output.value" class="codebox" style="max-height: 200px">{{ pull.output.value }}</pre>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Repository</th><th>Tag</th><th>ID</th><th class="r">Size</th><th>Created</th><th /></tr></thead>
          <tbody>
            <tr v-for="i in images" :key="(i.ID || i.Id) + i.Tag">
              <td class="mono t1">{{ i.Repository || (i.Names && i.Names[0]) }}</td><td class="mono">{{ i.Tag }}</td><td class="mono small t3">{{ String(i.ID || i.Id).replace('sha256:', '').slice(0, 12) }}</td>
              <td class="r num">{{ typeof i.Size === 'number' ? bytes(i.Size) : i.Size }}</td><td class="small">{{ i.CreatedSince || i.CreatedAt }}</td>
              <td class="r"><button class="btn btn--sm btn--ghost" @click="rmi(i)">Remove</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <Drawer :open="!!logsFor" :title="`Logs · ${logsFor?.name}`" :width="900" @close="closeLogs">
      <pre class="codebox codebox--wrap" style="min-height: 60vh">{{ logJob.output.value || 'Waiting for output…' }}</pre>
    </Drawer>
    <Drawer :open="!!shellFor" :title="`Shell · ${shellFor?.name}`" :width="960" @close="shellFor = null">
      <XTerm v-if="shellFor" :node="nodeId" kind="exec" :params="{ engine, container: shellFor.id, shell: '/bin/sh' }" :title="shellFor.name" height="calc(100dvh - 140px)" />
    </Drawer>
  </div>
</template>
