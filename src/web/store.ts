import { useEffect, useState } from 'preact/hooks'

/** Pesan di bagian bawah layar: konfirmasi dengan tombol "Batal", atau pesan gagal. */
export interface Notice {
  id: number
  kind: 'undo' | 'error' | 'info'
  message: string
  undo?: () => Promise<void>
}

let current: Notice | null = null
let seq = 0
let timer: ReturnType<typeof setTimeout> | undefined
const subs = new Set<(n: Notice | null) => void>()

function set(n: Notice | null, ms?: number) {
  current = n
  clearTimeout(timer)
  if (n && ms) timer = setTimeout(() => set(null), ms)
  for (const fn of subs) fn(current)
}

/** Tombol "Batal" tampil 8 detik. */
export const UNDO_MS = 8000
export const showUndo = (message: string, undo: () => Promise<void>) =>
  set({ id: ++seq, kind: 'undo', message, undo }, UNDO_MS)
export const showError = (message: string) => set({ id: ++seq, kind: 'error', message }, 8000)
export const showInfo = (message: string) => set({ id: ++seq, kind: 'info', message }, 4000)
export const clearNotice = () => set(null)

export function useNotice(): Notice | null {
  const [n, setN] = useState(current)
  useEffect(() => {
    subs.add(setN)
    return () => {
      subs.delete(setN)
    }
  }, [])
  return n
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}

/** Beri tahu halaman yang sedang terbuka bahwa data berubah (misalnya setelah tombol "Batal"). */
export const notifyChanged = () => window.dispatchEvent(new Event('kos:changed'))

export function useOnChanged(fn: () => void): void {
  useEffect(() => {
    window.addEventListener('kos:changed', fn)
    return () => window.removeEventListener('kos:changed', fn)
  }, [fn])
}
