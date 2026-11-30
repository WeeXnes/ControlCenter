<script setup lang="ts">
// Map an address that no daemon or libvirt reports (e.g. a VPN IP inside a VM) to a node or VM.
const props = defineProps<{ ip: string | null }>()
const emit = defineEmits<{ close: [] }>()
const { state, nodeList } = useLive()
const { assign, aliases } = useTopology()
const choice = ref('')
const label = ref('')
watch(() => props.ip, (ip) => {
  if (!ip) return
  const a = aliases.value[ip]
  choice.value = !a ? '' : a.kind === 'node' ? `node|${a.nodeId}` : a.kind === 'vm' ? `vm|${a.hostId}|${a.vmUuid}` : 'label'
  label.value = a?.kind === 'label' ? a.label : ''
})
const vms = computed(() => Object.entries(state.vms).flatMap(([h, l]) => (l || []).map((v: any) => ({ value: `vm|${h}|${v.uuid}`, label: `${v.name} (VM on ${state.nodes[h]?.name || h})` }))))
const { run, busy } = useAction()
async function save(clear = false) {
  let target: any = null
  if (!clear) {
    const [k, a, b] = choice.value.split('|')
    target = k === 'node' ? { kind: 'node', nodeId: a } : k === 'vm' ? { kind: 'vm', hostId: a, vmUuid: b } : { kind: 'label', label: label.value }
  }
  const ok = await run('assign', () => assign(props.ip!, target), clear ? 'Assignment removed' : 'Assigned')
  if (ok !== undefined || clear) emit('close')
}
</script>

<template>
  <Modal :open="!!ip" :title="`Assign ${ip}`" :width="520" @close="emit('close')">
    <p class="t2 small">This address isn't reported by any daemon or by libvirt (common for VPN addresses inside VMs without a daemon, or without qemu-guest-agent). Tell the panel what it is.</p>
    <div class="stack mt-16">
      <div class="field"><label>Belongs to</label>
        <select v-model="choice" class="select">
          <option value="" disabled>Choose…</option>
          <optgroup label="Nodes"><option v-for="n in nodeList" :key="n.id" :value="`node|${n.id}`">{{ n.name }}</option></optgroup>
          <optgroup v-if="vms.length" label="Virtual machines"><option v-for="v in vms" :key="v.value" :value="v.value">{{ v.label }}</option></optgroup>
          <option value="label">Something else (just a name)</option>
        </select>
      </div>
      <div v-if="choice === 'label'" class="field"><label>Name</label><input v-model="label" class="input" placeholder="e.g. NAS, router"></div>
    </div>
    <template #foot>
      <button v-if="aliases[ip || '']" class="btn btn--ghost" @click="save(true)">Remove assignment</button>
      <span class="grow" />
      <button class="btn" @click="emit('close')">Cancel</button>
      <button class="btn btn--primary" :disabled="!choice || (choice === 'label' && !label) || busy === 'assign'" @click="save()">Assign</button>
    </template>
  </Modal>
</template>
