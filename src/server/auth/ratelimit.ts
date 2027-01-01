/**
 * Penghitung jendela geser di memori. Cukup karena aplikasi hanya satu instance; hitungan kembali
 * nol saat restart (deploy), dan itu bisa diterima.
 */
export class SlidingWindow {
  private readonly hits = new Map<string, number[]>()
  private readonly limit: number
  private readonly windowMs: number
  private readonly now: () => number

  constructor(limit: number, windowMs: number, now: () => number = Date.now) {
    this.limit = limit
    this.windowMs = windowMs
    this.now = now
  }

  private recent(key: string): number[] {
    const cutoff = this.now() - this.windowMs
    const list = (this.hits.get(key) ?? []).filter((t) => t > cutoff)
    if (list.length === 0) this.hits.delete(key)
    else this.hits.set(key, list)
    return list
  }

  isLimited(key: string): boolean {
    return this.recent(key).length >= this.limit
  }

  hit(key: string): void {
    const list = this.recent(key)
    list.push(this.now())
    this.hits.set(key, list)
    if (this.hits.size > 10_000) this.prune()
  }

  private prune(): void {
    for (const key of this.hits.keys()) this.recent(key)
  }
}
