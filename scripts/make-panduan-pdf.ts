/** Cetak docs/panduan/panduan-orang-tua.html menjadi PDF A4 satu halaman. node scripts/make-panduan-pdf.ts */
import { chromium } from '@playwright/test'

const html = new URL('../docs/panduan/panduan-orang-tua.html', import.meta.url)
const out = new URL('../docs/panduan/panduan-orang-tua.pdf', import.meta.url).pathname
const browser = await chromium.launch()
const page = await browser.newPage()
await page.goto(html.href)
await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0))
await page.pdf({ path: out, format: 'A4', printBackground: true, preferCSSPageSize: true })
await browser.close()
console.log('PDF:', out)
