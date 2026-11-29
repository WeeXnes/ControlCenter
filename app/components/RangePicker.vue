<script setup lang="ts">
const model = defineModel<string>({ default: 'live' })
withDefaults(defineProps<{ options?: string[] }>(), { options: () => ['live', '1h', '6h', '24h', '7d', '30d'] })
</script>

<template>
  <div class="btn-group" role="tablist">
    <button v-for="o in options" :key="o" :class="{ active: model === o }" role="tab" :aria-selected="model === o" @click="model = o">{{ o }}</button>
  </div>
</template>
