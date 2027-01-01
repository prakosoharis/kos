import { useEffect, useState } from 'preact/hooks'

/** Router kecil berbasis History API. Cukup untuk beberapa halaman. */
const listeners = new Set<() => void>()

export function navigate(to: string, replace = false): void {
  if (to === location.pathname + location.search) return
  if (replace) history.replaceState(history.state, '', to)
  else history.pushState({ inApp: true }, '', to)
  window.scrollTo(0, 0)
  for (const fn of listeners) fn()
}

window.addEventListener('popstate', () => {
  for (const fn of listeners) fn()
})

export function useLocation(): { path: string; query: URLSearchParams } {
  const [, force] = useState(0)
  useEffect(() => {
    const fn = () => force((n) => n + 1)
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  }, [])
  return { path: location.pathname, query: new URLSearchParams(location.search) }
}

/** Kembali ke halaman sebelumnya di aplikasi, atau ke `fallback` kalau dibuka langsung dari link. */
export function goBack(fallback = '/'): void {
  if (history.state?.inApp) history.back()
  else navigate(fallback, true)
}
