<script setup lang="ts">
const props = withDefaults(defineProps<{ value: number | null | undefined; color?: string; thick?: boolean; threshold?: boolean }>(), { color: 'var(--c-cpu)', thick: false, threshold: true })
const c = computed(() => (props.threshold ? usageColor(props.value, props.color) : props.color))
</script>

<template>
  <div class="bar" :class="{ 'bar--thick': thick }" role="meter" :aria-valuenow="value ?? 0" aria-valuemin="0" aria-valuemax="100">
    <span :style="{ width: `${Math.max(0, Math.min(100, value ?? 0))}%`, '--c': c }" />
  </div>
</template>
