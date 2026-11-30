<script setup lang="ts">
const route = useRoute()
const id = computed(() => String(route.params.id))
const { state } = useLive()
const node = computed(() => state.nodes[id.value])
const caps = computed(() => node.value?.capabilities || {})
const { confirm, toast } = useUi()
const { busy, run } = useAction()
useHead({ title: () => node.value?.name || 'Node' })

const tabs = computed(() => [
  { to: '', label: 'Overview', icon: 'overview', show: true },
  { to: '/vms', label: 'Virtual machines', icon: 'vm', show: true, count: node.value?.vms.total },
  { to: '/storage', label: 'Storage', icon: 'disk', show: true },
  { to: '/networking', label: 'Networking', icon: 'network', show: true },
  { to: '/services', label: 'Services', icon: 'layers', show: caps.value.systemd !== false },
  { to: '/journal', label: 'Journal', icon: 'logs', show: caps.value.journal !== false },
  { to: '/containers', label: 'Containers', icon: 'box', show: caps.value.docker || caps.value.podman },
  { to: '/accounts', label: 'Accounts', icon: 'users', show: true },
  { to: '/updates', label: 'Updates', icon: 'package', show: !!caps.value.packageManager },
  { to: '/caddy', label: 'Caddy', icon: 'globe', show: !!caps.value.caddy },
  { to: '/certs', label: 'Certificates', icon: 'lock', show: true },
  { to: '/firewall', label: 'Firewall', icon: 'shield', show: !!caps.value.firewall },
  { to: '/terminal', label: 'Terminal', icon: 'terminal', show: caps.value.pty !== false },
].filter((t) => t.show))

const base = computed(() => `/nodes/${id.value}`)
const isActive = (t: string) => (t === '' ? route.path === base.value : route.path.startsWith(base.value + t))

const host = computed(() => (node.value?.boundTo ? state.nodes[node.value.boundTo.host] : null))

async function power(action: 'reboot' | 'poweroff') {
  if (!node.value) return
  const ok = await confirm({
    title: action === 'reboot' ? `Restart ${node.value.name}?` : `Shut down ${node.value.name}?`,
    body: action === 'poweroff' ? 'The node will be unreachable until someone powers it on again.' : 'Running services and VMs on this node will be interrupted.',
    confirm: action === 'reboot' ? 'Restart' : 'Shut down',
    danger: true,
    typed: action === 'poweroff' ? node.value.name : undefined,
  })
  if (!ok) return
  await run(action, () => rpc(id.value, 'power.action', { action }), action === 'reboot' ? 'Restarting…' : 'Shutting down…')
}

const renaming = ref(false)
const newName = ref('')
async function rename() {
  if (!newName.value.trim()) return
  await run('rename', () => api(`/api/nodes/${id.value}`, { method: 'PATCH', body: { name: newName.value.trim() } }))
  renaming.value = false
}
void toast
</script>

<template>
  <div class="content content--wide">
    <div v-if="!state.ready" class="skeleton" style="height: 120px" />
    <div v-else-if="!node" class="card empty">This node doesn't exist (anymore). <NuxtLink to="/" class="btn">Back to overview</NuxtLink></div>
    <template v-else>
      <div class="page-head" style="margin-bottom: 18px">
        <div style="min-width: 0">
          <div class="row" style="--gap: 12px">
            <StatusDot :tone="node.online ? 'ok' : 'off'" :pulse="node.online" />
            <h1 v-if="!renaming" class="page-title ellipsis" @dblclick="renaming = true; newName = node.name">{{ node.name }}</h1>
            <form v-else class="row" @submit.prevent="rename">
              <input v-model="newName" class="input" style="width: 280px" autofocus @keydown.esc="renaming = false">
              <button class="btn btn--sm btn--primary">Save</button>
            </form>
            <button v-if="!renaming" class="btn btn--ghost btn--icon btn--sm" aria-label="Rename" @click="renaming = true; newName = node.name"><Icon name="edit" :size="14" /></button>
          </div>
          <div class="row-wrap t2 small mt-8" style="--gap: 16px">
            <span>{{ node.os }}</span>
            <span v-if="node.kernel" class="mono t3">{{ node.kernel }}</span>
            <span v-if="node.lastIp" class="mono t3">{{ node.lastIp }}</span>
            <span v-if="!node.online" class="c-warn">offline · last seen {{ ago(node.lastSeen) }}</span>
            <NuxtLink v-if="node.boundTo && host" :to="`/nodes/${host.id}/vms/${node.boundTo.uuid}`" class="tag tag--vm"><Icon name="vm" :size="12" />VM {{ node.boundTo.vmName }} on {{ host.name }}</NuxtLink>
          </div>
        </div>
        <div class="row">
          <button class="btn" :disabled="!node.online || !!busy" @click="power('reboot')"><Icon name="refresh" :size="14" />Restart</button>
          <button class="btn btn--danger" :disabled="!node.online || !!busy" @click="power('poweroff')"><Icon name="power" :size="14" />Shut down</button>
        </div>
      </div>
      <nav class="tabs" aria-label="Node sections">
        <NuxtLink v-for="t in tabs" :key="t.to" :to="base + t.to" class="tab" :class="{ active: isActive(t.to) }">
          <Icon :name="t.icon" :size="14" />{{ t.label }}<span v-if="t.count" class="count">{{ t.count }}</span>
        </NuxtLink>
      </nav>
      <div v-if="!node.online && route.path !== base" class="card empty">The node is offline. Live management needs the daemon to be connected.</div>
      <NuxtPage v-else :node-id="id" />
    </template>
  </div>
</template>
