<script setup lang="ts">
const props = withDefaults(defineProps<{ open: boolean; title?: string; width?: number }>(), { width: 640 })
const emit = defineEmits<{ close: [] }>()
function onKey(e: KeyboardEvent) { if (e.key === 'Escape' && props.open) emit('close') }
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <Teleport to="body">
    <Transition name="fade"><div v-if="open" class="overlay" style="place-items: end" @mousedown.self="emit('close')" /></Transition>
    <Transition name="slide">
      <aside v-if="open" class="drawer" :style="{ '--w': `${width}px` }" role="dialog">
        <div class="modal-head">
          <slot name="head"><h3 class="section-title ellipsis">{{ title }}</h3></slot>
          <button class="btn btn--ghost btn--icon btn--sm" aria-label="Close" @click="emit('close')"><Icon name="x" /></button>
        </div>
        <div class="drawer-body"><slot /></div>
      </aside>
    </Transition>
  </Teleport>
</template>
