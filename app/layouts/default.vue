<script setup lang="ts">
const route = useRoute()
const bare = computed(() => route.path === '/login' || route.path === '/setup')
const open = ref(false)
watch(() => route.fullPath, () => (open.value = false))
</script>

<template>
  <div v-if="bare" class="bare">
    <slot />
    <UiHost />
  </div>
  <div v-else class="shell">
    <AppSidebar :class="{ open }" />
    <Transition name="fade"><div v-if="open" class="overlay" style="z-index: 25" @click="open = false" /></Transition>
    <div class="main">
      <AppTopbar @menu="open = !open" />
      <slot />
    </div>
    <UiHost />
  </div>
</template>

<style scoped>
.bare { min-height: 100dvh; display: grid; place-items: center; padding: 24px 16px; }
</style>
