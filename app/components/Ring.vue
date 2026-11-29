<script setup lang="ts">
// Circular gauge. The arc animates to its value; colour shifts at 75 % and 90 %.
const props = withDefaults(defineProps<{ value: number | null | undefined; color?: string; size?: number; label?: string; sub?: string; threshold?: boolean }>(), { color: 'var(--c-cpu)', size: 112, threshold: true })
const r = 42
const circ = 2 * Math.PI * r
const v = computed(() => Math.max(0, Math.min(100, props.value ?? 0)))
const c = computed(() => (props.threshold ? usageColor(props.value, props.color) : props.color))
const mounted = ref(false)
onMounted(() => requestAnimationFrame(() => (mounted.value = true)))
</script>

<template>
  <div class="ring" :style="{ width: `${size}px`, height: `${size}px` }">
    <svg viewBox="0 0 100 100">
      <circle cx="50" cy="50" :r="r" fill="none" stroke="var(--surface-3)" stroke-width="6" />
      <circle cx="50" cy="50" :r="r" fill="none" :stroke="c" stroke-width="6" stroke-linecap="round"
        :stroke-dasharray="circ" :stroke-dashoffset="mounted ? circ * (1 - v / 100) : circ" transform="rotate(-90 50 50)" class="arc" />
    </svg>
    <div class="inner">
      <div class="num val">{{ value === null || value === undefined ? '–' : Math.round(value) }}<span class="u">%</span></div>
      <div v-if="label" class="micro">{{ label }}</div>
      <div v-if="sub" class="sub">{{ sub }}</div>
    </div>
  </div>
</template>

<style scoped>
.ring { position: relative; flex-shrink: 0; }
.ring svg { width: 100%; height: 100%; }
.arc { transition: stroke-dashoffset 900ms var(--ease), stroke 300ms; }
.inner { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
.val { font-size: 22px; color: var(--text); letter-spacing: -0.03em; line-height: 1.1; }
.u { font-size: 12px; color: var(--text-3); margin-left: 1px; }
.micro { font-size: 10px; margin-top: 2px; }
.sub { font-size: 11px; color: var(--text-3); font-family: var(--mono); }
</style>
