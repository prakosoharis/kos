import type { Page } from '@playwright/test'

/** Akun uji yang hanya ada di database E2E. */
export const E2E_USER = { username: 'pemilik-uji', password: 'uji-e2e-rahasia' }

export async function loginAs(page: Page): Promise<void> {
  await page.goto('/')
  await page.getByLabel('Nama pengguna').fill(E2E_USER.username)
  await page.getByLabel('Kata sandi').fill(E2E_USER.password)
  await page.getByRole('button', { name: 'Masuk' }).click()
  await page.getByRole('button', { name: 'Gending' }).waitFor()
}
