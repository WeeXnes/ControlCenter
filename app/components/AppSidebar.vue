<script setup lang="ts">
const route = useRoute()
const { state, nodeList } = useLive()

// Hypervisors list their VMs; a node whose daemon runs inside one of those VMs is nested under it.
const tree = computed(() => {
  const nested = new Set(nodeList.value.filter((n) => n.boundTo && state.nodes[n.boundTo.host]).map((n) => n.id))
  return nodeList.value.filter((n) => !nested.has(n.id)).map((n) => ({
    node: n,
    guests: nodeList.value.filter((g) => g.boundTo?.host === n.id),
  }))
})

const onlineCount = computed(() => nodeList.value.filter((n) => n.online).length)
const isActive = (p: string) => route.path === p
const nodeActive = (id: string) => route.path.startsWith(`/nodes/${id}`)
const tone = (n: any) => (n.online ? ((n.live?.cpu ?? 0) > 90 || (n.live?.mem ?? 0) > 92 ? 'warn' : 'ok') : 'off')
</script>

<template>
  <aside class="sidebar">
    <NuxtLink to="/" class="brand" aria-label="ControlCenter overview">
      <span class="brand-mark">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="4" /><path d="M8 12h8M12 8v8" stroke="var(--c-cpu)" /></svg>
      </span>
      <span>ControlCenter</span><span class="slash">/</span><span class="app">Panel</span>
    </NuxtLink>
    <div class="side-scroll">
      <NuxtLink to="/" class="nav-item" :class="{ active: isActive('/') }"><Icon name="overview" class="icon" />Overview</NuxtLink>
      <NuxtLink to="/network" class="nav-item" :class="{ active: isActive('/network') }"><Icon name="activity" class="icon" />Network monitor</NuxtLink>
      <NuxtLink to="/logs" class="nav-item" :class="{ active: isActive('/logs') }">
        <Icon name="logs" class="icon" />Log collection
        <span v-if="Object.keys(state.logs).length" class="meta"><span class="spin" style="width: 10px; height: 10px" /></span>
      </NuxtLink>
      <NuxtLink to="/settings" class="nav-item" :class="{ active: route.path.startsWith('/settings') }"><Icon name="settings" class="icon" />Settings</NuxtLink>

      <div class="side-label micro"><span>Nodes</span><span class="num">{{ onlineCount }}/{{ nodeList.length }}</span></div>
      <div v-if="!state.ready" class="stack" style="--gap: 6px; padding: 0 10px">
        <div v-for="i in 3" :key="i" class="skeleton" style="height: 26px" />
      </div>
      <TransitionGroup name="list" tag="div">
        <div v-for="t in tree" :key="t.node.id">
          <NuxtLink :to="`/nodes/${t.node.id}`" class="nav-item" :class="{ active: nodeActive(t.node.id) && !route.path.includes('/vms') }">
            <StatusDot :tone="tone(t.node)" />
            <span class="ellipsis">{{ t.node.name }}</span>
            <span v-if="t.node.live" class="meta" :style="{ color: usageColor(t.node.live.cpu, 'var(--text-3)') }">{{ Math.round(t.node.live.cpu) }}%</span>
          </NuxtLink>
          <div v-if="t.node.vms.total || t.guests.length || t.node.capabilities?.libvirt" class="nav-sub">
            <NuxtLink v-if="t.node.vms.total || t.node.capabilities?.libvirt" :to="`/nodes/${t.node.id}/vms`" class="nav-item" :class="{ active: route.path.startsWith(`/nodes/${t.node.id}/vms`) }">
              <Icon name="vm" class="icon c-vm" />
              <span>Virtual machines</span>
              <span class="meta">{{ t.node.vms.running }}/{{ t.node.vms.total }}</span>
            </NuxtLink>
            <NuxtLink v-for="g in t.guests" :key="g.id" :to="`/nodes/${g.id}`" class="nav-item" :class="{ active: nodeActive(g.id) }" :title="`Runs in VM ${g.boundTo?.vmName}`">
              <StatusDot :tone="tone(g)" />
              <span class="ellipsis">{{ g.name }}</span>
              <span class="meta c-vm">vm</span>
            </NuxtLink>
          </div>
        </div>
      </TransitionGroup>
      <NuxtLink to="/settings?tab=nodes&add=1" class="nav-item t3" style="margin-top: 4px"><Icon name="plus" class="icon" />Add node</NuxtLink>
    </div>
  </aside>
</template>
