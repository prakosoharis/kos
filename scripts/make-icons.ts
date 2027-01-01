/** Buat ikon PWA dari SVG sederhana. Jalankan sekali: node scripts/make-icons.ts */
import sharp from 'sharp'

const out = new URL('../src/web/public/', import.meta.url).pathname
const house = (scale: number) => {
  // Rumah putih di tengah; scale < 1 untuk ikon maskable (zona aman 80%).
  const t = (x: number, y: number) => `${256 + (x - 256) * scale} ${256 + (y - 256) * scale}`
  return `<path d="M${t(256, 96)} L${t(432, 236)} L${t(392, 236)} L${t(392, 412)} L${t(296, 412)} L${t(296, 316)} L${t(216, 316)} L${t(216, 412)} L${t(120, 412)} L${t(120, 236)} L${t(80, 236)} Z" fill="#fff"/>`
}
const svg = (rounded: boolean, scale: number) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" ${
      rounded ? 'rx="96"' : ''
    } fill="#1f5fcc"/>${house(scale)}</svg>`,
  )

await sharp(svg(true, 1)).resize(192).png().toFile(`${out}icon-192.png`)
await sharp(svg(true, 1)).resize(512).png().toFile(`${out}icon-512.png`)
await sharp(svg(false, 0.72)).resize(512).png().toFile(`${out}icon-maskable-512.png`)
await sharp(svg(false, 0.85)).resize(180).png().toFile(`${out}apple-touch-icon.png`)
await sharp(svg(true, 1)).resize(32).png().toFile(`${out}favicon.png`)
console.log('Ikon dibuat di', out)
