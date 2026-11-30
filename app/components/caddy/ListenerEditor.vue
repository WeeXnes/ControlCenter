<script setup lang="ts">
import type { CBlock, ListenerForm } from '~/utils/caddyfile'
const props = defineProps<{ open: boolean; block: CBlock | null; node: string }>()
const emit = defineEmits<{ close: []; save: [code: string[]] }>()
const { resolve } = useTopology()
const f = ref<ListenerForm>({ proto: 'tcp', listen: '0.0.0.0', port: '', upstreams: [''], proxyProtocol: '', extra: false })
const raw = ref('')
const mode = ref<'form' | 'raw'>('form')
watch(() => props.open, (o) => {
  if (!o) return
  f.value = props.block ? listenerToForm(props.block) : { proto: 'tcp', listen: '0.0.0.0', port: '', upstreams: [''], proxyProtocol: '', extra: false }
  if (!f.value.upstreams.length) f.value.upstreams = ['']
  raw.value = props.block ? reindent(props.block.code).join('\n') : ''
  mode.value = f.value.extra ? 'raw' : 'form'
})
const info = (u: string) => (u.trim() ? resolve(parseTarget(u).host, props.node) : null)
const valid = computed(() => (mode.value === 'raw' ? !!raw.value.trim() : /^\d{1,5}(-\d{1,5})?$/.test(f.value.port) && f.value.upstreams.some((u) => /:\d+$/.test(u.trim()))))
function save() { emit('save', mode.value === 'raw' ? raw.value.replace(/\s+$/, '').split('\n') : formToListener(f.value)) }
</script>

<template>
  <Modal :open="open" :title="block ? `Edit ${block.header}` : 'Add port forward (layer 4)'" :width="640" @close="emit('close')">
    <div class="row between" style="margin-bottom: 16px">
      <div class="btn-group"><button :class="{ active: mode === 'form' }" :disabled="f.extra" @click="mode = 'form'">Form</button><button :class="{ active: mode === 'raw' }" @click="mode = 'raw'">Caddyfile</button></div>
      <span v-if="f.extra" class="t3 small">Uses matchers the form doesn't cover; edit as text.</span>
    </div>
    <div v-if="mode === 'form'" class="form-grid">
      <div class="field"><label>Protocol</label><div class="btn-group" style="align-self: flex-start"><button :class="{ active: f.proto === 'tcp' }" @click="f.proto = 'tcp'">TCP</button><button :class="{ active: f.proto === 'udp' }" @click="f.proto = 'udp'">UDP</button></div></div>
      <div class="field"><label>PROXY protocol</label><select v-model="f.proxyProtocol" class="select"><option value="">Off</option><option value="v1">v1</option><option value="v2">v2</option></select></div>
      <div class="field"><label>Listen address</label><input v-model="f.listen" class="input mono"></div>
      <div class="field"><label>Port</label><input v-model="f.port" class="input mono" placeholder="25565"></div>
      <div class="field full">
        <label>Forward to</label>
        <div v-for="(u, i) in f.upstreams" :key="i" class="row">
          <input v-model="f.upstreams[i]" class="input mono grow" placeholder="100.64.0.21:25565">
          <span v-if="info(u)" class="tag" :class="info(u)!.kind === 'unknown' ? '' : info(u)!.online ? 'tag--ok' : 'tag--bad'">{{ info(u)!.kind === 'unknown' ? 'unknown host' : info(u)!.name }}</span>
          <button v-if="f.upstreams.length > 1" class="btn btn--ghost btn--icon btn--sm" @click="f.upstreams.splice(i, 1)"><Icon name="x" :size="13" /></button>
        </div>
      </div>
      <p class="full t3 small">Remember to open {{ f.proto }}/{{ f.port || '…' }} in the firewall.</p>
    </div>
    <textarea v-else v-model="raw" class="textarea mono" spellcheck="false" style="min-height: 40vh" />
    <template #foot><button class="btn" @click="emit('close')">Cancel</button><button class="btn btn--primary" :disabled="!valid" @click="save">Stage change</button></template>
  </Modal>
</template>
