<script setup lang="ts">
// Lists the Caddy sites and layer-4 ports (on any node) that route to this node or VM.
const props = defineProps<{ nodeId?: string; vmHost?: string; vmUuid?: string }>()
const { state } = useLive()
const { routes, loadAllCaddy } = useTopology()
onMounted(loadAllCaddy)
const mine = computed(() => routes.value.filter((r) => {
  if (props.vmUuid) return r.resolved.vmUuid === props.vmUuid && (!props.vmHost || r.resolved.hostId === props.vmHost)
  return r.resolved.nodeId === props.nodeId && r.resolved.kind !== 'local'
}))
</script>

<template>
  <section v-if="mine.length" class="section">
    <div class="section-head"><h2 class="section-title">Exposed via Caddy</h2><span class="micro">{{ mine.length }} route{{ mine.length === 1 ? '' : 's' }}</span></div>
    <div class="list">
      <NuxtLink v-for="(r, i) in mine" :key="i" :to="`/nodes/${r.caddyNode}/caddy?view=${r.kind === 'l4' ? 'l4' : 'sites'}`" class="list-item">
        <Icon :name="r.kind === 'l4' ? 'route' : 'globe'" :class="r.kind === 'l4' ? 'c-mem' : 'c-cpu'" />
        <span class="mono t1 grow ellipsis">{{ r.label }}</span>
        <span class="t3 small">→</span>
        <span class="mono small">{{ r.target }}</span>
        <span class="t3 small">via {{ state.nodes[r.caddyNode]?.name }}</span>
      </NuxtLink>
    </div>
  </section>
</template>
