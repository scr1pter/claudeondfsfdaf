// Turns the Signature shell on (or leaves it off) for a Playwright page, before the app loads.
//
// Specs and the tools in e2e/tools use this one helper, so the flag is set the same way everywhere
// (build plan 1.1): `settings.v3` holds `{"shell":{"signatureChoice":true}}`, what a person's own choice is stored as,
// so a page is on or off whatever the default is. The app mirrors the value to localStorage["vector.signature.v1"] so
// the first paint already knows. Writing both keeps the first paint right before the mirror has been written once. A
// partial settings object is fine: the app merges it with its defaults.

import type { Page } from "@playwright/test"

export const SETTINGS_KEY = "settings.v3"
export const SIGNATURE_MIRROR_KEY = "vector.signature.v1"
export const ONBOARDING_KEY = "vector.onboarding.v1"

export type SignatureSeed = {
  /** Default true. `false` seeds the old shell, used for the flag-off baselines. */
  on?: boolean
  /** Merged into settings.v3 next to the shell group, e.g. `{ general: { ... } }`. */
  settings?: Record<string, unknown>
  /** Extra localStorage entries, written as given (values are strings). */
  storage?: Record<string, string>
  /** Lets the quick tour come by itself after the first finished reply. It lies over the window and holds the keyboard. */
  tour?: boolean
}

/** The localStorage entries a page needs for the flag, plus the caller's own, in write order. */
export function signatureStorage(seed: SignatureSeed = {}): Record<string, string> {
  const on = seed.on ?? true
  const settings = {
    ...(seed.settings ?? {}),
    shell: { ...((seed.settings?.shell as object | undefined) ?? {}), signatureChoice: on },
  }
  return {
    [SETTINGS_KEY]: JSON.stringify(settings),
    [SIGNATURE_MIRROR_KEY]: on ? "1" : "0",
    ...(seed.storage ?? {}),
  }
}

/** Seeds the flag and the extra entries before any page script runs. Call before `page.goto`. */
export async function seedSignature(page: Page, seed: SignatureSeed = {}) {
  await page.addInitScript((entries) => {
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value)
  }, signatureStorage(seed))
  if (seed.on === false || seed.tour) return
  // Beside whatever flags the page has, which a reload keeps.
  await page.addInitScript((key) => {
    const flags = JSON.parse(localStorage.getItem(key) ?? "{}")
    localStorage.setItem(key, JSON.stringify({ ...flags, "tour-signature": true }))
  }, ONBOARDING_KEY)
}

/** True once the app has put `data-shell="signature"` on the root element. */
export function signatureAttached(page: Page) {
  return page.evaluate(() => document.documentElement.getAttribute("data-shell") === "signature")
}
