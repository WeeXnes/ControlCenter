<script setup lang="ts">
// Full ufw management: status, defaults, logging, rules (add/edit/move/delete), presets, blocked log.
const props = defineProps<{ node: string }>()
const { state } = useLive()
const { confirm, toast } = useUi()
const { busy, run } = useAction()
const st = ref<any>(null)
const error = ref('')
async function load() {
  try { st.value = await rpc(props.node, 'ufw.status'); error.value = '' } catch (e: any) { error.value = e.message }
}
onMounted(load)

async function act(params: any, msg?: string) {
  const r = await run('ufw', () => rpc(props.node, 'fw.ufw', params), msg)
  await load()
  return r
}

// ---------- Rule model ----------
interface Rule { action: string; direction: 'in' | 'out' | 'route'; interface: string; proto: string; port: string; app: string; from: string; fromPort: string; to: string; comment: string }
const emptyRule = (): Rule => ({ action: 'allow', direction: 'in', interface: '', proto: 'tcp', port: '', app: '', from: '', fromPort: '', to: '', comment: '' })

/** Reads one side of `ufw status numbered` ("10.0.0.5 22/tcp on eth0") back into fields. */
function side(s: string) {
  const out = { addr: '', port: '', proto: '', app: '', iface: '' }
  let t = s.replace('(v6)', '').trim()
  const on = t.match(/\s+on\s+(\S+)$/)
  if (on) { out.iface = on[1]!; t = t.slice(0, on.index).trim() }
  const rest: string[] = []
  for (const tok of t.split(/\s+/).filter(Boolean)) {
    const pm = tok.match(/^(\d[\d,:]*)(?:\/(tcp|udp))?$/)
    if (pm) { out.port = pm[1]!; out.proto = pm[2] || ''; continue }
    if (tok === 'Anywhere') continue
    if (/^[\d.:a-fA-F]+(\/\d+)?$/.test(tok) && /[.:]/.test(tok)) { out.addr = tok; continue }
    rest.push(tok)
  }
  out.app = rest.join(' ')
  return out
}
function toRule(r: any): Rule {
  const to = side(r.to), from = side(r.from)
  return {
    action: r.action, direction: r.direction === 'fwd' ? 'route' : r.direction === 'out' ? 'out' : 'in',
    interface: to.iface || from.iface, proto: to.proto || from.proto || (to.port ? 'any' : 'any'), port: to.port, app: to.app,
    from: from.addr, fromPort: from.port, to: to.addr, comment: r.comment || '',
  }
}
function payload(r: Rule) {
  return {
    action: r.action, direction: r.direction === 'route' ? 'in' : r.direction, route: r.direction === 'route', interface: r.interface || undefined,
    proto: r.app ? 'any' : r.proto, port: r.app ? undefined : r.port || undefined, app: r.app || undefined,
    from: r.from || 'any', fromPort: r.fromPort || undefined, to: r.to || 'any', comment: r.comment || undefined,
  }
}
function describe(r: any) {
  const x = toRule(r)
  const what = x.app ? x.app : x.port ? `${x.proto !== 'any' && x.proto ? x.proto.toUpperCase() + ' ' : ''}${x.port.replace(/:/g, '–')}` : 'all traffic'
  const from = x.from ? `from ${x.from}${x.fromPort ? `:${x.fromPort}` : ''}` : 'from anywhere'
  const to = x.to ? ` to ${x.to}` : ''
  const iface = x.interface ? ` on ${x.interface}` : ''
  return `${what} ${from}${to}${iface}`
}

// ---------- Editor ----------
const edit = ref<{ num: number | null; rule: Rule; position: string } | null>(null)
const ifaces = computed(() => (state.telemetry[props.node]?.net || []).map((i: any) => i.name))
function openRule(r?: any) { edit.value = { num: r ? r.num : null, rule: r ? toRule(r) : emptyRule(), position: 'end' } }
const PRESETS = [
  { label: 'SSH', rule: { port: '22', proto: 'tcp', comment: 'ssh' } },
  { label: 'HTTP', rule: { port: '80', proto: 'tcp', comment: 'http' } },
  { label: 'HTTPS', rule: { port: '443', proto: 'tcp', comment: 'https' } },
  { label: 'HTTP/3', rule: { port: '443', proto: 'udp', comment: 'http3' } },
  { label: 'Minecraft', rule: { port: '25565', proto: 'tcp', comment: 'minecraft' } },
  { label: 'WireGuard', rule: { port: '51820', proto: 'udp', comment: 'wireguard' } },
  { label: 'ControlCenter', rule: { port: '4382', proto: 'tcp', comment: 'controlcenter' } },
]
function preset(p: (typeof PRESETS)[number]) { Object.assign(edit.value!.rule, emptyRule(), p.rule) }
async function saveRule() {
  const e = edit.value!
  const rule = payload(e.rule)
  const ok = e.num
    ? await act({ action: 'replace', num: e.num, rule }, 'Rule updated')
    : await act({ action: 'add', rule, position: e.position === 'top' ? 1 : undefined }, 'Rule added')
  if (ok !== undefined) edit.value = null
}
async function del(r: any) {
  if (!(await confirm({ title: `Delete rule ${r.num}?`, body: `${r.action.toUpperCase()} ${describe(r)}`, confirm: 'Delete', danger: true }))) return
  act({ action: 'delete', num: r.num }, 'Rule deleted')
}
async function move(r: any, dir: -1 | 1) {
  const rule = payload(toRule(r))
  if (dir === -1) {
    await rpc(props.node, 'fw.ufw', { action: 'add', rule, position: r.num - 1 }).catch((e) => toast(e.message, 'bad'))
    await rpc(props.node, 'fw.ufw', { action: 'delete', num: r.num + 1 }).catch((e) => toast(e.message, 'bad'))
  } else {
    await rpc(props.node, 'fw.ufw', { action: 'add', rule, position: r.num + 2 }).catch((e) => toast(e.message, 'bad'))
    await rpc(props.node, 'fw.ufw', { action: 'delete', num: r.num }).catch((e) => toast(e.message, 'bad'))
  }
  load()
}

// ---------- Safety ----------
const sshAllowed = computed(() => (st.value?.rules || []).some((r: any) => r.action !== 'deny' && r.action !== 'reject' && r.direction !== 'out' && (/\b22\b/.test(r.to) || /ssh/i.test(r.to))))
async function setActive(on: boolean) {
  if (on && !sshAllowed.value && !(await confirm({ title: 'Enable ufw without an SSH rule?', body: 'No rule allows port 22. You could lose SSH access. The panel keeps working (the daemon connects outbound).', confirm: 'Enable anyway', danger: true }))) return load()
  if (!on && !(await confirm({ title: 'Disable the firewall?', confirm: 'Disable', danger: true }))) return load()
  act({ action: on ? 'enable' : 'disable' }, on ? 'Firewall enabled' : 'Firewall disabled')
}
async function setDefault(direction: string, policy: string) {
  if (direction === 'outgoing' && policy !== 'allow' && !(await confirm({ title: `Default ${policy} outgoing?`, body: 'Without explicit "allow out" rules this also blocks the daemon\'s connection to the panel, DNS and updates.', confirm: 'Change', danger: true }))) return load()
  act({ action: 'default', direction, policy }, 'Default policy updated')
}
async function reset() {
  if (!(await confirm({ title: 'Reset ufw?', body: 'Disables the firewall and deletes every rule.', confirm: 'Reset', danger: true, typed: 'reset' }))) return
  act({ action: 'reset' }, 'ufw reset')
}

// ---------- Blocked log ----------
const blocked = ref<any[] | null>(null)
async function loadBlocked() {
  const entries = await rpc(props.node, 'journal.query', { kernel: true, grep: 'UFW BLOCK', lines: 400, since: '-24h' }).catch(() => [])
  blocked.value = entries.map((e: any) => {
    const f = (k: string) => e.msg.match(new RegExp(`\\b${k}=(\\S*)`))?.[1]
    return { ts: e.ts, src: f('SRC'), dst: f('DST'), proto: f('PROTO'), spt: f('SPT'), dpt: f('DPT'), iface: f('IN') }
  }).reverse()
}
const blockedTop = computed(() => {
  const m = new Map<string, { src: string; count: number; ports: Set<string>; last: number }>()
  for (const b of blocked.value || []) {
    const x = m.get(b.src) || { src: b.src, count: 0, ports: new Set<string>(), last: 0 }
    x.count++
    if (b.dpt) x.ports.add(`${b.proto?.toLowerCase()}/${b.dpt}`)
    x.last = Math.max(x.last, b.ts)
    m.set(b.src, x)
  }
  return [...m.values()].sort((a, b) => b.count - a.count).slice(0, 40)
})
function denySource(src: string) { act({ action: 'add', rule: { action: 'deny', direction: 'in', from: src, to: 'any', proto: 'any', comment: 'blocked from panel' }, position: 1 }, `Denied ${src}`) }
function allowPort(b: any) { openRule(); Object.assign(edit.value!.rule, { port: String([...b.ports][0] || '').split('/')[1] || '', proto: String([...b.ports][0] || '').split('/')[0] || 'tcp' }) }
const tagFor = (a: string) => (a === 'allow' ? 'tag--ok' : a === 'limit' ? 'tag--warn' : 'tag--bad')
</script>

<template>
  <div>
    <p v-if="error" class="c-bad">{{ error }}</p>
    <div v-else-if="!st" class="skeleton" style="height: 200px" />
    <div v-else class="stack" style="--gap: 28px">
      <div class="card row-wrap between">
        <div class="row" style="--gap: 14px">
          <label class="switch"><input type="checkbox" :checked="st.active" :disabled="!!busy" @change="setActive(($event.target as HTMLInputElement).checked)"><span /></label>
          <div>
            <div class="t1" style="font-size: 16px">ufw is {{ st.active ? 'active' : 'inactive' }}</div>
            <div class="t3 small">{{ st.rules.length }} rules · logging {{ st.logging }}</div>
          </div>
        </div>
        <div class="row-wrap">
          <div v-for="d in ['incoming', 'outgoing', 'routed']" :key="d" class="field" style="width: 130px">
            <label class="micro">{{ d }}</label>
            <select class="select select--sm" :value="st.defaults?.[d]" @change="setDefault(d, ($event.target as HTMLSelectElement).value)">
              <option value="allow">allow</option><option value="deny">deny</option><option value="reject">reject</option><option v-if="d === 'routed'" value="disabled">disabled</option>
            </select>
          </div>
          <div class="field" style="width: 120px">
            <label class="micro">logging</label>
            <select class="select select--sm" :value="st.logging" @change="act({ action: 'logging', level: ($event.target as HTMLSelectElement).value })">
              <option v-for="l in ['off', 'low', 'medium', 'high', 'full']" :key="l">{{ l }}</option>
            </select>
          </div>
        </div>
      </div>

      <div v-if="st.active && !sshAllowed" class="card row warn" style="--gap: 12px"><Icon name="alert" class="c-warn" /><span class="grow">No rule allows SSH (port 22). Fine if you only use the panel's terminal; otherwise add one.</span><button class="btn btn--sm" @click="openRule(); preset(PRESETS[0]!)">Allow SSH</button></div>
      <div v-if="st.defaults?.outgoing && st.defaults.outgoing !== 'allow'" class="card row warn" style="--gap: 12px"><Icon name="alert" class="c-warn" /><span class="grow">Outgoing traffic is {{ st.defaults.outgoing }} by default. The daemon needs an "allow out" rule to the panel to stay connected.</span></div>

      <div>
        <div class="section-head">
          <h2 class="section-title">Rules</h2>
          <div class="row"><button class="btn btn--sm btn--ghost" @click="act({ action: 'reload' }, 'Reloaded')">Reload</button><button class="btn btn--sm btn--ghost" @click="reset">Reset</button><button class="btn btn--sm btn--primary" @click="openRule()"><Icon name="plus" :size="14" />Add rule</button></div>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th class="r">#</th><th>Action</th><th>Direction</th><th>Rule</th><th>Comment</th><th /></tr></thead>
            <TransitionGroup name="list" tag="tbody">
              <tr v-for="r in st.rules" :key="r.num + r.to + r.from">
                <td class="r num t3">{{ r.num }}</td>
                <td><span class="tag" :class="tagFor(r.action)">{{ r.action.toUpperCase() }}</span></td>
                <td class="small">{{ r.direction === 'fwd' ? 'forward' : r.direction || 'in' }}<span v-if="r.v6" class="tag" style="margin-left: 6px">v6</span></td>
                <td><div class="t1 small">{{ describe(r) }}</div><div class="mono t3 small">{{ r.to }} ← {{ r.from }}</div></td>
                <td class="small">{{ r.comment || '' }}</td>
                <td class="r">
                  <div class="row" style="--gap: 2px; justify-content: flex-end">
                    <template v-if="!r.v6">
                      <button class="btn btn--ghost btn--icon btn--sm" title="Move up" :disabled="r.num === 1 || !!busy" @click="move(r, -1)"><Icon name="arrowUp" :size="13" /></button>
                      <button class="btn btn--ghost btn--icon btn--sm" title="Move down" :disabled="!!busy" @click="move(r, 1)"><Icon name="arrowDown" :size="13" /></button>
                    </template>
                    <button class="btn btn--sm" @click="openRule(r)">Edit</button>
                    <button class="btn btn--ghost btn--icon btn--sm" title="Delete" @click="del(r)"><Icon name="trash" :size="13" /></button>
                  </div>
                </td>
              </tr>
            </TransitionGroup>
          </table>
          <div v-if="!st.rules.length" class="empty">No rules{{ st.active ? '' : ' (rules are listed while ufw is active)' }}.</div>
        </div>
      </div>

      <div>
        <div class="section-head"><h2 class="section-title">Blocked connections</h2><button class="btn btn--sm" @click="loadBlocked"><Icon name="refresh" :size="13" />{{ blocked ? 'Refresh' : 'Load last 24 h' }}</button></div>
        <p v-if="blocked && !blocked.length" class="t3 small">Nothing blocked in the last 24 h{{ st.logging === 'off' ? ' (logging is off)' : '' }}.</p>
        <div v-if="blocked?.length" class="table-wrap" style="max-height: 360px">
          <table class="table">
            <thead><tr><th>Source</th><th class="r">Hits</th><th>Ports</th><th>Last</th><th /></tr></thead>
            <tbody>
              <tr v-for="b in blockedTop" :key="b.src">
                <td class="mono t1">{{ b.src }}</td><td class="r num">{{ b.count }}</td><td class="mono small">{{ [...b.ports].slice(0, 6).join(' ') }}</td><td class="small">{{ ago(b.last) }}</td>
                <td class="r"><div class="row" style="--gap: 4px; justify-content: flex-end"><button class="btn btn--sm btn--ghost" @click="allowPort(b)">Allow port…</button><button class="btn btn--sm btn--danger" @click="denySource(b.src)">Deny source</button></div></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <details v-if="st.added"><summary class="micro" style="cursor: pointer">ufw show added</summary><pre class="codebox mt-8">{{ st.added }}</pre></details>
    </div>

    <Modal :open="!!edit" :title="edit?.num ? `Edit rule ${edit.num}` : 'Add rule'" :width="700" @close="edit = null">
      <div v-if="edit" class="stack" style="--gap: 18px">
        <div v-if="!edit.num" class="row-wrap" style="--gap: 6px"><span class="micro">Presets</span><button v-for="p in PRESETS" :key="p.label" class="btn btn--sm" @click="preset(p)">{{ p.label }}</button></div>
        <div class="form-grid">
          <div class="field"><label>Action</label>
            <div class="btn-group" style="align-self: flex-start"><button v-for="a in ['allow', 'deny', 'reject', 'limit']" :key="a" :class="{ active: edit.rule.action === a }" @click="edit.rule.action = a">{{ a }}</button></div>
            <span v-if="edit.rule.action === 'limit'" class="hint">Allows, but blocks sources that open 6+ connections in 30 s.</span>
          </div>
          <div class="field"><label>Direction</label>
            <div class="btn-group" style="align-self: flex-start"><button :class="{ active: edit.rule.direction === 'in' }" @click="edit.rule.direction = 'in'">incoming</button><button :class="{ active: edit.rule.direction === 'out' }" @click="edit.rule.direction = 'out'">outgoing</button><button :class="{ active: edit.rule.direction === 'route' }" @click="edit.rule.direction = 'route'">forward</button></div>
          </div>
          <div class="field"><label>Port / range</label><input v-model="edit.rule.port" class="input mono" :disabled="!!edit.rule.app" placeholder="22, 80,443 or 6000:6010"></div>
          <div class="field"><label>Protocol</label><select v-model="edit.rule.proto" class="select" :disabled="!!edit.rule.app"><option value="any">any</option><option value="tcp">tcp</option><option value="udp">udp</option></select></div>
          <div class="field"><label>From (source)</label><input v-model="edit.rule.from" class="input mono" placeholder="anywhere, or 10.0.0.0/8"></div>
          <div class="field"><label>Source port</label><input v-model="edit.rule.fromPort" class="input mono" placeholder="any"></div>
          <div class="field"><label>To (destination)</label><input v-model="edit.rule.to" class="input mono" placeholder="any address on this host"></div>
          <div class="field"><label>Interface</label><select v-model="edit.rule.interface" class="select"><option value="">any</option><option v-for="i in ifaces" :key="i" :value="i">{{ i }}</option></select></div>
          <div class="field"><label>App profile</label><select v-model="edit.rule.app" class="select"><option value="">none (use port)</option><option v-for="a in st?.apps || []" :key="a" :value="a">{{ a }}</option></select></div>
          <div class="field"><label>Comment</label><input v-model="edit.rule.comment" class="input" maxlength="120"></div>
          <div v-if="!edit.num" class="field"><label>Position</label><select v-model="edit.position" class="select"><option value="end">After existing rules</option><option value="top">First (highest priority)</option></select></div>
        </div>
        <p class="t3 small">ufw checks rules top to bottom and the first match wins.</p>
      </div>
      <template #foot><button class="btn" @click="edit = null">Cancel</button><button class="btn btn--primary" :disabled="busy === 'ufw' || (!edit?.rule.port && !edit?.rule.app && !edit?.rule.from)" @click="saveRule"><span v-if="busy === 'ufw'" class="spin" />{{ edit?.num ? 'Save rule' : 'Add rule' }}</button></template>
    </Modal>
  </div>
</template>

<style scoped>
.warn { border-color: color-mix(in srgb, var(--warning) 45%, var(--line)); }
</style>
