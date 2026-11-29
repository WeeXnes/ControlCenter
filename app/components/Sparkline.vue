<script setup lang="ts">
// Tiny live trend line. Fixed scale for percentages, auto scale otherwise.
const props = withDefaults(defineProps<{ values: number[]; color?: string; height?: number; max?: number; fill?: boolean }>(), { color: 'var(--c-cpu)', height: 32, fill: true })
const W = 120
const path = computed(() => {
  const vs = props.values.slice(-60)
  if (vs.length < 2) return { line: '', area: '' }
  const max = props.max ?? Math.max(1, ...vs) * 1.15
  const step = W / (vs.length - 1)
  const pts = vs.map((v, i) => [i * step, props.height - (Math.min(v, max) / max) * (props.height - 2) - 1] as const)
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('')
  return { line, area: `${line}L${W},${props.height}L0,${props.height}Z` }
})
</script>

<template>
  <svg class="spark" :viewBox="`0 0 ${W} ${height}`" preserveAspectRatio="none" :style="{ height: `${height}px` }" aria-hidden="true">
    <path v-if="fill" :d="path.area" :fill="color" opacity="0.12" />
    <path :d="path.line" fill="none" :stroke="color" stroke-width="1.4" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
  </svg>
</template>

<style scoped>
.spark { width: 100%; display: block; }
.spark path { transition: d 400ms var(--ease); }
</style>
