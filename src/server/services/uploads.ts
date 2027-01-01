import { createHash, randomBytes } from 'node:crypto'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { invalid } from '../lib/errors.ts'

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
const ACCEPTED = new Set(['jpeg', 'png', 'webp'])

/**
 * Format dicek dari isi file (bukan ekstensi/MIME kiriman). Gambar diputar sesuai EXIF, diperkecil,
 * lalu di-encode ulang ke JPEG. sharp tidak menyalin metadata apa pun (EXIF, GPS, ICC) kecuali diminta.
 */
export async function processImage(input: Buffer): Promise<Buffer> {
  let format: string | undefined
  try {
    format = (await sharp(input, { limitInputPixels: 50_000_000 }).metadata()).format
  } catch {
    format = undefined
  }
  if (!format || !ACCEPTED.has(format)) throw invalid('File harus berupa foto (JPG atau PNG).')
  try {
    return await sharp(input, { limitInputPixels: 50_000_000 })
      .rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer()
  } catch {
    throw invalid('Foto tidak bisa dibaca. Coba ambil foto lagi.')
  }
}

const KEY_RE = /^[a-f0-9]{32}$/

export function proofPath(dir: string, key: string): string {
  if (!KEY_RE.test(key)) throw new Error('file_key tidak valid')
  return join(dir, key)
}

export async function saveProofFile(
  dir: string,
  data: Buffer,
): Promise<{ key: string; sha256: Buffer; bytes: number }> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const key = randomBytes(16).toString('hex')
  const final = proofPath(dir, key)
  const tmp = `${final}.tmp`
  await writeFile(tmp, data, { mode: 0o600 })
  await rename(tmp, final)
  return { key, sha256: createHash('sha256').update(data).digest(), bytes: data.length }
}

export async function deleteProofFile(dir: string, key: string): Promise<void> {
  await unlink(proofPath(dir, key)).catch(() => {})
}
