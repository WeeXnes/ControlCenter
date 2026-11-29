export default defineNuxtRouteMiddleware(async (to) => {
  const status = await $fetch<{ onboarded: boolean; authenticated: boolean; pending2fa: boolean }>('/api/auth/status').catch(() => null)
  if (!status) return
  if (!status.onboarded) return to.path === '/setup' ? undefined : navigateTo('/setup')
  if (to.path === '/setup') return navigateTo(status.authenticated ? '/' : '/login')
  if (!status.authenticated && to.path !== '/login') return navigateTo({ path: '/login', query: to.fullPath !== '/' ? { next: to.fullPath } : {} })
  if (status.authenticated && to.path === '/login') return navigateTo('/')
})
