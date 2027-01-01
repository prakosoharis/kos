import { useEffect, useMemo, useState } from 'preact/hooks'
import { api, newKey, OFFLINE_MESSAGE } from '../api.ts'
import { Icon, Logo } from '../components/Icon.tsx'
import { ErrorBox, Loading } from '../components/Shell.tsx'
import { addMonths, monthName, rupiah, todayJakarta } from '../format.ts'
import { MAX_UPLOAD_BYTES, shrinkImage, uploadForm } from '../image.ts'
import { useLocation } from '../router.ts'
import { useOnline } from '../store.ts'

interface PublicRooms {
  properties: { slug: string; name: string; rooms: { number: number; basePrice: number }[] }[]
}

const SAVED = 'kos-bayar'

interface Saved {
  property?: string
  room?: string
  name?: string
}

function readSaved(): Saved {
  try {
    return JSON.parse(localStorage.getItem(SAVED) ?? '{}') as Saved
  } catch {
    return {}
  }
}

function writeSaved(s: Saved) {
  try {
    localStorage.setItem(SAVED, JSON.stringify(s))
  } catch {
    // Mode privat: tidak apa-apa, isian hanya tidak diingat.
  }
}

export function Bayar() {
  const { query } = useLocation()
  const online = useOnline()
  const [data, setData] = useState<PublicRooms | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  // Link seperti /bayar?k=gending-5 langsung mengisi lokasi dan kamar.
  const preset = useMemo(() => {
    const m = /^([a-z0-9-]+?)-(\d+)$/.exec(query.get('k') ?? '')
    return m ? { property: m[1]!, room: m[2]! } : null
  }, [])
  const saved = useMemo(readSaved, [])
  const current = todayJakarta().slice(0, 7)

  const [property, setProperty] = useState(preset?.property ?? saved.property ?? '')
  const [room, setRoom] = useState(preset?.room ?? (preset ? '' : (saved.room ?? '')))
  const [name, setName] = useState(saved.name ?? '')
  const [period, setPeriod] = useState(current)
  const [amount, setAmount] = useState('')
  const [amountTouched, setAmountTouched] = useState(false)
  const [paidOn, setPaidOn] = useState(todayJakarta())
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [preparing, setPreparing] = useState(false)
  // Kunci dibuat sekali per isian. Kiriman ulang setelah gagal memakai kunci yang sama, jadi tidak dobel.
  const [key, setKey] = useState(newKey)
  const [sending, setSending] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  useEffect(() => {
    document.title = 'Kirim bukti bayar kos'
    api<PublicRooms>('/public/rooms')
      .then(setData)
      .catch((e) => setLoadError((e as Error).message))
  }, [])

  const prop = data?.properties.find((p) => p.slug === property)
  const roomInfo = prop?.rooms.find((r) => String(r.number) === room)

  // Jumlah otomatis diisi harga kamar, kecuali sudah diubah sendiri.
  useEffect(() => {
    if (!amountTouched) setAmount(roomInfo ? String(roomInfo.basePrice) : '')
  }, [roomInfo?.number, property, amountTouched])

  const changed = () => {
    setKey(newKey())
    setError(null)
  }

  const choosePhoto = async (file: File | undefined) => {
    changed()
    if (!file) return
    setPreparing(true)
    const blob = await shrinkImage(file)
    setPreparing(false)
    if (blob.size > MAX_UPLOAD_BYTES) {
      setError('Foto terlalu besar. Coba ambil foto layar (screenshot) bukti transfernya.')
      return
    }
    if (preview) URL.revokeObjectURL(preview)
    setPhoto(blob)
    setPreview(URL.createObjectURL(blob))
  }

  const months = [-3, -2, -1, 0, 1, 2].map((n) => addMonths(current, n))
  const amountNum = Number(amount.replace(/\D/g, ''))

  const submit = async (e: Event) => {
    e.preventDefault()
    setError(null)
    if (!prop || !roomInfo) return setError('Pilih kos dan nomor kamar.')
    if (!name.trim()) return setError('Tulis nama Anda.')
    if (!amountNum) return setError('Tulis jumlah yang ditransfer.')
    if (!photo) return setError('Pilih foto bukti transfer.')
    const form = new FormData()
    form.append('property', property)
    form.append('room', room)
    form.append('name', name.trim())
    form.append('period', period)
    form.append('amount', String(amountNum))
    form.append('paidOn', paidOn)
    form.append('photo', photo, 'bukti.jpg')
    setSending(0)
    try {
      const res = await uploadForm('/api/v1/public/proofs', form, { 'idempotency-key': key }, setSending)
      if (res.status === 200 || res.status === 201) {
        writeSaved({ property, room, name: name.trim() })
        setDone(true)
        window.scrollTo(0, 0)
        return
      }
      const msg = (res.body as { error?: { message?: string } } | null)?.error?.message
      setError(msg ?? 'Gagal mengirim. Coba lagi.')
    } catch {
      setError(`${OFFLINE_MESSAGE} Isian Anda tidak hilang, tinggal tekan Kirim lagi.`)
    } finally {
      setSending(null)
    }
  }

  const again = () => {
    setDone(false)
    setPhoto(null)
    if (preview) URL.revokeObjectURL(preview)
    setPreview(null)
    setKey(newKey())
    setPeriod(current)
    setPaidOn(todayJakarta())
  }

  if (done) {
    return (
      <main>
        <div class="card success" role="status">
          <span class="success-mark" aria-hidden="true">
            <Icon name="check" />
          </span>
          <h1 class="center">Bukti sudah terkirim</h1>
          <p class="center">
            {prop?.name}, kamar {room}, untuk {monthName(period)}.
          </p>
          <p class="center">Pemilik kos akan mengeceknya. Simpan foto bukti transfer Anda.</p>
        </div>
        <button type="button" class="btn btn-secondary" onClick={again}>
          Kirim bukti lain
        </button>
      </main>
    )
  }

  return (
    <main>
      <div class="brand">
        <Logo />
        <h1>Kirim bukti bayar kos</h1>
        <p>Tidak perlu daftar. Isi data lalu kirim foto bukti transfer.</p>
      </div>
      <ErrorBox message={loadError} />
      {!data && !loadError && <Loading />}
      {data && (
        <form onSubmit={submit} class="card">
          <label for="b-prop">Kos</label>
          <select
            id="b-prop"
            value={property}
            onChange={(e) => {
              setProperty(e.currentTarget.value)
              setRoom('')
              changed()
            }}
          >
            <option value="">Pilih kos</option>
            {data.properties.map((p) => (
              <option value={p.slug}>{p.name}</option>
            ))}
          </select>

          <label for="b-room">Nomor kamar</label>
          <select
            id="b-room"
            value={room}
            disabled={!prop}
            onChange={(e) => {
              setRoom(e.currentTarget.value)
              changed()
            }}
          >
            <option value="">Pilih nomor kamar</option>
            {prop?.rooms.map((r) => (
              <option value={String(r.number)}>Kamar {r.number}</option>
            ))}
          </select>

          <label for="b-name">Nama Anda</label>
          <input
            id="b-name"
            autocomplete="name"
            value={name}
            onInput={(e) => {
              setName(e.currentTarget.value)
              changed()
            }}
          />

          <label for="b-period">Bayar untuk bulan</label>
          <select
            id="b-period"
            value={period}
            onChange={(e) => {
              setPeriod(e.currentTarget.value)
              changed()
            }}
          >
            {months.map((m) => (
              <option value={m}>{monthName(m)}</option>
            ))}
          </select>

          <label for="b-amount">Jumlah yang ditransfer</label>
          <input
            id="b-amount"
            inputMode="numeric"
            value={amount}
            onInput={(e) => {
              setAmount(e.currentTarget.value.replace(/\D/g, ''))
              setAmountTouched(true)
              changed()
            }}
          />
          {amountNum > 0 && <p class="field-note">{rupiah(amountNum)}</p>}

          <label for="b-date">Tanggal transfer</label>
          <input
            id="b-date"
            type="date"
            value={paidOn}
            max={todayJakarta()}
            onInput={(e) => {
              setPaidOn(e.currentTarget.value)
              changed()
            }}
          />

          <p class="label-text">Foto bukti transfer</p>
          <input
            id="b-photo"
            class="sr-only"
            type="file"
            accept="image/*"
            onChange={(e) => choosePhoto(e.currentTarget.files?.[0])}
          />
          <label for="b-photo" class={`dropzone ${photo ? 'has-photo' : ''}`}>
            <Icon name={photo ? 'image' : 'camera'} />
            {photo ? 'Ganti foto' : 'Pilih foto bukti'}
          </label>
          {preparing && <p class="field-note">Menyiapkan foto…</p>}
          {preview && <img src={preview} alt="Foto yang akan dikirim" class="proof-img preview" />}

          <ErrorBox message={error} />
          {!online && (
            <p class="warn">Tidak ada internet. Tunggu sampai internet kembali lalu tekan Kirim.</p>
          )}
          <button type="submit" class="btn" disabled={sending !== null || preparing || !online}>
            {sending !== null ? `Mengirim… ${Math.round(sending * 100)}%` : 'Kirim bukti'}
          </button>
        </form>
      )}
    </main>
  )
}
