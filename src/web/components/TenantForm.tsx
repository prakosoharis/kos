import { useState } from 'preact/hooks'
import { monthName, rupiah, todayJakarta } from '../format.ts'
import { useOnline } from '../store.ts'
import { ErrorBox } from './Shell.tsx'

export interface TenantValues {
  name: string
  phone: string
  moveIn: string
  plannedMoveOut: string | null
  monthlyPrice: number
}

export function TenantForm(props: {
  initial?: Partial<TenantValues>
  submitLabel: string
  onSubmit: (v: TenantValues) => Promise<void>
  onCancel?: () => void
}) {
  const online = useOnline()
  const init = props.initial ?? {}
  const [name, setName] = useState(init.name ?? '')
  const [phone, setPhone] = useState(init.phone ? `0${init.phone.slice(2)}` : '')
  const [moveIn, setMoveIn] = useState(init.moveIn ?? todayJakarta())
  const [moveOut, setMoveOut] = useState(init.plannedMoveOut ?? '')
  const [price, setPrice] = useState(String(init.monthlyPrice ?? ''))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const priceNum = Number(price.replace(/\D/g, ''))
  const thisMonth = todayJakarta().slice(0, 7)
  const oldTenant = !props.initial?.name && moveIn.slice(0, 7) < thisMonth

  const submit = async (e: Event) => {
    e.preventDefault()
    setError(null)
    if (!priceNum) {
      setError('Harga per bulan wajib diisi.')
      return
    }
    setBusy(true)
    try {
      await props.onSubmit({
        name,
        phone,
        moveIn,
        plannedMoveOut: moveOut || null,
        monthlyPrice: priceNum,
      })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <label for="t-name">Nama penghuni</label>
      <input
        id="t-name"
        required
        autocomplete="off"
        value={name}
        onInput={(e) => setName(e.currentTarget.value)}
      />

      <label for="t-phone">Nomor WhatsApp</label>
      <input
        id="t-phone"
        type="tel"
        inputMode="tel"
        required
        placeholder="0812 3456 7890"
        autocomplete="off"
        value={phone}
        onInput={(e) => setPhone(e.currentTarget.value)}
      />

      <label for="t-in">Tanggal masuk</label>
      <input
        id="t-in"
        type="date"
        required
        value={moveIn}
        onInput={(e) => setMoveIn(e.currentTarget.value)}
      />
      {oldTenant && (
        <p class="field-note">
          Penghuni lama: tagihan dihitung mulai {monthName(thisMonth)}. Bulan sebelumnya tidak dihitung
          tunggakan.
        </p>
      )}

      <label for="t-out">
        Rencana tanggal keluar <span class="hint">(boleh kosong)</span>
      </label>
      <input
        id="t-out"
        type="date"
        value={moveOut}
        min={moveIn}
        onInput={(e) => setMoveOut(e.currentTarget.value)}
      />

      <label for="t-price">Harga per bulan</label>
      <input
        id="t-price"
        inputMode="numeric"
        required
        autocomplete="off"
        value={price}
        onInput={(e) => setPrice(e.currentTarget.value.replace(/\D/g, ''))}
      />
      {priceNum > 0 && <p class="field-note">{rupiah(priceNum)}</p>}

      <ErrorBox message={error} />
      <button type="submit" class="btn" disabled={busy || !online}>
        {busy ? 'Menyimpan…' : props.submitLabel}
      </button>
      {props.onCancel && (
        <button type="button" class="btn btn-secondary" onClick={props.onCancel}>
          Tidak jadi
        </button>
      )}
    </form>
  )
}
