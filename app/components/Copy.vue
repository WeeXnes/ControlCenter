<script setup lang="ts">
const props = defineProps<{ text: string }>()
const done = ref(false)
async function copy() {
  try {
    await navigator.clipboard.writeText(props.text)
  } catch {
    const t = document.createElement('textarea')
    t.value = props.text
    document.body.appendChild(t)
    t.select()
    document.execCommand('copy')
    t.remove()
  }
  done.value = true
  setTimeout(() => (done.value = false), 1400)
}
</script>

<template>
  <button class="btn btn--ghost btn--icon btn--sm" :aria-label="done ? 'Copied' : 'Copy'" :title="done ? 'Copied' : 'Copy'" @click="copy">
    <Icon :name="done ? 'check' : 'copy'" :class="{ 'c-ok': done }" />
  </button>
</template>
