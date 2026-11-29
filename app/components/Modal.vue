<script setup lang="ts">
const props = withDefaults(defineProps<{ open: boolean; title?: string; width?: number; closable?: boolean }>(), { width: 560, closable: true })
const emit = defineEmits<{ close: [] }>()
function onKey(e: KeyboardEvent) { if (e.key === 'Escape' && props.open && props.closable) emit('close') }
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div v-if="open" class="overlay" @mousedown.self="closable && emit('close')">
        <Transition name="pop" appear>
          <div class="modal" role="dialog" aria-modal="true" :style="{ '--w': `${width}px` }">
            <div v-if="title || $slots.head" class="modal-head">
              <slot name="head"><h3 class="section-title">{{ title }}</h3></slot>
              <button v-if="closable" class="btn btn--ghost btn--icon btn--sm" aria-label="Close" @click="emit('close')"><Icon name="x" /></button>
            </div>
            <div class="modal-body"><slot /></div>
            <div v-if="$slots.foot" class="modal-foot"><slot name="foot" /></div>
          </div>
        </Transition>
      </div>
    </Transition>
  </Teleport>
</template>
