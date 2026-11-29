<script setup lang="ts">
// Tweens towards the new value so live numbers glide instead of jumping.
const props = withDefaults(defineProps<{ value: number | null | undefined; digits?: number; duration?: number }>(), { digits: 0, duration: 600 })
const shown = ref(props.value ?? 0)
let raf = 0
watch(() => props.value, (to, from) => {
  if (to === null || to === undefined) return
  const start = performance.now()
  const a = Number.isFinite(from as number) ? (from as number) : to
  cancelAnimationFrame(raf)
  const step = (t: number) => {
    const k = Math.min(1, (t - start) / props.duration)
    const e = 1 - Math.pow(1 - k, 3)
    shown.value = a + (to - a) * e
    if (k < 1) raf = requestAnimationFrame(step)
  }
  raf = requestAnimationFrame(step)
})
onBeforeUnmount(() => cancelAnimationFrame(raf))
</script>

<template>
  <span class="num">{{ value === null || value === undefined ? '–' : shown.toFixed(digits) }}</span>
</template>
