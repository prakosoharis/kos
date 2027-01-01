import './styles.css'
import { type JSX, render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { api, type Me, onUnauthorized, setCsrfToken } from './api.ts'
import { Dialog, ErrorBox, Loading, NoticeBar, OfflineBanner } from './components/Shell.tsx'
import { Home } from './pages/Home.tsx'
import { Login } from './pages/Login.tsx'
import { Room } from './pages/Room.tsx'
import { goBack, navigate, useLocation } from './router.ts'
import { clearNotice } from './store.ts'

function Placeholder(props: { title: string }) {
  return (
    <main>
      <div class="topbar">
        <button type="button" class="btn btn-secondary" onClick={() => goBack('/')}>
          ‹ Kembali
        </button>
        <h1>{props.title}</h1>
      </div>
      <p>Halaman ini sedang disiapkan.</p>
    </main>
  )
}

type Session = Me | null | 'loading' | 'offline'

function OwnerApp(props: { onLogout: () => void }) {
  const { path } = useLocation()
  const room = /^\/kamar\/(\d+)$/.exec(path)
  if (room) return <Room id={Number(room[1])} />
  if (path === '/bukti') return <Placeholder title="Cek bukti bayar" />
  if (path === '/admin') return <Placeholder title="Pengaturan" />
  return <Home onLogout={props.onLogout} />
}

function App() {
  const { path } = useLocation()
  const [session, setSession] = useState<Session>('loading')
  const [confirmLogout, setConfirmLogout] = useState(false)

  const loadMe = () => {
    setSession('loading')
    api<Me>('/auth/me')
      .then((me) => {
        setCsrfToken(me.csrfToken)
        setSession(me)
      })
      .catch((e) => setSession(e.status === 0 ? 'offline' : null))
  }
  useEffect(loadMe, [])
  useEffect(() => onUnauthorized(() => setSession(null)), [])

  const logout = async () => {
    setConfirmLogout(false)
    clearNotice()
    await api('/auth/logout', { method: 'POST' }).catch(() => {})
    setSession(null)
    navigate('/', true)
  }

  let page: JSX.Element
  if (path === '/bayar') page = <Placeholder title="Kirim bukti bayar" />
  else if (session === 'loading') page = <Loading />
  else if (session === 'offline')
    page = (
      <main>
        <ErrorBox message="Tidak bisa terhubung. Periksa internet lalu coba lagi." />
        <button type="button" class="btn" onClick={loadMe}>
          Coba lagi
        </button>
      </main>
    )
  else if (session === null) page = <Login onLogin={setSession} />
  else page = <OwnerApp onLogout={() => setConfirmLogout(true)} />

  return (
    <>
      <OfflineBanner />
      {page}
      <NoticeBar />
      {confirmLogout && (
        <Dialog title="Keluar dari aplikasi?" onClose={() => setConfirmLogout(false)}>
          <p>Setelah keluar, Anda harus memasukkan nama pengguna dan kata sandi lagi.</p>
          <button type="button" class="btn btn-danger" onClick={logout}>
            Ya, keluar
          </button>
          <button type="button" class="btn btn-secondary" onClick={() => setConfirmLogout(false)}>
            Tidak jadi
          </button>
        </Dialog>
      )}
    </>
  )
}

render(<App />, document.getElementById('app')!)
