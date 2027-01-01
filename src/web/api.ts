/** Klien API. Semua error dilempar sebagai ApiError dengan pesan yang siap ditampilkan. */

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export const OFFLINE_MESSAGE = 'Tidak bisa terhubung. Periksa internet lalu coba lagi.'

let csrfToken = ''
export const setCsrfToken = (t: string) => {
  csrfToken = t
}

type Listener = () => void
const unauthorizedListeners = new Set<Listener>()
/** Dipanggil saat sesi habis (401) supaya aplikasi kembali ke halaman masuk. */
export const onUnauthorized = (fn: Listener) => {
  unauthorizedListeners.add(fn)
  return () => unauthorizedListeners.delete(fn)
}

interface Options {
  method?: 'GET' | 'POST' | 'PATCH'
  body?: unknown
  idempotencyKey?: string
}

export async function api<T>(path: string, opts: Options = {}): Promise<T> {
  const method = opts.method ?? 'GET'
  const headers: Record<string, string> = { accept: 'application/json' }
  if (method !== 'GET') {
    headers['content-type'] = 'application/json'
    headers['x-csrf-token'] = csrfToken
  }
  if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey
  let res: Response
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: method === 'GET' ? undefined : JSON.stringify(opts.body ?? {}),
    })
  } catch {
    throw new ApiError(0, 'OFFLINE', OFFLINE_MESSAGE)
  }
  if (res.status === 204) return undefined as T
  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    data = null
  }
  if (!res.ok) {
    const err = (data as { error?: { code: string; message: string } } | null)?.error
    if (res.status === 401 && path !== '/auth/login' && path !== '/auth/me') {
      for (const fn of unauthorizedListeners) fn()
    }
    throw new ApiError(res.status, err?.code ?? 'GANGGUAN', err?.message ?? 'Terjadi gangguan. Coba lagi.')
  }
  return data as T
}

export const newKey = () => crypto.randomUUID()

// ---- Tipe respons (mengikuti schema di server) ----

export type Role = 'admin' | 'pemilik'
export interface Me {
  user: { id: number; username: string; name: string; role: Role }
  csrfToken: string
}

export type BoardStatus = 'lunas' | 'belum' | 'cek_bukti' | 'kosong' | 'tidak_ditagih' | 'nonsewa'
export interface BoardRoom {
  id: number
  number: number
  kind: 'sewa' | 'penjaga' | 'fasilitas'
  label: string | null
  basePrice: number
  status: BoardStatus
  tenancyId: number | null
  tenantName: string | null
  amount: number
  paidOn: string | null
  activeTenancyId: number | null
}
export interface Board {
  property: { id: number; slug: string; name: string }
  period: string
  currentPeriod: string
  summary: {
    rented: number
    occupied: number
    vacant: number
    unpaid: number
    collected: number
    expected: number
    newProofs: number
    newProofsTotal: number
  }
  rooms: BoardRoom[]
}

export type MonthStatus = 'lunas' | 'cek_bukti' | 'belum_bayar' | 'belum_waktunya'
export interface Month {
  period: string
  status: MonthStatus
  amount: number
  paymentId: number | null
  proofId: number | null
  paymentProofId: number | null
}
export interface Tenancy {
  id: number
  roomId: number
  name: string
  phone: string
  moveIn: string
  plannedMoveOut: string | null
  movedOut: string | null
  billingStart: string
  monthlyPrice: number
}
export interface TenancyBlock {
  tenancy: Tenancy
  months: Month[]
  unpaidPeriods: string[]
  unpaidTotal: number
}
export interface RoomDetail {
  room: {
    id: number
    number: number
    kind: 'sewa' | 'penjaga' | 'fasilitas'
    label: string | null
    basePrice: number
    property: { slug: string; name: string }
  }
  current: TenancyBlock | null
  history: TenancyBlock[]
  pendingProofs: { id: number; period: string; amount: number; submittedName: string; createdAt: string }[]
}
export interface Payment {
  id: number
  tenancyId: number
  period: string
  amount: number
  paidOn: string | null
  proofId: number | null
  voidedAt: string | null
}

export interface ProofItem {
  id: number
  status: 'baru' | 'diterima' | 'ditolak'
  submittedName: string
  period: string
  amount: number
  paidOn: string
  createdAt: string
  reviewedAt: string | null
  room: { id: number; number: number; property: { slug: string; name: string } }
  tenant: { tenancyId: number; name: string; monthlyPrice: number } | null
  paymentId: number | null
  warnings: { code: string; message: string }[]
}
