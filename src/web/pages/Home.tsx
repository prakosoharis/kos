import { useEffect, useState } from 'preact/hooks'
import { api, type Board, type BoardRoom } from '../api.ts'
import { Icon, Logo } from '../components/Icon.tsx'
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
  const belum = board.rooms.filter((r) => r.status === 'belum')
  const cek = board.rooms.filter((r) => r.status === 'cek_bukti' && r.tenancyId)
  const s = board.summary
  const percent = s.expected > 0 ? Math.round((s.collected / s.expected) * 100) : 0
  const open = (r: BoardRoom) => navigate(`/kamar/${r.id}?bulan=${board.period}`)

  return (
    <section class="card" aria-label="Ringkasan">
      {s.occupied === 0 ? (
        <p class="summary-status">Belum ada kamar terisi.</p>
      ) : belum.length === 0 && cek.length === 0 ? (
        <p class="summary-status good">
          <Icon name="check" />
          Semua kamar terisi sudah lunas.
        </p>
      ) : (
        <>
          {belum.length > 0 ? (
            <p class="summary-status bad">{belum.length} kamar belum bayar</p>
          ) : (
            <p class="summary-status">Tinggal cek bukti bayar</p>
          )}
          {cek.length > 0 && <p class="summary-sub">{cek.length} sudah kirim bukti (kuning)</p>}
          <div class="chips">
            {belum.map((r) => (
              <button
                type="button"
                class="chip-room"
                aria-label={`Kamar ${r.number} belum bayar`}
                onClick={() => open(r)}
              >
                {r.number}
              </button>
            ))}
            {cek.map((r) => (
              <button
                type="button"
                class="chip-room cek"
                aria-label={`Kamar ${r.number} sudah kirim bukti`}
                onClick={() => open(r)}
              >
                {r.number}
              </button>
            ))}
          </div>
        </>
      )}
      <div class="money">
        <div class="money-row">
          <span class="muted">Sudah masuk</span>
          <strong>{rupiah(s.collected)}</strong>
        </div>
        <div class="money-row">
          <span class="muted">Seharusnya</span>
          <strong class="muted">{rupiah(s.expected)}</strong>
        </div>
        <div class="bar" aria-hidden="true">
          <span style={{ width: `${percent}%` }} />
        </div>
        <div class="stats">
          <span>{s.occupied} kamar terisi</span>
          <span>{s.vacant} kosong</span>
        </div>
      </div>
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
      <header class="appbar">
        <Logo />
        <span class="appbar-title">Catatan Kos</span>
      </header>

      <fieldset class="seg">
        <legend class="sr-only">Pilih kos</legend>
        {PROPERTIES.map((p) => (
          <button
            type="button"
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
              class="icon-btn"
              aria-label="Bulan sebelumnya"
              onClick={() => go(slug, addMonths(shown.period, -1))}
            >
              <Icon name="chevronLeft" />
            </button>
            <strong>{monthName(shown.period)}</strong>
            <button
              type="button"
              class="icon-btn"
              aria-label="Bulan berikutnya"
              onClick={() => go(slug, addMonths(shown.period, 1))}
            >
              <Icon name="chevronRight" />
            </button>
          </div>
          {shown.period !== shown.currentPeriod && (
            <button type="button" class="link-btn" onClick={() => go(slug, null)}>
              Kembali ke bulan ini
            </button>
          )}

          {shown.summary.newProofsTotal > 0 && (
            <button type="button" class="alert-proof" onClick={() => navigate('/bukti')}>
              <Icon name="image" />
              <span class="grow">{shown.summary.newProofsTotal} bukti bayar baru, ketuk untuk cek</span>
              <Icon name="chevronRight" />
            </button>
          )}

          <Summary board={shown} />

          <div class="grid">
            {shown.rooms.map((r) => (
              <RoomBox key={r.id} room={r} period={shown.period} />
            ))}
          </div>

          <div class="card menu">
            <button
              type="button"
              class="menu-item"
              onClick={() => copy(recapText(shown), 'Rekap sudah disalin. Tempel di WhatsApp.')}
            >
              <Icon name="copy" />
              Salin rekap bulan ini
            </button>
            <button
              type="button"
              class="menu-item"
              onClick={() => copy(`${location.origin}/bayar`, 'Link form bayar sudah disalin.')}
            >
              <Icon name="link" />
              Salin link form bayar
            </button>
            <button type="button" class="menu-item quiet" onClick={props.onLogout}>
              <Icon name="logout" />
              Keluar dari aplikasi
            </button>
          </div>
        </>
      )}
    </main>
  )
}
