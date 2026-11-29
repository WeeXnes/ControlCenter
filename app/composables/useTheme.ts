const theme = ref<'dark' | 'light'>('dark')

export function useTheme() {
  onMounted(() => {
    theme.value = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'
  })
  function set(t: 'dark' | 'light') {
    theme.value = t
    if (t === 'light') document.documentElement.setAttribute('data-theme', 'light')
    else document.documentElement.removeAttribute('data-theme')
    try { localStorage.setItem('cc-theme', t) } catch {}
  }
  return { theme, toggle: () => set(theme.value === 'dark' ? 'light' : 'dark'), set }
}
