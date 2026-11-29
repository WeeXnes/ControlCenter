<script setup lang="ts">
const props = defineProps<{ nodeId: string }>()
const { confirm } = useUi()
const { busy, run } = useAction()
const data = ref<any>(null)
const showSystem = ref(false)
async function load() { data.value = await rpc(props.nodeId, 'users.list') }
onMounted(load)
const users = computed(() => (data.value?.users || []).filter((u: any) => showSystem.value || !u.system))

const open = ref<any>(null)
const keys = ref<any[]>([])
const newKey = ref('')
const pw = ref('')
const editGroups = ref('')
async function openUser(u: any) {
  open.value = u
  pw.value = ''
  editGroups.value = u.groups.join(', ')
  keys.value = await rpc(props.nodeId, 'users.keys', { name: u.name }).catch(() => [])
}
async function update(body: any, msg: string) {
  await run('u', () => rpc(props.nodeId, 'users.update', { name: open.value.name, ...body }), msg)
  await load()
  open.value = data.value.users.find((x: any) => x.name === open.value.name)
}
async function addKey() {
  await run('k', () => rpc(props.nodeId, 'users.keys.add', { name: open.value.name, key: newKey.value }), 'Key added')
  newKey.value = ''
  keys.value = await rpc(props.nodeId, 'users.keys', { name: open.value.name })
}
async function removeKey(k: any) {
  if (!(await confirm({ title: 'Remove this SSH key?', body: k.comment || k.fingerprint, confirm: 'Remove', danger: true }))) return
  await run('k', () => rpc(props.nodeId, 'users.keys.remove', { name: open.value.name, key: k.line }), 'Key removed')
  keys.value = await rpc(props.nodeId, 'users.keys', { name: open.value.name })
}
async function del(u: any) {
  const removeHome = await confirm({ title: `Delete ${u.name}?`, body: `Delete the account${u.home ? ` and keep ${u.home}` : ''}? Choose "Delete with home" on the next prompt to remove files too.`, confirm: 'Continue', danger: true, typed: u.name })
  if (!removeHome) return
  const withHome = await confirm({ title: `Also delete ${u.home}?`, confirm: 'Delete with home', danger: true })
  await run('d', () => rpc(props.nodeId, 'users.delete', { name: u.name, removeHome: withHome }), 'Account deleted')
  open.value = null
  load()
}

const createOpen = ref(false)
const nu = reactive({ name: '', fullName: '', password: '', shell: '/bin/bash', groups: '' })
async function create() {
  const ok = await run('c', () => rpc(props.nodeId, 'users.create', { ...nu, groups: nu.groups.split(',').map((g) => g.trim()).filter(Boolean) }), 'Account created')
  if (ok !== undefined) { createOpen.value = false; Object.assign(nu, { name: '', fullName: '', password: '', groups: '' }); load() }
}
</script>

<template>
  <div>
    <div class="row between" style="margin-bottom: 16px">
      <label class="check small"><input v-model="showSystem" type="checkbox">Show system accounts</label>
      <button class="btn btn--sm btn--primary" @click="createOpen = true"><Icon name="plus" :size="14" />Create account</button>
    </div>
    <div v-if="!data" class="skeleton" style="height: 200px" />
    <div v-else class="table-wrap">
      <table class="table">
        <thead><tr><th>User</th><th>Full name</th><th class="r">UID</th><th>Groups</th><th>Shell</th><th>Last login</th><th>SSH keys</th><th>Status</th></tr></thead>
        <tbody>
          <tr v-for="u in users" :key="u.name" class="clickable" @click="openUser(u)">
            <td class="mono t1">{{ u.name }}</td>
            <td>{{ u.fullName }}</td>
            <td class="r num">{{ u.uid }}</td>
            <td class="small">{{ u.groups.join(', ') }}</td>
            <td class="mono small">{{ u.shell }}</td>
            <td class="small">{{ u.lastLogin || '–' }}</td>
            <td class="num">{{ u.keyCount || '' }}</td>
            <td><StatusDot :tone="u.locked ? 'warn' : u.canLogin ? 'ok' : 'off'" :label="u.locked ? 'locked' : u.canLogin ? 'active' : 'no login'" /></td>
          </tr>
        </tbody>
      </table>
    </div>

    <Drawer :open="!!open" :title="open?.name" @close="open = null">
      <div v-if="open" class="stack" style="--gap: 24px">
        <dl class="kv">
          <dt>UID / GID</dt><dd class="num">{{ open.uid }} / {{ open.gid }} ({{ open.primaryGroup }})</dd>
          <dt>Home</dt><dd class="mono">{{ open.home }}</dd>
          <dt>Shell</dt><dd class="mono">{{ open.shell }}</dd>
          <dt>Last login</dt><dd>{{ open.lastLogin || 'never' }}</dd>
        </dl>
        <div class="row-wrap">
          <button class="btn btn--sm" @click="update({ locked: !open.locked }, open.locked ? 'Unlocked' : 'Locked')">{{ open.locked ? 'Unlock' : 'Lock' }} account</button>
          <button class="btn btn--sm" @click="update({ expirePassword: true }, 'User must change the password at next login')">Force password change</button>
          <button v-if="open.uid !== 0" class="btn btn--sm btn--danger" @click="del(open)">Delete account</button>
        </div>
        <form class="field" @submit.prevent="update({ password: pw }, 'Password set'); pw = ''">
          <label>Set password</label>
          <div class="row"><input v-model="pw" type="password" class="input grow" autocomplete="new-password"><button class="btn btn--sm" :disabled="!pw">Set</button></div>
        </form>
        <form class="field" @submit.prevent="update({ groups: editGroups.split(',').map((g) => g.trim()).filter(Boolean) }, 'Groups updated')">
          <label>Supplementary groups</label>
          <div class="row"><input v-model="editGroups" class="input grow mono" placeholder="wheel, docker, libvirt"><button class="btn btn--sm">Save</button></div>
        </form>
        <div>
          <div class="micro" style="margin-bottom: 8px">Authorized SSH keys</div>
          <div class="list">
            <div v-for="k in keys" :key="k.line" class="list-item"><Icon name="key" class="c-info" /><div class="grow" style="min-width: 0"><div class="t1 small ellipsis">{{ k.comment || k.type }}</div><div class="t3 mono small ellipsis">{{ k.fingerprint }}</div></div><button class="btn btn--sm btn--ghost" @click="removeKey(k)">Remove</button></div>
            <div v-if="!keys.length" class="list-item t3">No keys.</div>
          </div>
          <form class="row mt-8" @submit.prevent="addKey"><input v-model="newKey" class="input input--sm grow mono" placeholder="ssh-ed25519 AAAA… user@host"><button class="btn btn--sm" :disabled="!newKey">Add</button></form>
        </div>
      </div>
    </Drawer>

    <Modal :open="createOpen" title="Create account" @close="createOpen = false">
      <div class="form-grid">
        <div class="field"><label>User name</label><input v-model="nu.name" class="input mono" autocomplete="off"></div>
        <div class="field"><label>Full name</label><input v-model="nu.fullName" class="input"></div>
        <div class="field"><label>Password</label><input v-model="nu.password" type="password" class="input" autocomplete="new-password"></div>
        <div class="field"><label>Shell</label><select v-model="nu.shell" class="select"><option v-for="s in data?.shells || ['/bin/bash']" :key="s">{{ s }}</option></select></div>
        <div class="field full"><label>Groups</label><input v-model="nu.groups" class="input mono" placeholder="wheel, docker"></div>
      </div>
      <template #foot><button class="btn" @click="createOpen = false">Cancel</button><button class="btn btn--primary" :disabled="!nu.name || busy === 'c'" @click="create">Create</button></template>
    </Modal>
  </div>
</template>
