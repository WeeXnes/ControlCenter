<script setup lang="ts">
const props = withDefaults(defineProps<{ tone?: 'ok' | 'warn' | 'bad' | 'off' | 'info' | 'vm'; pulse?: boolean; label?: string }>(), { tone: 'off', pulse: false })
</script>

<template>
  <span class="status">
    <span class="dot" :class="[`dot--${props.tone}`, { 'dot--pulse': props.pulse }]" />
    <span v-if="label">{{ label }}</span>
  </span>
</template>

<style scoped>
.status { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; }
</style>
