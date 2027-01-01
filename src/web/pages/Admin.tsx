import { useCallback, useEffect, useState } from 'preact/hooks'
import { api, type Board, type BoardRoom, type Me } from '../api.ts'
import { Dialog, ErrorBox, Loading } from '../components/Shell.tsx'
import { rupiah } from '../format.ts'
import { goBack } from '../router.ts'
import { showError, showInfo } from '../store.ts'

interface AdminUser {
  id: number
  username: string
  name: string
  role: 'admin' | 'pemilik'
  disabledAt: string | null
  activeSessions: number
}
interface AdminSession {
  id: number
  user: { id: number; username: string; name: string }
  userAgent: string | null
  createdAt: string
  lastSeenAt: string
  current: boolean
}

const KIND_LABEL = { sewa: 'Disewakan', penjaga: 'Penjaga', fasilitas: 'Fasilitas' } as const
const when = (iso: string) =>
  new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' })

function RoomEditor(props: { room: BoardRoom; onClose: () => void; onSaved: () => void }) {
  const r = props.room
  const [kind, setKind] = useState(r.kind)
  const [label, setLabel] = useState(r.label ?? '')
  const [price, setPrice] = useState(String(r.basePrice))
  const [error, setError] = useState<string | null>(null)
  const save = async (e: Event) => {
    e.preventDefault()
    try {
      await api(`/admin/rooms/${r.id}`, {
        method: 'PATCH',
        body: { kind, label: label.trim() || null, basePrice: Number(price) || 0 },
      })
      showInfo(`Kamar ${r.number} disimpan.`)
      props.onSaved()
    } catch (err) {
      setError((err as Error).message)
    }
  }
  return (
    <Dialog title={`Kamar ${r.number}`} onClose={props.onClose}>
      <form onSubmit={save}>
        <label for="r-kind">Jenis</label>
        <select
          id="r-kind"
          value={kind}
          onChange={(e) => setKind(e.currentTarget.value as BoardRoom['kind'])}
        >
          {Object.entries(KIND_LABEL).map(([k, v]) => (
            <option value={k}>{v}</option>
          ))}
        </select>
        <label for="r-label">
          Keterangan <span class="hint">(misalnya Musala)</span>
        </label>
        <input id="r-label" value={label} onInput={(e) => setLabel(e.currentTarget.value)} />
        {kind === 'sewa' && (
          <>
            <label for="r-price">Harga dasar per bulan</label>
            <input
              id="r-price"
              inputMode="numeric"
              value={price}
              onInput={(e) => setPrice(e.currentTarget.value.replace(/\D/g, ''))}
            />
            <p class="field-note">
              {rupiah(Number(price) || 0)}. Hanya untuk penghuni baru; harga penghuni sekarang diubah di
              halaman kamar.
            </p>
          </>
        )}
        <ErrorBox message={error} />
        <button type="submit" class="btn">
          Simpan
        </button>
        <button type="button" class="btn btn-secondary" onClick={props.onClose}>
          Tidak jadi
        </button>
      </form>
    </Dialog>
  )
}

function Rooms() {
  const [slug, setSlug] = useState('gending')
  const [board, setBoard] = useState<Board | null>(null)
  const [editing, setEditing] = useState<BoardRoom | null>(null)
  const load = useCallback(() => {
    api<Board>(`/properties/${slug}/board`)
      .then(setBoard)
      .catch((e) => showError((e as Error).message))
  }, [slug])
  useEffect(load, [load])
  const rented = board?.rooms.filter((r) => r.kind === 'sewa') ?? []
  return (
    <section>
      <h2>Kamar dan harga</h2>
      <select aria-label="Pilih kos" value={slug} onChange={(e) => setSlug(e.currentTarget.value)}>
        <option value="gending">Gending</option>
        <option value="kalisari">Kalisari</option>
      </select>
      {!board && <Loading />}
      {board && (
        <>
          <p class="muted">
            {rented.length} kamar disewakan, potensi {rupiah(rented.reduce((s, r) => s + r.basePrice, 0))} per
            bulan
          </p>
          <ul class="list card">
            {board.rooms.map((r) => (
              <li key={r.id} class="admin-row">
                <span>
                  <strong>Kamar {r.number}</strong>
                  <br />
                  <span class="muted">
                    {r.kind === 'sewa' ? rupiah(r.basePrice) : (r.label ?? KIND_LABEL[r.kind])}
                  </span>
                </span>
                <button type="button" class="btn btn-secondary btn-small" onClick={() => setEditing(r)}>
                  Ubah
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {editing && (
        <RoomEditor
          room={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            load()
          }}
        />
      )}
    </section>
  )
}

function UserEditor(props: { user: AdminUser | null; onClose: () => void; onSaved: () => void }) {
  const u = props.user
  const [username, setUsername] = useState('')
  const [name, setName] = useState(u?.name ?? '')
  const [role, setRole] = useState<AdminUser['role']>(u?.role ?? 'pemilik')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const save = async (e: Event) => {
    e.preventDefault()
    try {
      if (u) {
        await api(`/admin/users/${u.id}`, {
          method: 'PATCH',
          body: { name, role, ...(password ? { password } : {}) },
        })
      } else {
        await api('/admin/users', { method: 'POST', body: { username, name, role, password } })
      }
      showInfo('Akun disimpan.')
      props.onSaved()
    } catch (err) {
      setError((err as Error).message)
    }
  }
  return (
    <Dialog title={u ? `Akun ${u.username}` : 'Akun baru'} onClose={props.onClose}>
      <form onSubmit={save}>
        {!u && (
          <>
            <label for="u-username">
              Username <span class="hint">(huruf kecil, angka, titik, minus)</span>
            </label>
            <input
              id="u-username"
              autocapitalize="none"
              value={username}
              onInput={(e) => setUsername(e.currentTarget.value.toLowerCase())}
            />
          </>
        )}
        <label for="u-name">Nama tampilan</label>
        <input id="u-name" value={name} onInput={(e) => setName(e.currentTarget.value)} />
        <label for="u-role">Peran</label>
        <select
          id="u-role"
          value={role}
          onChange={(e) => setRole(e.currentTarget.value as AdminUser['role'])}
        >
          <option value="pemilik">Pemilik (tanpa halaman pengaturan)</option>
          <option value="admin">Admin</option>
        </select>
        <label for="u-pass">
          {u ? 'Password baru' : 'Password'} {u && <span class="hint">(kosongkan kalau tidak diganti)</span>}
        </label>
        <input
          id="u-pass"
          type="password"
          autocomplete="new-password"
          value={password}
          onInput={(e) => setPassword(e.currentTarget.value)}
        />
        {u && <p class="field-note">Mengganti password mengeluarkan akun ini dari semua HP.</p>}
        <ErrorBox message={error} />
        <button type="submit" class="btn">
          Simpan
        </button>
        <button type="button" class="btn btn-secondary" onClick={props.onClose}>
          Tidak jadi
        </button>
      </form>
    </Dialog>
  )
}

function Users(props: { onChange: () => void }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null)
  const [editing, setEditing] = useState<AdminUser | null | 'new'>(null)
  const load = useCallback(() => {
    api<{ users: AdminUser[] }>('/admin/users')
      .then((r) => setUsers(r.users))
      .catch((e) => showError((e as Error).message))
  }, [])
  useEffect(load, [load])
  const toggle = async (u: AdminUser) => {
    try {
      await api(`/admin/users/${u.id}`, { method: 'PATCH', body: { disabled: !u.disabledAt } })
      load()
      props.onChange()
    } catch (e) {
      showError((e as Error).message)
    }
  }
  return (
    <section>
      <h2>Akun</h2>
      {!users && <Loading />}
      <ul class="list card">
        {users?.map((u) => (
          <li key={u.id}>
            <strong>{u.name}</strong> ({u.username}), {u.role === 'admin' ? 'admin' : 'pemilik'}
            <br />
            <span class="muted">{u.disabledAt ? 'Nonaktif' : `${u.activeSessions} HP sedang masuk`}</span>
            <div class="row admin-actions">
              <button type="button" class="btn btn-secondary btn-small" onClick={() => setEditing(u)}>
                Ubah
              </button>
              <button type="button" class="btn btn-danger btn-small" onClick={() => toggle(u)}>
                {u.disabledAt ? 'Aktifkan' : 'Nonaktifkan'}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <button type="button" class="btn btn-secondary" onClick={() => setEditing('new')}>
        Tambah akun
      </button>
      {editing && (
        <UserEditor
          user={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            load()
            props.onChange()
          }}
        />
      )}
    </section>
  )
}

function Sessions(props: { version: number }) {
  const [sessions, setSessions] = useState<AdminSession[] | null>(null)
  const load = useCallback(() => {
    api<{ sessions: AdminSession[] }>('/admin/sessions')
      .then((r) => setSessions(r.sessions))
      .catch((e) => showError((e as Error).message))
  }, [])
  useEffect(load, [load, props.version])
  const revoke = async (s: AdminSession) => {
    try {
      await api(`/admin/sessions/${s.id}/revoke`, { method: 'POST' })
      showInfo('Sesi dicabut. HP itu harus masuk lagi.')
      load()
    } catch (e) {
      showError((e as Error).message)
    }
  }
  return (
    <section>
      <h2>HP yang sedang masuk</h2>
      {!sessions && <Loading />}
      <ul class="list card">
        {sessions?.map((s) => (
          <li key={s.id}>
            <strong>{s.user.name}</strong>
            {s.current && ' (HP ini)'}
            <br />
            <span class="muted">
              {s.userAgent ?? 'Perangkat tidak dikenal'}
              <br />
              Masuk {when(s.createdAt)}, terakhir aktif {when(s.lastSeenAt)}
            </span>
            {!s.current && (
              <div class="admin-actions">
                <button type="button" class="btn btn-danger btn-small" onClick={() => revoke(s)}>
                  Cabut
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

export function Admin(props: { me: Me }) {
  const [version, setVersion] = useState(0)
  useEffect(() => {
    document.title = 'Pengaturan'
  }, [])
  return (
    <main>
      <div class="topbar">
        <button type="button" class="btn btn-secondary" onClick={() => goBack('/')}>
          ‹ Kembali
        </button>
        <h1>Pengaturan</h1>
      </div>
      {props.me.user.role !== 'admin' ? (
        <p class="card">Halaman ini hanya untuk admin.</p>
      ) : (
        <>
          <Rooms />
          <Users onChange={() => setVersion((v) => v + 1)} />
          <Sessions version={version} />
          <p>
            <a href="/api/docs/" class="btn btn-secondary">
              Dokumentasi API
            </a>
          </p>
        </>
      )}
    </main>
  )
}
