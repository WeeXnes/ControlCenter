<script setup lang="ts">
useHead({ title: 'Sign in' })
const route = useRoute()
const password = ref('')
const code = ref('')
const step = ref<'password' | 'totp'>('password')
const error = ref('')
const busy = ref(false)

onMounted(async () => {
  const s = await $fetch<any>('/api/auth/status').catch(() => null)
  if (s?.pending2fa) step.value = 'totp'
})

async function submit() {
  error.value = ''
  busy.value = true
  try {
    if (step.value === 'password') {
      const r = await api<{ requires2fa: boolean }>('/api/auth/login', { method: 'POST', body: { password: password.value } })
      password.value = ''
      if (r.requires2fa) { step.value = 'totp'; return }
    } else {
      await api('/api/auth/totp', { method: 'POST', body: { code: code.value } })
    }
    const next = typeof route.query.next === 'string' && route.query.next.startsWith('/') && !route.query.next.startsWith('//') ? route.query.next : '/'
    await navigateTo(next)
  } catch (e: any) {
    error.value = e.message
    if (/sign in again/i.test(e.message)) step.value = 'password'
    code.value = ''
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="auth rise">
    <div class="brand-big"><span>ControlCenter</span><span class="t3">/</span><span class="t2">Panel</span></div>
    <form class="stack" style="--gap: 16px" @submit.prevent="submit">
      <template v-if="step === 'password'">
        <div class="field">
          <label for="pw">Password</label>
          <input id="pw" v-model="password" class="input" type="password" autocomplete="current-password" autofocus required>
        </div>
      </template>
      <template v-else>
        <p class="t2">Enter the 6-digit code from your authenticator app, or a recovery code.</p>
        <div class="field">
          <label for="code">Code</label>
          <input id="code" v-model="code" class="input mono" inputmode="numeric" autocomplete="one-time-code" autofocus required maxlength="11">
        </div>
      </template>
      <Transition name="fade"><p v-if="error" class="c-bad small">{{ error }}</p></Transition>
      <button class="btn btn--primary" :disabled="busy">
        <span v-if="busy" class="spin" />{{ step === 'password' ? 'Sign in' : 'Verify' }}
      </button>
      <button v-if="step === 'totp'" type="button" class="text-btn small" @click="step = 'password'; api('/api/auth/logout', { method: 'POST' })">Use a different account</button>
    </form>
  </div>
</template>

<style scoped>
.auth { width: min(360px, 100%); }
.brand-big { display: flex; gap: 8px; font-size: 20px; font-weight: 600; color: var(--text); letter-spacing: -0.02em; margin-bottom: 36px; }
</style>
