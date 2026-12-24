import { createHash } from "node:crypto"

// Which of Codium's 80% usage alerts this computer has sent. Every window checks for the alert and Vector restarts many
// times in a billing period, so the main process remembers it once for the app (codium-usage-alert.ts in the app).

export const USAGE_ALERTS_STORE = "usage-alerts"
const SENT = "sent"
// One account's alerts for years: one for each plan and renewal, and one more for the phones.
const KEEP = 100

type AlertStore = { get(key: string): unknown; set(key: string, value: unknown): void }

/** Takes `key` for the window that asks: true once, until `releaseUsageAlert` gives it back. */
export function claimUsageAlert(store: AlertStore, key: unknown) {
  const id = fingerprint(key)
  const sent = read(store)
  if (!id || sent.includes(id)) return false
  store.set(SENT, [...sent, id].slice(-KEEP))
  return true
}

/** Gives back the claim of an alert that did not go, so a later check tries it again. */
export function releaseUsageAlert(store: AlertStore, key: unknown) {
  const id = fingerprint(key)
  store.set(
    SENT,
    read(store).filter((item) => item !== id),
  )
}

function read(store: AlertStore) {
  const value = store.get(SENT)
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : []
}

// The key names the account by its email address, which this file does not keep.
function fingerprint(key: unknown) {
  if (typeof key !== "string" || !key || key.length > 1_000) return undefined
  return createHash("sha256").update(key).digest("hex").slice(0, 32)
}
