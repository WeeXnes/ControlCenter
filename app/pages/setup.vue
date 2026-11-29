<script setup lang="ts">
useHead({ title: 'Set up' })
const token = ref('')
const password = ref('')
const confirm = ref('')
const error = ref('')
const busy = ref(false)
const strength = computed(() => {
  const p = password.value
  let s = 0
  if (p.length >= 12) s++
  if (p.length >= 16) s++
  if (/[A-Z]/.test(p) && /[a-z]/.test(p)) s++
  if (/\d/.test(p)) s++
  if (/[^A-Za-z0-9]/.test(p)) s++
  return s
})

async function submit() {
  error.value = ''
  if (password.value !== confirm.value) { error.value = 'The passwords do not match.'; return }
  busy.value = true
  try {
    await api('/api/auth/setup', { method: 'POST', body: { setupToken: token.value, password: password.value } })
    await navigateTo('/settings?tab=nodes&add=1')
  } catch (e: any) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="auth rise">
    <h1 class="page-title">Set up ControlCenter</h1>
    <p class="t2 mt-8">Choose the admin password. The setup token is printed in the server log and stored in <code>~/.controlcenter/setup-token</code> on the panel host, so only someone with access to the server can claim it.</p>
    <form class="stack mt-24" style="--gap: 16px" @submit.prevent="submit">
      <div class="field">
        <label for="tok">Setup token</label>
        <input id="tok" v-model="token" class="input mono" autocomplete="off" spellcheck="false" required>
      </div>
      <div class="field">
        <label for="pw">Admin password</label>
        <input id="pw" v-model="password" class="input" type="password" autocomplete="new-password" minlength="12" required>
        <div class="row" style="--gap: 4px">
          <span v-for="i in 5" :key="i" class="seg" :style="{ background: i <= strength ? (strength >= 4 ? 'var(--success)' : strength >= 2 ? 'var(--warning)' : 'var(--danger)') : 'var(--surface-3)' }" />
        </div>
        <span class="hint">At least 12 characters.</span>
      </div>
      <div class="field">
        <label for="pw2">Repeat password</label>
        <input id="pw2" v-model="confirm" class="input" type="password" autocomplete="new-password" required>
      </div>
      <Transition name="fade"><p v-if="error" class="c-bad small">{{ error }}</p></Transition>
      <button class="btn btn--primary" :disabled="busy"><span v-if="busy" class="spin" />Create admin</button>
    </form>
  </div>
</template>

<style scoped>
.auth { width: min(440px, 100%); }
.seg { height: 3px; flex: 1; border-radius: 2px; transition: background-color 200ms; }
</style>
