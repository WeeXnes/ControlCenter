/** $fetch with the panel's conventions: JSON, same-origin, readable errors, redirect on 401. */
export function errorMessage(e: any): string {
  return e?.data?.statusMessage || e?.data?.message || e?.statusMessage || e?.message || 'Request failed'
}

export async function api<T = any>(url: string, opts: { method?: string; body?: any; query?: Record<string, any> } = {}): Promise<T> {
  try {
    return await $fetch<T>(url, { method: (opts.method || 'GET') as any, body: opts.body, query: opts.query, credentials: 'same-origin' })
  } catch (e: any) {
    if (e?.status === 401 || e?.statusCode === 401) {
      const route = useRoute()
      if (!['/login', '/setup'].includes(route.path)) navigateTo('/login')
    }
    throw new Error(errorMessage(e))
  }
}

/** Calls a daemon method on a node through the panel's allowlisted RPC proxy. */
export async function rpc<T = any>(node: string, method: string, params: Record<string, any> = {}): Promise<T> {
  const res = await api<{ result: T }>(`/api/nodes/${node}/rpc`, { method: 'POST', body: { method, params } })
  return res.result
}

/** Runs an async action with a busy flag and a toast on failure (and optionally on success). */
export function useAction() {
  const busy = ref<string | null>(null)
  const { toast } = useUi()
  async function run<T>(key: string, fn: () => Promise<T>, success?: string): Promise<T | undefined> {
    busy.value = key
    try {
      const r = await fn()
      if (success) toast(success, 'ok')
      return r
    } catch (e: any) {
      toast(e.message || String(e), 'bad')
      return undefined
    } finally {
      if (busy.value === key) busy.value = null
    }
  }
  return { busy, run }
}
