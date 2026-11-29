<script setup lang="ts">
defineProps<{ nodeId: string }>()
</script>

<template>
  <JournalView :node="nodeId" height="70vh" />
</template>
