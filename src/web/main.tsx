import './styles.css'
import { type JSX, render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { api, type Me, onUnauthorized, setCsrfToken } from './api.ts'
import { Dialog, ErrorBox, Loading, NoticeBar, OfflineBanner } from './components/Shell.tsx'
import { Admin } from './pages/Admin.tsx'
import { Bayar } from './pages/Bayar.tsx'
import { Bukti } from './pages/Bukti.tsx'
import { Home } from './pages/Home.tsx'
import { Login } from './pages/Login.tsx'
import { Room } from './pages/Room.tsx'
import { navigate, useLocation } from './router.ts'
import { clearNotice } from './store.ts'

function NotFound() {
  return (
    <main>
      <h1>Halaman tidak ditemukan</h1>
      <button type="button" class="btn" onClick={() => navigate('/', true)}>
        Ke halaman utama
      </button>
    </main>
  )
}

type Session = Me | null | 'loading' | 'offline'

function OwnerApp(props: { me: Me; onLogout: () => void }) {
  const { path } = useLocation()
  const room = /^\/kamar\/(\d+)$/.exec(path)
  if (room) return <Room id={Number(room[1])} />
  if (path === '/bukti') return <Bukti />
  if (path === '/admin') return <Admin me={props.me} />
  if (path === '/') return <Home onLogout={props.onLogout} />
  return <NotFound />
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
  // Form /bayar untuk penghuni tidak butuh login, jadi sesi tidak perlu dicek di sana.
  useEffect(() => {
    if (path !== '/bayar') loadMe()
  }, [path === '/bayar'])
  useEffect(() => onUnauthorized(() => setSession(null)), [])

  const logout = async () => {
    setConfirmLogout(false)
    clearNotice()
    await api('/auth/logout', { method: 'POST' }).catch(() => {})
    setSession(null)
    navigate('/', true)
  }

  let page: JSX.Element
  if (path === '/bayar') page = <Bayar />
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
  else page = <OwnerApp me={session} onLogout={() => setConfirmLogout(true)} />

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

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Tanpa service worker aplikasi tetap jalan; hanya tidak bisa dibuka saat offline.
    })
  })
}
