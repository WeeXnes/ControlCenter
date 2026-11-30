<script setup lang="ts">
const emit = defineEmits<{ menu: [] }>()
const route = useRoute()
const { state } = useLive()
const { theme, toggle } = useTheme()

const crumbs = computed(() => {
  const parts: { label: string; to?: string }[] = []
  const p = route.path
  if (p === '/') return [{ label: 'Overview' }]
  if (p.startsWith('/nodes/')) {
    const id = String(route.params.id || '')
    const n = state.nodes[id]
    parts.push({ label: 'Nodes', to: '/' })
    parts.push({ label: n?.name || 'Node', to: `/nodes/${id}` })
    const sub = p.split('/')[3]
    const names: Record<string, string> = { vms: 'Virtual machines', storage: 'Storage', networking: 'Networking', services: 'Services', journal: 'Journal', containers: 'Containers', accounts: 'Accounts', updates: 'Updates', firewall: 'Firewall', terminal: 'Terminal', processes: 'Processes', caddy: 'Caddy', certs: 'Certificates' }
    if (sub) parts.push({ label: names[sub] || sub, to: p.split('/').length > 4 ? `/nodes/${id}/${sub}` : undefined })
    if (sub === 'vms' && route.params.uuid) {
      const vm = (state.vms[id] || []).find((v: any) => v.uuid === route.params.uuid)
      parts.push({ label: vm?.name || 'VM' })
    }
    return parts
  }
  const names: Record<string, string> = { '/network': 'Network monitor', '/logs': 'Log collection', '/settings': 'Settings' }
  return [{ label: names[p] || p.slice(1) }]
})

async function logout() {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {})
  useLive().stop()
  navigateTo('/login')
}
</script>

<template>
  <header class="topbar">
    <button class="btn btn--ghost btn--icon menu-btn" aria-label="Menu" @click="emit('menu')"><Icon name="menu" /></button>
    <nav class="crumbs grow" aria-label="Breadcrumb">
      <template v-for="(c, i) in crumbs" :key="i">
        <span v-if="i" class="sep">/</span>
        <NuxtLink v-if="c.to && i < crumbs.length - 1" :to="c.to">{{ c.label }}</NuxtLink>
        <span v-else class="here">{{ c.label }}</span>
      </template>
    </nav>
    <span class="row small t3" style="--gap: 6px" :title="state.connected ? 'Live updates connected' : 'Reconnecting…'">
      <StatusDot :tone="state.connected ? 'ok' : 'warn'" :pulse="state.connected" />
      <span class="hide-sm">{{ state.connected ? 'Live' : 'Reconnecting' }}</span>
    </span>
    <button class="btn btn--ghost btn--icon" :aria-label="theme === 'dark' ? 'Light theme' : 'Dark theme'" @click="toggle"><Icon :name="theme === 'dark' ? 'sun' : 'moon'" /></button>
    <button class="btn btn--ghost btn--icon" aria-label="Sign out" title="Sign out" @click="logout"><Icon name="logout" /></button>
  </header>
</template>

<style scoped>
@media (max-width: 600px) { .hide-sm { display: none; } }
</style>
