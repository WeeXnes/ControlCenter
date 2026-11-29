<script setup lang="ts">
// Toasts and the shared confirm dialog live here once, in the layout.
const { toasts, dismiss, confirmReq } = useUi()
const typed = ref('')
watch(confirmReq, () => (typed.value = ''))
function answer(v: boolean) {
  const r = confirmReq.value
  confirmReq.value = null
  r?.resolve(v)
}
const canConfirm = computed(() => !confirmReq.value?.typed || typed.value === confirmReq.value.typed)
</script>

<template>
  <div class="toasts" aria-live="polite">
    <TransitionGroup name="toast">
      <div v-for="t in toasts" :key="t.id" class="toast" role="status" @click="dismiss(t.id)">
        <span class="dot" :class="`dot--${t.tone === 'info' ? 'info' : t.tone}`" />
        <span class="grow wrap-any">{{ t.text }}</span>
      </div>
    </TransitionGroup>
  </div>
  <Modal :open="!!confirmReq" :title="confirmReq?.title" :width="460" @close="answer(false)">
    <p v-if="confirmReq?.body" class="t2" style="white-space: pre-line">{{ confirmReq.body }}</p>
    <div v-if="confirmReq?.typed" class="field mt-16">
      <label>Type <code>{{ confirmReq.typed }}</code> to confirm</label>
      <input v-model="typed" class="input mono" autocomplete="off" spellcheck="false" @keydown.enter="canConfirm && answer(true)">
    </div>
    <template #foot>
      <button class="btn" @click="answer(false)">Cancel</button>
      <button class="btn" :class="confirmReq?.danger ? 'btn--danger' : 'btn--primary'" :disabled="!canConfirm" @click="answer(true)">{{ confirmReq?.confirm || 'Confirm' }}</button>
    </template>
  </Modal>
</template>
