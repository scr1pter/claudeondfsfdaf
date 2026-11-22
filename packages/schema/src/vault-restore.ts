export * as VaultRestore from "./vault-restore.js"

/*
 * A Brain Vault restore's tally and what it says came back, shared by `vector vault restore` (engine cli/cmd/vault.ts),
 * the desktop's restore (desktop main/vault-backup.ts) and Settings → Memory → Backup (app memory-backup-model.ts), so
 * the three count and word a restore the same way (R45a). Learned skills and workflow insights come back as proposals
 * whatever they were when the backup was made, so they are counted apart from memory's in use, pinned and waiting, and
 * never as "waiting for your review as before" (B10). It sits beside `Vault.SECTIONS` (vault.ts). Browser-safe: no Node
 * imports.
 */

/** What restoring one file, or one part of a memory file, did, as the engine answers it. */
export type Done =
  | { readonly unreadable: true }
  | {
      readonly unreadable?: false
      /** Entries brought back, and of them those in use, pinned, and waiting for review. */
      readonly restored: number
      readonly active: number
      readonly pinned: number
      readonly waiting: number
      /** Entries already in memory here, left as they are. */
      readonly known: number
      /** Entries the brain refused: forgotten here, a secret, or past what may wait for review. */
      readonly refused: number
      /** The file's documents, which a restore leaves out: the person adds their files again. */
      readonly documents?: number
    }

/** A restore's tally, which `addRestored` counts into. */
export type RestoreTotals = {
  restored: number
  active: number
  pinned: number
  waiting: number
  /** Learned skills and workflow insights brought back, each a proposal waiting for review (B10). */
  skills: number
  insights: number
  known: number
  refused: number
  /** Files this version of Vector cannot read, each counted once. */
  unreadable: number
  documents: number
}

/** A tally of nothing yet. */
export function emptyTotals(): RestoreTotals {
  return {
    restored: 0,
    active: 0,
    pinned: 0,
    waiting: 0,
    skills: 0,
    insights: 0,
    known: 0,
    refused: 0,
    unreadable: 0,
    documents: 0,
  }
}

/**
 * Counts one file, or one part of a memory file the desktop restores in parts, into `total`, and answers it. A file
 * this version of Vector cannot read counts once (the desktop stops at the first part the engine refuses); learned
 * skills and workflow insights count apart, and only memory adds to in use, pinned and waiting.
 */
export function addRestored(total: RestoreTotals, section: string, done: Done) {
  if (done.unreadable) {
    total.unreadable++
    return total
  }
  total.restored += done.restored
  total.known += done.known
  total.refused += done.refused
  total.documents += done.documents ?? 0
  if (section === "skills" || section === "insights") {
    total[section] += done.restored
    return total
  }
  total.active += done.active
  total.pinned += done.pinned
  total.waiting += done.waiting
  return total
}

/** The tally of a restore's files, each with its section and what restoring it did. */
export function restoreTotals(results: readonly { readonly section: string; readonly done: Done }[]) {
  const total = emptyTotals()
  for (const { section, done } of results) addRestored(total, section, done)
  return total
}

/**
 * What came back, as phrases: "N in use (M pinned)", "N waiting for your review as before", "N learned skill(s) to
 * review", "N workflow insight(s) to review". "As before" is memory's, and a restore of learned content only names no
 * memory, where "0 in use, 0 waiting … as before" would say nothing.
 */
export function restoredParts(total: {
  readonly active: number
  readonly pinned: number
  readonly waiting: number
  readonly skills: number
  readonly insights: number
}) {
  const memory = total.active || total.pinned || total.waiting || !(total.skills || total.insights)
  return [
    memory ? `${total.active} in use${total.pinned ? ` (${total.pinned} pinned)` : ""}` : undefined,
    memory ? `${total.waiting} waiting for your review as before` : undefined,
    total.skills ? `${total.skills} learned skill${total.skills === 1 ? "" : "s"} to review` : undefined,
    total.insights ? `${total.insights} workflow insight${total.insights === 1 ? "" : "s"} to review` : undefined,
  ].filter((part): part is string => part !== undefined)
}
