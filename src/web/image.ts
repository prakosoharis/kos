/** Batas unggah di server (10 MB). */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024

/**
 * Perkecil foto di HP sebelum dikirim (sinyal dan kuota terbatas): sisi terpanjang maksimal 1600px,
 * JPEG kualitas 0,8. Kalau browser tidak bisa membaca fotonya, file asli dikirim dan server yang menilai.
 */
export async function shrinkImage(file: File, max = 1600, quality = 0.8): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
    const w = Math.max(1, Math.round(bmp.width * scale))
    const h = Math.max(1, Math.round(bmp.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(bmp, 0, 0, w, h)
    bmp.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    if (!blob) return file
    // Foto yang sudah kecil tidak perlu diganti dengan versi yang malah lebih besar.
    return blob.size < file.size || file.type !== 'image/jpeg' ? blob : file
  } catch {
    return file
  }
}

/** Kirim multipart dengan progres (fetch belum punya progres unggah). */
export function uploadForm(
  url: string,
  form: FormData,
  headers: Record<string, string>,
  onProgress: (fraction: number) => void,
): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total)
    }
    xhr.onload = () => {
      let body: unknown = null
      try {
        body = JSON.parse(xhr.responseText)
      } catch {
        body = null
      }
      resolve({ status: xhr.status, body })
    }
    xhr.onerror = () => reject(new Error('network'))
    xhr.ontimeout = () => reject(new Error('timeout'))
    xhr.timeout = 120_000
    xhr.send(form)
  })
}
