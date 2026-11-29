interface Toast { id: number; text: string; tone: 'ok' | 'bad' | 'warn' | 'info' }
interface ConfirmReq { title: string; body?: string; confirm?: string; danger?: boolean; typed?: string; resolve: (v: boolean) => void }

const toasts = ref<Toast[]>([])
const confirmReq = shallowRef<ConfirmReq | null>(null)
let seq = 0

export function useUi() {
  function toast(text: string, tone: Toast['tone'] = 'info', ms = 4200) {
    const id = ++seq
    toasts.value.push({ id, text, tone })
    if (toasts.value.length > 5) toasts.value.shift()
    setTimeout(() => { toasts.value = toasts.value.filter((t) => t.id !== id) }, tone === 'bad' ? ms + 3000 : ms)
  }
  function dismiss(id: number) {
    toasts.value = toasts.value.filter((t) => t.id !== id)
  }
  /** Promise-based confirm dialog. `typed` asks the user to type a name for destructive actions. */
  function confirm(opts: Omit<ConfirmReq, 'resolve'>): Promise<boolean> {
    return new Promise((resolve) => { confirmReq.value = { ...opts, resolve } })
  }
  return { toasts, toast, dismiss, confirm, confirmReq }
}
