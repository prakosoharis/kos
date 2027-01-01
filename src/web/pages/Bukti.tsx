import { useCallback, useEffect, useState } from 'preact/hooks'
import { api, type ProofItem } from '../api.ts'
import { ErrorBox, Loading } from '../components/Shell.tsx'
import { dateName, monthName, rupiah } from '../format.ts'
import { goBack, navigate, useLocation } from '../router.ts'
import { notifyChanged, showError, showUndo, useOnChanged, useOnline } from '../store.ts'

function ProofCard(props: { proof: ProofItem; onChange: () => void }) {
  const online = useOnline()
  const [busy, setBusy] = useState(false)
  const p = props.proof
  const vacant = p.warnings.some((w) => w.code === 'KAMAR_KOSONG')
  const where = `${p.room.property.name} kamar ${p.room.number}`

  const act = async (action: 'accept' | 'reject') => {
    setBusy(true)
    try {
      await api(`/proofs/${p.id}/${action}`, { method: 'POST' })
      showUndo(
        action === 'accept'
          ? `${where}, ${monthName(p.period)} sudah ditandai lunas.`
          : `Bukti ${where} ditolak.`,
        async () => {
          await api(`/proofs/${p.id}/reset`, { method: 'POST' })
          notifyChanged()
        },
      )
      props.onChange()
    } catch (e) {
      showError((e as Error).message)
      props.onChange()
    } finally {
      setBusy(false)
    }
  }

  return (
    <article class="card" id={`bukti-${p.id}`} aria-label={`Bukti ${where}`}>
      <h2 class="proof-title">{where}</h2>
      <img
        src={`/api/v1/proofs/${p.id}/image`}
        alt={`Foto bukti transfer ${where}`}
        class="proof-img"
        loading="lazy"
      />
      <dl class="facts">
        <dt>Nama pengirim</dt>
        <dd>{p.submittedName}</dd>
        <dt>Untuk bulan</dt>
        <dd>{monthName(p.period)}</dd>
        <dt>Jumlah</dt>
        <dd>{rupiah(p.amount)}</dd>
        <dt>Tanggal transfer</dt>
        <dd>{dateName(p.paidOn)}</dd>
        <dt>Penghuni kamar</dt>
        <dd>{p.tenant ? `${p.tenant.name} (${rupiah(p.tenant.monthlyPrice)} per bulan)` : 'Kamar kosong'}</dd>
      </dl>
      {p.warnings.map((w) => (
        <p class="warn" key={w.code}>
          Perhatian: {w.message}
        </p>
      ))}
      {p.status === 'baru' ? (
        <>
          {vacant ? (
            <button type="button" class="btn" onClick={() => navigate(`/kamar/${p.room.id}`)}>
              Isi data penghuni dulu
            </button>
          ) : (
            <button type="button" class="btn" disabled={busy || !online} onClick={() => act('accept')}>
              Benar, tandai lunas
            </button>
          )}
          <button
            type="button"
            class="btn btn-danger"
            disabled={busy || !online}
            onClick={() => act('reject')}
          >
            Tolak bukti ini
          </button>
        </>
      ) : (
        <button
          type="button"
          class="btn btn-secondary"
          disabled={busy || !online}
          onClick={async () => {
            setBusy(true)
            try {
              await api(`/proofs/${p.id}/reset`, { method: 'POST' })
              props.onChange()
            } catch (e) {
              showError((e as Error).message)
            } finally {
              setBusy(false)
            }
          }}
        >
          Kembalikan ke daftar bukti baru
        </button>
      )}
    </article>
  )
}

export function Bukti() {
  const { query } = useLocation()
  const status = query.get('status') === 'ditolak' ? 'ditolak' : 'baru'
  const focus = Number(query.get('id')) || null
  const [proofs, setProofs] = useState<ProofItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    api<{ proofs: ProofItem[] }>(`/proofs?status=${status}`)
      .then((r) => {
        // Bukti yang dibuka dari halaman kamar ditampilkan paling atas.
        const list = focus
          ? [...r.proofs].sort((a, b) => Number(b.id === focus) - Number(a.id === focus))
          : r.proofs
        setProofs(list)
        setError(null)
      })
      .catch((e) => setError((e as Error).message))
  }, [status, focus])
  useEffect(() => {
    document.title = 'Cek bukti bayar'
    load()
  }, [load])
  useOnChanged(load)

  return (
    <main>
      <div class="topbar">
        <button type="button" class="btn btn-secondary" onClick={() => goBack('/')}>
          ‹ Kembali
        </button>
        <h1>{status === 'baru' ? 'Cek bukti bayar' : 'Bukti yang ditolak'}</h1>
      </div>
      <ErrorBox message={error} />
      {!proofs && !error && <Loading />}
      {proofs && proofs.length === 0 && (
        <p class="card">
          {status === 'baru' ? 'Tidak ada bukti baru. Semua sudah dicek.' : 'Tidak ada bukti yang ditolak.'}
        </p>
      )}
      {proofs?.map((p) => (
        <ProofCard key={p.id} proof={p} onChange={load} />
      ))}
      {status === 'baru' ? (
        <button type="button" class="btn btn-secondary" onClick={() => navigate('/bukti?status=ditolak')}>
          Lihat bukti yang ditolak
        </button>
      ) : (
        <button type="button" class="btn btn-secondary" onClick={() => navigate('/bukti', true)}>
          Lihat bukti baru
        </button>
      )}
    </main>
  )
}
