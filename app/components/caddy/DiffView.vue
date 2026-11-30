<script setup lang="ts">
const props = defineProps<{ a: string; b: string }>()
const lines = computed(() => lineDiff(props.a, props.b))
const stats = computed(() => ({ add: lines.value.filter((l) => l.t === '+').length, del: lines.value.filter((l) => l.t === '-').length }))
</script>

<template>
  <div class="stack" style="--gap: 8px">
    <div class="small num"><span class="c-ok">+{{ stats.add }}</span> <span class="c-bad">−{{ stats.del }}</span></div>
    <div class="diff">
      <div v-for="(l, i) in lines" :key="i" class="dl" :class="l.t === '+' ? 'add' : l.t === '-' ? 'del' : ''">
        <span class="n">{{ l.a ?? '' }}</span><span class="n">{{ l.b ?? '' }}</span><span class="m">{{ l.t }}</span><span class="c">{{ l.text || ' ' }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.diff { border: 1px solid var(--line); border-radius: 10px; overflow: auto; max-height: 52vh; font-family: var(--mono); font-size: 12px; background: var(--bg); }
.dl { display: grid; grid-template-columns: 40px 40px 18px minmax(0, 1fr); white-space: pre; }
.dl .n { color: var(--text-3); text-align: right; padding-right: 8px; user-select: none; }
.dl .m { color: var(--text-3); user-select: none; }
.dl .c { color: var(--text-2); }
.dl.add { background: color-mix(in srgb, var(--success) 12%, transparent); }
.dl.add .c, .dl.add .m { color: var(--success); }
.dl.del { background: color-mix(in srgb, var(--danger) 12%, transparent); }
.dl.del .c, .dl.del .m { color: var(--danger); }
</style>
