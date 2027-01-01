import { useEffect, useState } from 'preact/hooks'
import { api, type Board, type BoardRoom } from '../api.ts'
import { copyText, ErrorBox, Loading } from '../components/Shell.tsx'
import { addMonths, monthName, rupiah } from '../format.ts'
import { navigate, useLocation } from '../router.ts'
import { showError, showInfo } from '../store.ts'

const PROPERTIES = [
  { slug: 'gending', name: 'Gending' },
  { slug: 'kalisari', name: 'Kalisari' },
]

const STATUS_TEXT: Record<BoardRoom['status'], string> = {
  lunas: 'Lunas',
  belum: 'Belum',
  cek_bukti: 'Cek bukti',
  kosong: 'Kosong',
  tidak_ditagih: 'Tidak ditagih',
  nonsewa: '',
}

const SHORT_LABEL: Record<string, string> = { 'Tempat cucian': 'Cucian' }

function lastProperty(): string {
  try {
    return localStorage.getItem('lokasi') ?? 'gending'
  } catch {
    return 'gending'
  }
}

export function recapText(b: Board): string {
  const rooms = b.rooms.filter((r) => r.kind === 'sewa')
  const line = (r: BoardRoom) => `- Kamar ${r.number}${r.tenantName ? ` (${r.tenantName})` : ''}`
  const belum = rooms.filter((r) => r.status === 'belum' || r.status === 'cek_bukti')
  const lunas = rooms.filter((r) => r.status === 'lunas')
  const kosong = rooms.filter((r) => r.status === 'kosong')
  return [
    `Rekap Kos ${b.property.name}, ${monthName(b.period)}`,
    `Uang masuk ${rupiah(b.summary.collected)} dari ${rupiah(b.summary.expected)}`,
    `${b.summary.occupied} kamar terisi, ${b.summary.vacant} kosong`,
    '',
    `Belum bayar (${belum.length}):`,
    ...(belum.length
      ? belum.map((r) => `${line(r)}${r.status === 'cek_bukti' ? ', sudah kirim bukti' : ''}`)
      : ['- tidak ada']),
    '',
    `Lunas (${lunas.length}):`,
    ...(lunas.length ? lunas.map(line) : ['- tidak ada']),
    '',
    `Kosong: ${kosong.length ? kosong.map((r) => r.number).join(', ') : 'tidak ada'}`,
  ].join('\n')
}

function Summary(props: { board: Board }) {
  const { board } = props
  const rooms = board.rooms
  const belum = rooms.filter((r) => r.status === 'belum').map((r) => r.number)
  const cek = rooms.filter((r) => r.status === 'cek_bukti' && r.tenancyId).map((r) => r.number)
  const s = board.summary
  return (
    <section class="card summary" aria-label="Ringkasan">
      {s.occupied === 0 ? (
        <p class="big">Belum ada kamar terisi.</p>
      ) : belum.length === 0 && cek.length === 0 ? (
        <p class="big good">Semua kamar terisi sudah lunas.</p>
      ) : (
        <>
          {belum.length > 0 && (
            <p class="big bad">
              {belum.length} kamar belum bayar: {belum.join(', ')}
            </p>
          )}
          {cek.length > 0 && (
            <p class="big">
              {cek.length} kamar sudah kirim bukti: {cek.join(', ')}
            </p>
          )}
        </>
      )}
      <p>
        Uang masuk <strong>{rupiah(s.collected)}</strong> dari {rupiah(s.expected)}
      </p>
      <p>
        {s.occupied} kamar terisi, {s.vacant} kosong
      </p>
    </section>
  )
}

function RoomBox(props: { room: BoardRoom; period: string }) {
  const r = props.room
  if (r.status === 'nonsewa') {
    const label = r.label ? (SHORT_LABEL[r.label] ?? r.label) : 'Bukan kamar sewa'
    return (
      <div class="room nonsewa">
        <span class="num">{r.number}</span>
        <span class="st">{label}</span>
      </div>
    )
  }
  const text = STATUS_TEXT[r.status]
  return (
    <button
      type="button"
      class={`room ${r.status}`}
      aria-label={`Kamar ${r.number}, ${text}${r.tenantName ? `, ${r.tenantName}` : ''}`}
      onClick={() => navigate(`/kamar/${r.id}?bulan=${props.period}`)}
    >
      <span class="num">{r.number}</span>
      <span class="st">{text}</span>
    </button>
  )
}

export function Home(props: { onLogout: () => void }) {
  const { query } = useLocation()
  const slug = query.get('lokasi') ?? lastProperty()
  const period = query.get('bulan')
  const [board, setBoard] = useState<Board | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let live = true
    setError(null)
    api<Board>(`/properties/${slug}/board${period ? `?period=${period}` : ''}`)
      .then((b) => live && setBoard(b))
      .catch((e) => live && setError((e as Error).message))
    return () => {
      live = false
    }
  }, [slug, period, reload])

  useEffect(() => {
    document.title = 'Catatan Kos'
    const refresh = () => document.visibilityState === 'visible' && setReload((n) => n + 1)
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [])

  const go = (nextSlug: string, nextPeriod: string | null) => {
    try {
      localStorage.setItem('lokasi', nextSlug)
    } catch {
      // Penyimpanan lokal tidak tersedia (mode privat); cukup lewat URL.
    }
    navigate(`/?lokasi=${nextSlug}${nextPeriod ? `&bulan=${nextPeriod}` : ''}`, true)
  }

  const shown = board && board.property.slug === slug ? board : null
  const copy = async (text: string, done: string) => {
    try {
      await copyText(text)
      showInfo(done)
    } catch (e) {
      showError((e as Error).message)
    }
  }

  return (
    <main>
      <fieldset class="tabs">
        <legend class="sr-only">Pilih kos</legend>
        {PROPERTIES.map((p) => (
          <button
            type="button"
            class="btn tab"
            aria-pressed={p.slug === slug}
            onClick={() => go(p.slug, shown?.period ?? period)}
          >
            {p.name}
          </button>
        ))}
      </fieldset>

      {error && (
        <>
          <ErrorBox message={error} />
          <button type="button" class="btn btn-secondary" onClick={() => setReload((n) => n + 1)}>
            Coba lagi
          </button>
        </>
      )}

      {!shown && !error && <Loading />}

      {shown && (
        <>
          <div class="month">
            <button
              type="button"
              class="btn btn-secondary"
              aria-label="Bulan sebelumnya"
              onClick={() => go(slug, addMonths(shown.period, -1))}
            >
              ‹
            </button>
            <strong>{monthName(shown.period)}</strong>
            <button
              type="button"
              class="btn btn-secondary"
              aria-label="Bulan berikutnya"
              onClick={() => go(slug, addMonths(shown.period, 1))}
            >
              ›
            </button>
          </div>
          {shown.period !== shown.currentPeriod && (
            <button type="button" class="btn btn-secondary" onClick={() => go(slug, null)}>
              Kembali ke bulan ini
            </button>
          )}

          {shown.summary.newProofsTotal > 0 && (
            <button type="button" class="btn btn-warn" onClick={() => navigate('/bukti')}>
              {shown.summary.newProofsTotal} bukti bayar baru, ketuk untuk cek
            </button>
          )}

          <Summary board={shown} />

          <div class="grid">
            {shown.rooms.map((r) => (
              <RoomBox key={r.id} room={r} period={shown.period} />
            ))}
          </div>

          <button
            type="button"
            class="btn btn-secondary"
            onClick={() => copy(recapText(shown), 'Rekap sudah disalin. Tempel di WhatsApp.')}
          >
            Salin rekap bulan ini
          </button>
          <button
            type="button"
            class="btn btn-secondary"
            onClick={() => copy(`${location.origin}/bayar`, 'Link form bayar sudah disalin.')}
          >
            Salin link form bayar
          </button>
          <button type="button" class="btn btn-secondary" onClick={props.onLogout}>
            Keluar dari aplikasi
          </button>
        </>
      )}
    </main>
  )
}
