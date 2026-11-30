<script setup lang="ts">
// Form for one Caddy site. Directives the form doesn't model stay in "extra" so nothing is lost.
import type { CBlock, SiteForm } from '~/utils/caddyfile'
const props = defineProps<{ open: boolean; block: CBlock | null; snippets: string[]; node: string }>()
const emit = defineEmits<{ close: []; save: [code: string[]] }>()
const { resolve } = useTopology()

const f = ref<SiteForm>(emptySite())
const raw = ref('')
const mode = ref<'form' | 'raw'>('form')
const domainsText = ref('')

watch(() => props.open, (o) => {
  if (!o) return
  f.value = props.block ? siteToForm(props.block) : { ...emptySite(), imports: defaultImports() }
  if (!f.value.upstreams.length && f.value.type === 'proxy') f.value.upstreams = ['']
  domainsText.value = f.value.domains.join(' ')
  raw.value = props.block ? reindent(props.block.code).join('\n') : ''
  mode.value = 'form'
})

function defaultImports() {
  const tls = props.snippets.find((s) => s.startsWith('tls'))
  return [tls, props.snippets.includes('block_ips') ? 'block_ips' : null].filter(Boolean) as string[]
}

const tlsSnippets = computed(() => props.snippets.filter((s) => /^tls/.test(s)))
const flagSnippets = computed(() => props.snippets.filter((s) => !/^tls/.test(s) && s !== 'site_log'))
const hasSiteLog = computed(() => props.snippets.includes('site_log'))

const tls = computed({
  get: () => f.value.imports.find((i) => /^tls/.test(i)) || '',
  set: (v: string) => { f.value.imports = [...(v ? [v] : []), ...f.value.imports.filter((i) => !/^tls/.test(i))] },
})
const logOn = computed({
  get: () => f.value.imports.some((i) => i.startsWith('site_log')),
  set: (v: boolean) => {
    f.value.imports = f.value.imports.filter((i) => !i.startsWith('site_log'))
    if (v) f.value.imports.push(`site_log ${f.value.domains[0] || domainsText.value.split(/\s+/)[0] || 'site'}`)
  },
})
const logName = computed({
  get: () => f.value.imports.find((i) => i.startsWith('site_log'))?.split(/\s+/)[1] || '',
  set: (v: string) => { f.value.imports = f.value.imports.map((i) => (i.startsWith('site_log') ? `site_log ${v}` : i)) },
})
function flag(name: string) { return f.value.imports.includes(name) }
function setFlag(name: string, on: boolean) {
  f.value.imports = f.value.imports.filter((i) => i !== name)
  if (on) f.value.imports.push(name)
}

const targetInfo = (u: string) => {
  if (!u.trim()) return null
  return resolve(parseTarget(u).host, props.node)
}

function save() {
  if (mode.value === 'raw') {
    const lines = raw.value.replace(/\s+$/, '').split('\n')
    emit('save', lines)
    return
  }
  f.value.domains = domainsText.value.split(/[\s,]+/).filter(Boolean)
  emit('save', formToSite(f.value))
}
watch(mode, (m) => {
  // Keep both views in sync when switching.
  if (m === 'raw') { f.value.domains = domainsText.value.split(/[\s,]+/).filter(Boolean); raw.value = formToSite(f.value).join('\n') }
})
const valid = computed(() => mode.value === 'raw' ? raw.value.trim().length > 0 : domainsText.value.trim() && (f.value.type !== 'proxy' || f.value.upstreams.some((u) => u.trim()) || f.value.extra.trim()) && (f.value.type !== 'redirect' || f.value.redirectTo.trim()))
</script>

<template>
  <Modal :open="open" :title="block ? `Edit ${block.header}` : 'Add site'" :width="780" @close="emit('close')">
    <div class="row between" style="margin-bottom: 16px">
      <div class="btn-group"><button :class="{ active: mode === 'form' }" @click="mode = 'form'">Form</button><button :class="{ active: mode === 'raw' }" @click="mode = 'raw'">Caddyfile</button></div>
      <span class="t3 small">Changes are staged; you review and apply them together.</span>
    </div>

    <div v-if="mode === 'form'" class="stack" style="--gap: 18px">
      <div class="field"><label>Domains</label><input v-model="domainsText" class="input mono" placeholder="app.example.com www.app.example.com"><span class="hint">Space separated. Wildcards like <code>*.example.com</code> work.</span></div>

      <div class="field">
        <label>Action</label>
        <div class="btn-group" style="align-self: flex-start">
          <button :class="{ active: f.type === 'proxy' }" @click="f.type = 'proxy'; if (!f.upstreams.length) f.upstreams = ['']">Reverse proxy</button>
          <button :class="{ active: f.type === 'redirect' }" @click="f.type = 'redirect'">Redirect</button>
          <button :class="{ active: f.type === 'respond' }" @click="f.type = 'respond'">Static response</button>
        </div>
      </div>

      <template v-if="f.type === 'proxy'">
        <div class="field">
          <label>Targets</label>
          <div v-for="(u, i) in f.upstreams" :key="i" class="row">
            <input v-model="f.upstreams[i]" class="input mono grow" placeholder="http://100.64.0.5:8080">
            <span v-if="targetInfo(u)" class="tag" :class="targetInfo(u)!.kind === 'unknown' ? '' : targetInfo(u)!.online ? 'tag--ok' : 'tag--bad'" style="max-width: 220px"><span class="ellipsis">{{ targetInfo(u)!.kind === 'unknown' ? 'unknown host' : targetInfo(u)!.name }}</span></span>
            <button v-if="f.upstreams.length > 1" class="btn btn--ghost btn--icon btn--sm" @click="f.upstreams.splice(i, 1)"><Icon name="x" :size="13" /></button>
          </div>
          <button class="text-btn small" style="align-self: flex-start" @click="f.upstreams.push('')">+ add target (load balancing)</button>
        </div>
        <div class="row-wrap" style="--gap: 18px">
          <label class="check"><input v-model="f.passHeaders" type="checkbox">Pass client IP / host headers</label>
          <label class="check"><input v-model="f.insecureTls" type="checkbox">Target uses a self-signed HTTPS cert</label>
        </div>
        <div class="form-grid">
          <div class="field"><label>Read timeout</label><input v-model="f.readTimeout" class="input mono" placeholder="default, e.g. 3600s"></div>
          <div class="field"><label>Write timeout</label><input v-model="f.writeTimeout" class="input mono" placeholder="default"></div>
          <div class="field"><label>Max upload size</label><input v-model="f.maxBody" class="input mono" placeholder="default, e.g. 100GB"></div>
        </div>
      </template>
      <div v-else-if="f.type === 'redirect'" class="form-grid">
        <div class="field full"><label>Redirect to</label><input v-model="f.redirectTo" class="input mono" placeholder="https://example.com{uri}"><span class="hint"><code>{uri}</code> keeps the path and query.</span></div>
        <div class="field"><label>Kind</label><select v-model="f.redirectCode" class="select"><option value="permanent">Permanent (308)</option><option value="temporary">Temporary (302)</option><option value="301">301</option><option value="302">302</option></select></div>
      </div>
      <div v-else class="form-grid">
        <div class="field full"><label>Body</label><input v-model="f.respondBody" class="input"></div>
        <div class="field"><label>Status</label><input v-model="f.respondStatus" class="input num"></div>
      </div>

      <div class="form-grid">
        <div class="field"><label>TLS certificate</label>
          <select v-model="tls" class="select"><option value="">Automatic (Let's Encrypt)</option><option v-for="s in tlsSnippets" :key="s" :value="s">{{ s }}</option></select>
        </div>
        <div v-if="hasSiteLog" class="field"><label>Access log</label>
          <div class="row"><label class="check"><input v-model="logOn" type="checkbox">Log to</label><input v-model="logName" class="input input--sm mono grow" :disabled="!logOn"></div>
          <span class="hint">/var/log/caddy/{{ logName || '…' }}.log</span>
        </div>
      </div>
      <div v-if="flagSnippets.length" class="row-wrap" style="--gap: 18px">
        <label v-for="s in flagSnippets" :key="s" class="check"><input type="checkbox" :checked="flag(s)" @change="setFlag(s, ($event.target as HTMLInputElement).checked)">import {{ s }}</label>
      </div>
      <div class="field">
        <label>Extra directives</label>
        <textarea v-model="f.extra" class="textarea mono" rows="5" spellcheck="false" placeholder="Matchers, headers, handle blocks… anything else, in Caddyfile syntax" />
        <span class="hint">Kept as written. Your custom rules (e.g. bot blocking) live here.</span>
      </div>
    </div>
    <textarea v-else v-model="raw" class="textarea mono" spellcheck="false" style="min-height: 50vh; font-size: 12.5px" />

    <template #foot>
      <button class="btn" @click="emit('close')">Cancel</button>
      <button class="btn btn--primary" :disabled="!valid" @click="save">Stage change</button>
    </template>
  </Modal>
</template>
