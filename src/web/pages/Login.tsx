import { useState } from 'preact/hooks'
import { api, type Me, setCsrfToken } from '../api.ts'
import { Logo } from '../components/Icon.tsx'
import { ErrorBox } from '../components/Shell.tsx'
import { useOnline } from '../store.ts'

export function Login(props: { onLogin: (me: Me) => void }) {
  const online = useOnline()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: Event) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const me = await api<Me>('/auth/login', { method: 'POST', body: { username, password } })
      setCsrfToken(me.csrfToken)
      props.onLogin(me)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main>
      <div class="brand">
        <Logo />
        <h1>Catatan Kos</h1>
        <p>Masuk untuk melihat catatan kos.</p>
      </div>
      <form class="card" onSubmit={submit}>
        <label for="username">Nama pengguna</label>
        <input
          id="username"
          name="username"
          autocomplete="username"
          autocapitalize="none"
          spellcheck={false}
          required
          value={username}
          onInput={(e) => setUsername(e.currentTarget.value)}
        />
        <label for="password">Kata sandi</label>
        <input
          id="password"
          name="password"
          type="password"
          autocomplete="current-password"
          required
          value={password}
          onInput={(e) => setPassword(e.currentTarget.value)}
        />
        <ErrorBox message={error} />
        <button type="submit" class="btn" disabled={busy || !online}>
          {busy ? 'Sedang masuk…' : 'Masuk'}
        </button>
      </form>
    </main>
  )
}
