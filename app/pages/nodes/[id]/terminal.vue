<script setup lang="ts">
const props = defineProps<{ nodeId: string }>()
const user = ref('')
const key = ref(0)
const { state } = useLive()
</script>

<template>
  <div class="stack">
    <div class="row-wrap between">
      <p class="t2 small">A login shell through the daemon tunnel. No SSH port, no keys on the node. Every session is recorded in the audit log.</p>
      <form class="row" @submit.prevent="key++">
        <input v-model="user" class="input input--sm" style="width: 160px" placeholder="as user (default root)">
        <button class="btn btn--sm">Open</button>
      </form>
    </div>
    <XTerm :key="key" :node="nodeId" kind="pty" :params="user ? { user } : {}" :title="`${user || 'root'}@${state.nodes[props.nodeId]?.hostname || ''}`" height="calc(100dvh - 300px)" />
  </div>
</template>
