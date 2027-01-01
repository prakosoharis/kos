import { useCallback, useEffect, useState } from 'preact/hooks'
import {
  api,
  type Month,
  newKey,
  type Payment,
  type RoomDetail,
  type Tenancy,
  type TenancyBlock,
} from '../api.ts'
import { Icon, WhatsAppIcon } from '../components/Icon.tsx'
import { Dialog, ErrorBox, Loading, PageHead } from '../components/Shell.tsx'
import { TenantForm, type TenantValues } from '../components/TenantForm.tsx'
import { dateName, monthName, phoneDisplay, rupiah, todayJakarta } from '../format.ts'
import { goBack, navigate } from '../router.ts'
import { notifyChanged, showError, showUndo, useOnChanged, useOnline } from '../store.ts'

const MONTH_STATUS: Record<Month['status'], string> = {
  lunas: 'Lunas',
  belum_bayar: 'Belum bayar',
  cek_bukti: 'Ada bukti, perlu dicek',
  belum_waktunya: 'Belum waktunya',
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')

export function billMessage(d: RoomDetail, block: TenancyBlock): string {
  const link = `${location.origin}/bayar?k=${d.room.property.slug}-${d.room.number}`
  const months = block.unpaidPeriods.map(monthName).join(', ')
  return [
    `Halo ${block.tenancy.name}, ini dari pengelola Kos ${d.room.property.name}.`,
    `Pembayaran kamar ${d.room.number} untuk ${months} belum kami terima. Totalnya ${rupiah(block.unpaidTotal)}.`,
    `Kalau sudah transfer, kirim foto buktinya lewat link ini: ${link}`,
    'Terima kasih.',
  ].join('\n')
}

const waLink = (phone: string, text?: string) =>
  `https://wa.me/${phone}${text ? `?text=${encodeURIComponent(text)}` : ''}`

function History(props: { blocks: TenancyBlock[] }) {
  if (props.blocks.length === 0) return null
  return (
    <>
      <h2>Penghuni sebelumnya</h2>
      <ul class="card list">
        {props.blocks.map((b) => (
          <li key={b.tenancy.id}>
            <strong>{b.tenancy.name}</strong>
            <br />
            <span class="muted">
              {dateName(b.tenancy.moveIn)} sampai {b.tenancy.movedOut ? dateName(b.tenancy.movedOut) : '-'}
            </span>
            {b.unpaidTotal > 0 && (
              <>
                <br />
                <span class="muted">
                  Masih kurang {rupiah(b.unpaidTotal)} ({b.unpaidPeriods.map(monthName).join(', ')})
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

function ProofImage(props: { proofId: number; onClose: () => void }) {
  return (
    <Dialog title="Foto bukti bayar" onClose={props.onClose}>
      <img src={`/api/v1/proofs/${props.proofId}/image`} alt="Foto bukti transfer" class="proof-img" />
      <button type="button" class="btn btn-neutral" onClick={props.onClose}>
        Tutup
      </button>
    </Dialog>
  )
}

function Months(props: { block: TenancyBlock; onChange: () => void }) {
  const online = useOnline()
  const [busy, setBusy] = useState<string | null>(null)
  const [photo, setPhoto] = useState<number | null>(null)
  const t = props.block.tenancy

  const run = async (period: string, fn: () => Promise<void>) => {
    setBusy(period)
    try {
      await fn()
      props.onChange()
    } catch (e) {
      showError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const markPaid = (m: Month) =>
    run(m.period, async () => {
      const { payment } = await api<{ payment: Payment }>(`/tenancies/${t.id}/payments`, {
        method: 'POST',
        body: { period: m.period, paidOn: todayJakarta() },
        idempotencyKey: newKey(),
      })
      showUndo(`${monthName(m.period)} sudah ditandai lunas.`, async () => {
        await api(`/payments/${payment.id}/void`, { method: 'POST' })
        notifyChanged()
      })
    })

  const voidPayment = (m: Month) =>
    run(m.period, async () => {
      const id = m.paymentId!
      await api(`/payments/${id}/void`, { method: 'POST' })
      showUndo(`Pembayaran ${monthName(m.period)} dibatalkan.`, async () => {
        await api(`/payments/${id}/restore`, { method: 'POST' })
        notifyChanged()
      })
    })

  // Bulan ini dan tunggakan di atas (terbaru dulu); bulan yang belum waktunya di paling bawah.
  const months = [
    ...props.block.months.filter((m) => m.status !== 'belum_waktunya').reverse(),
    ...props.block.months.filter((m) => m.status === 'belum_waktunya'),
  ]
  return (
    <>
      <ul class="months" aria-label="Daftar bulan">
        {months.map((m) => (
          <li key={m.period} class={`month-item ${m.status}`}>
            <div class="head">
              <strong>{monthName(m.period)}</strong>
              <span class={`badge ${m.status}`}>
                {m.status === 'lunas' && <Icon name="check" />}
                {MONTH_STATUS[m.status]}
              </span>
            </div>
            <div class="amount">{rupiah(m.amount)}</div>
            <div class="actions">
              {m.status === 'lunas' ? (
                <>
                  {m.paymentProofId && (
                    <button
                      type="button"
                      class="btn btn-secondary btn-small"
                      onClick={() => setPhoto(m.paymentProofId)}
                    >
                      <Icon name="image" />
                      Bukti
                    </button>
                  )}
                  <button
                    type="button"
                    class="btn btn-neutral btn-small"
                    disabled={!online || busy !== null}
                    onClick={() => voidPayment(m)}
                  >
                    Batalkan
                  </button>
                </>
              ) : (
                <>
                  {m.status === 'cek_bukti' && (
                    <button
                      type="button"
                      class="btn btn-warn btn-small grow"
                      onClick={() => navigate(`/bukti?id=${m.proofId}`)}
                    >
                      Cek bukti
                    </button>
                  )}
                  <button
                    type="button"
                    class={`btn btn-small grow ${m.status === 'belum_waktunya' ? 'btn-secondary' : ''}`}
                    disabled={!online || busy !== null}
                    onClick={() => markPaid(m)}
                  >
                    {busy === m.period ? 'Menyimpan…' : 'Sudah bayar'}
                  </button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {photo !== null && <ProofImage proofId={photo} onClose={() => setPhoto(null)} />}
    </>
  )
}

function CheckoutDialog(props: { block: TenancyBlock; onDone: () => void; onClose: () => void }) {
  const online = useOnline()
  const [date, setDate] = useState(todayJakarta())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const t = props.block.tenancy
  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await api(`/tenancies/${t.id}/checkout`, { method: 'POST', body: { movedOut: date } })
      showUndo(`${t.name} sudah keluar. Kamar sekarang kosong.`, async () => {
        await api(`/tenancies/${t.id}/reopen`, { method: 'POST' })
        notifyChanged()
      })
      props.onDone()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Dialog title="Penghuni sudah keluar?" onClose={props.onClose}>
      <p>
        Data <strong>{t.name}</strong> akan dipindah ke riwayat dan kamar menjadi kosong.
      </p>
      {props.block.unpaidTotal > 0 && (
        <p class="warn">
          Masih ada yang belum dibayar: {rupiah(props.block.unpaidTotal)} (
          {props.block.unpaidPeriods.map(monthName).join(', ')}). Catatan ini tetap tersimpan.
        </p>
      )}
      <label for="out-date">Tanggal keluar</label>
      <input
        id="out-date"
        type="date"
        value={date}
        min={t.moveIn}
        max={todayJakarta()}
        onInput={(e) => setDate(e.currentTarget.value)}
      />
      <ErrorBox message={error} />
      <button type="button" class="btn btn-danger" disabled={busy || !online} onClick={submit}>
        {busy ? 'Menyimpan…' : 'Ya, kosongkan kamar'}
      </button>
      <button type="button" class="btn btn-neutral" onClick={props.onClose}>
        Tidak jadi
      </button>
    </Dialog>
  )
}

function Occupied(props: { detail: RoomDetail; block: TenancyBlock; onChange: () => void }) {
  const { detail, block } = props
  const t = block.tenancy
  const [editing, setEditing] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const overdueLeave = t.plannedMoveOut !== null && t.plannedMoveOut < todayJakarta()

  const saveEdit = async (v: TenantValues) => {
    const before: Tenancy = t
    await api(`/tenancies/${t.id}`, { method: 'PATCH', body: v })
    setEditing(false)
    showUndo('Data penghuni sudah diubah.', async () => {
      await api(`/tenancies/${t.id}`, {
        method: 'PATCH',
        body: {
          name: before.name,
          phone: before.phone,
          moveIn: before.moveIn,
          plannedMoveOut: before.plannedMoveOut,
          monthlyPrice: before.monthlyPrice,
        },
      })
      notifyChanged()
    })
    props.onChange()
  }

  return (
    <>
      <section class="card">
        <div class="person">
          <span class="avatar" aria-hidden="true">
            {initials(t.name)}
          </span>
          <div>
            <p class="big-name">{t.name}</p>
            <span class="muted">Penghuni sejak {dateName(t.moveIn)}</span>
          </div>
        </div>
        <ul class="facts-list">
          <li>
            <Icon name="phone" />
            <span>WhatsApp: {phoneDisplay(t.phone)}</span>
          </li>
          <li>
            <Icon name="money" />
            <span>{rupiah(t.monthlyPrice)} per bulan</span>
          </li>
          <li>
            <Icon name="calendar" />
            <span>Rencana keluar: {t.plannedMoveOut ? dateName(t.plannedMoveOut) : 'belum ada'}</span>
          </li>
        </ul>
        {overdueLeave && (
          <p class="banner warn">
            <Icon name="alert" />
            <span>Rencana keluar sudah lewat. Kalau penghuni sudah pergi, kosongkan kamar.</span>
          </p>
        )}
        {block.unpaidTotal > 0 ? (
          <p class="banner bad">
            <Icon name="alert" />
            <span>
              Belum bayar {rupiah(block.unpaidTotal)}: {block.unpaidPeriods.map(monthName).join(', ')}
            </span>
          </p>
        ) : (
          <p class="banner good">
            <Icon name="check" />
            <span>Tidak ada tunggakan.</span>
          </p>
        )}
      </section>

      {block.unpaidPeriods.length > 0 && (
        <a
          class="btn btn-wa"
          href={waLink(t.phone, billMessage(detail, block))}
          target="_blank"
          rel="noopener"
        >
          <WhatsAppIcon />
          Tagih lewat WhatsApp
        </a>
      )}
      <a class="btn btn-secondary" href={waLink(t.phone)} target="_blank" rel="noopener">
        <WhatsAppIcon />
        Chat WhatsApp
      </a>

      <h2>Pembayaran</h2>
      <Months block={block} onChange={props.onChange} />

      <h2>Data penghuni</h2>
      <button type="button" class="btn btn-secondary" onClick={() => setEditing(true)}>
        <Icon name="edit" />
        Ubah data penghuni
      </button>
      <button type="button" class="btn btn-danger" onClick={() => setLeaving(true)}>
        <Icon name="door" />
        Sudah keluar, kosongkan kamar
      </button>

      {editing && (
        <Dialog title="Ubah data penghuni" onClose={() => setEditing(false)}>
          <TenantForm
            initial={t}
            submitLabel="Simpan perubahan"
            onSubmit={saveEdit}
            onCancel={() => setEditing(false)}
          />
        </Dialog>
      )}
      {leaving && (
        <CheckoutDialog
          block={block}
          onClose={() => setLeaving(false)}
          onDone={() => {
            setLeaving(false)
            props.onChange()
          }}
        />
      )}
    </>
  )
}

function Vacant(props: { detail: RoomDetail; onChange: () => void }) {
  const { detail } = props
  const create = async (v: TenantValues) => {
    const { tenancy } = await api<{ tenancy: Tenancy }>(`/rooms/${detail.room.id}/tenancies`, {
      method: 'POST',
      body: v,
    })
    showUndo(`${tenancy.name} sudah dicatat sebagai penghuni kamar ${detail.room.number}.`, async () => {
      await api(`/tenancies/${tenancy.id}/cancel`, { method: 'POST' })
      notifyChanged()
    })
    props.onChange()
  }
  return (
    <>
      {detail.pendingProofs.length > 0 && (
        <p class="banner warn">
          <Icon name="alert" />
          <span>
            Ada {detail.pendingProofs.length} bukti bayar untuk kamar ini, tetapi kamarnya kosong. Isi data
            penghuni dulu, lalu cek buktinya.
          </span>
        </p>
      )}
      <p class="banner good">
        <Icon name="door" />
        <span>Kamar ini kosong.</span>
      </p>
      <h2>Isi penghuni baru</h2>
      <div class="card">
        <TenantForm
          initial={{ monthlyPrice: detail.room.basePrice }}
          submitLabel="Simpan penghuni"
          onSubmit={create}
        />
      </div>
    </>
  )
}

export function Room(props: { id: number }) {
  const [detail, setDetail] = useState<RoomDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    api<RoomDetail>(`/rooms/${props.id}`)
      .then((d) => {
        setDetail(d)
        setError(null)
        document.title = `Kamar ${d.room.number} ${d.room.property.name}`
      })
      .catch((e) => setError((e as Error).message))
  }, [props.id])
  useEffect(load, [load])
  useOnChanged(load)

  return (
    <main>
      <PageHead
        onBack={() => goBack('/')}
        overline={detail?.room.property.name}
        title={detail ? `Kamar ${detail.room.number}` : 'Kamar'}
      />
      <ErrorBox message={error} />
      {!detail && !error && <Loading />}
      {detail && detail.room.kind !== 'sewa' && <p>Kamar ini bukan kamar sewa ({detail.room.label}).</p>}
      {detail &&
        detail.room.kind === 'sewa' &&
        (detail.current ? (
          <Occupied detail={detail} block={detail.current} onChange={load} />
        ) : (
          <Vacant detail={detail} onChange={load} />
        ))}
      {detail && <History blocks={detail.history} />}
    </main>
  )
}
