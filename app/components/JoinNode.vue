<script setup lang="ts">
// Guided enrollment: creates a one-time join token and shows the exact commands to run on the node.
// "This server" targets the machine the panel runs on (the Cockpit-style local host) via loopback.
const props = withDefaults(defineProps<{ initialTarget?: 'local' | 'remote' }>(), { initialTarget: 'local' })
const emit = defineEmits<{ joined: [id: string] }>()
const { nodeList } = useLive()
const { run, busy } = useAction()

const target = ref<'local' | 'remote'>(props.initialTarget)
const label = ref('')
const ttl = ref(60)
const issued = ref<any>(null)
const since = ref(Date.now())
const panel = ref<any>(null)
onMounted(async () => { panel.value = await api('/api/panel').catch(() => null) })

const localUrl = computed(() => `${location.protocol}//127.0.0.1${location.port ? `:${location.port}` : ''}`)
const remoteUrl = computed(() => panel.value?.publicUrl || location.origin)
const url = computed(() => (target.value === 'local' ? localUrl.value : remoteUrl.value))

async function create() {
  const r = await run('tok', () => api('/api/join-tokens', { method: 'POST', body: { label: label.value, ttlMinutes: ttl.value } }))
  if (!r) return
  issued.value = r
  since.value = Date.now()
}
const install = 'yay -S controlcenter-daemon'
const installAny = 'curl -fsSL https://code.weexnes.dev/ControlCenter/ControlCenter.Daemon/~raw/master/install.sh | sudo bash'
const joinCmd = computed(() => (issued.value ? `sudo controlcenter-daemon join ${url.value} ${issued.value.token}${issued.value.fingerprint ? ` --fingerprint ${issued.value.fingerprint}` : ''}` : ''))
const joined = computed(() => (since.value ? nodeList.value.find((n) => n.enrolledAt >= since.value - 1000) : null))
watch(joined, (n) => { if (n) emit('joined', n.id) })
function reset() { issued.value = null; since.value = 0 }
</script>

<template>
  <div class="stack" style="--gap: 20px">
    <div class="btn-group" style="align-self: flex-start">
      <button :class="{ active: target === 'local' }" @click="target = 'local'; reset()">This server</button>
      <button :class="{ active: target === 'remote' }" @click="target = 'remote'; reset()">Another server</button>
    </div>
    <p class="t2">
      <template v-if="target === 'local'">This server joins by itself: the daemon is installed with the panel and enrolls over loopback as soon as both run. From there you create and install VMs (libvirt <code>qemu:///system</code>), manage services, storage and logs. If it doesn't show up within a few seconds, start it with <code>sudo systemctl enable --now controlcenter-daemon</code>. A daemon is never needed inside a VM; inside a guest it only adds that guest's own stats.</template>
      <template v-else>The daemon connects out to this panel, so the server needs no open ports. It must be able to reach <code>{{ remoteUrl }}</code>.</template>
    </p>

    <div v-if="target === 'local'" class="row t2" style="--gap: 10px"><span class="spin" />Waiting for this server's daemon…</div>
    <div v-else-if="!issued" class="form-grid">
      <div class="field"><label>Name (optional)</label><input v-model="label" class="input" placeholder="uses the hostname"></div>
      <div class="field"><label>Token valid for</label><select v-model.number="ttl" class="select"><option :value="15">15 minutes</option><option :value="60">1 hour</option><option :value="1440">1 day</option></select></div>
      <div class="full row" style="justify-content: flex-end"><button class="btn btn--primary" :disabled="busy === 'tok'" @click="create"><span v-if="busy === 'tok'" class="spin" />Create join command</button></div>
    </div>

    <template v-else-if="target === 'remote'">
      <div class="step"><span class="n">1</span><div class="grow stack" style="--gap: 8px">
        <div class="t1">Install the daemon{{ target === 'local' ? ' on this server' : '' }}</div>
        <div class="cmd"><code>{{ install }}</code><Copy :text="install" /></div>
        <span class="hint">Not on Arch? <code class="wrap-any">{{ installAny }}</code></span>
      </div></div>
      <div class="step"><span class="n">2</span><div class="grow stack" style="--gap: 8px">
        <div class="t1">Join it</div>
        <div class="cmd"><code class="wrap-any">{{ joinCmd }}</code><Copy :text="joinCmd" /></div>
        <span class="hint">Works once, expires {{ dateTime(issued.expires) }}. It enables and starts <code>controlcenter-daemon.service</code>.</span>
      </div></div>
      <div class="step"><span class="n">3</span><div class="grow">
        <div v-if="joined" class="row c-ok" style="--gap: 10px"><StatusDot tone="ok" pulse /><span>{{ joined.name }} joined{{ joined.online ? ' and is online' : '' }}.</span><NuxtLink :to="`/nodes/${joined.id}`" class="btn btn--sm">Open</NuxtLink></div>
        <div v-else class="row t2" style="--gap: 10px"><span class="spin" />Waiting for the node to connect…</div>
      </div></div>
    </template>
  </div>
</template>

<style scoped>
.step { display: flex; gap: 14px; }
.step .n { width: 24px; height: 24px; border-radius: 50%; border: 1px solid var(--line-strong); display: grid; place-items: center; font-family: var(--mono); font-size: 12px; color: var(--text); flex-shrink: 0; }
.cmd { display: flex; align-items: center; gap: 8px; background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
.cmd code { flex: 1; font-size: 12.5px; }
</style>
