import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { clearNotice, showError, showInfo, useNotice, useOnline } from '../store.ts'

export function OfflineBanner() {
  const online = useOnline()
  if (online) return null
  return (
    <div class="offline" role="alert">
      Tidak ada internet. Perubahan tidak bisa disimpan sampai internet kembali.
    </div>
  )
}

export function NoticeBar() {
  const n = useNotice()
  const [busy, setBusy] = useState(false)
  if (!n) return null
  const undo = async () => {
    if (!n.undo) return
    setBusy(true)
    try {
      await n.undo()
      showInfo('Sudah dibatalkan.')
    } catch (e) {
      showError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div class={`notice ${n.kind}`} role="status" aria-live="polite">
      <p>{n.message}</p>
      {n.kind === 'undo' ? (
        <button type="button" class="btn" onClick={undo} disabled={busy}>
          Batal
        </button>
      ) : (
        <button type="button" class="btn" onClick={clearNotice} aria-label="Tutup pesan">
          Tutup
        </button>
      )}
    </div>
  )
}

export function Dialog(props: { title: string; onClose: () => void; children: ComponentChildren }) {
  return (
    <div class="backdrop">
      <button type="button" class="backdrop-close" aria-label="Tutup" onClick={props.onClose} />
      <div class="dialog" role="dialog" aria-modal="true" aria-label={props.title}>
        <h2>{props.title}</h2>
        {props.children}
      </div>
    </div>
  )
}

export function ErrorBox(props: { message: string | null }) {
  if (!props.message) return null
  return (
    <div class="error" role="alert">
      {props.message}
    </div>
  )
}

export function Loading() {
  return <p class="loading">Memuat…</p>
}

/** Salin teks ke clipboard, dengan cadangan untuk browser lama. */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.className = 'sr-only'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    if (!ok) throw new Error('Gagal menyalin. Coba lagi.')
  }
}
