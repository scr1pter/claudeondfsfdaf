import { describe, expect, test } from "bun:test"
import { VaultRestore } from "../src/vault-restore"

// The one Brain Vault restore tally (R45a): the CLI, the desktop and Settings → Memory → Backup count and word a
// restore through this module, so a fourth copy of the rule cannot drift from the other three.

const zero = { restored: 0, active: 0, pinned: 0, waiting: 0, known: 0, refused: 0 }
const none = VaultRestore.emptyTotals()

describe("VaultRestore", () => {
  const rows: {
    name: string
    results: { section: string; done: VaultRestore.Done }[]
    totals: VaultRestore.RestoreTotals
    parts: string[]
  }[] = [
    {
      name: "memory only",
      results: [
        {
          section: "memory",
          done: { ...zero, restored: 3, active: 1, pinned: 1, waiting: 2, known: 0, documents: 2 },
        },
      ],
      totals: { ...none, restored: 3, active: 1, pinned: 1, waiting: 2, documents: 2 },
      parts: ["1 in use (1 pinned)", "2 waiting for your review as before"],
    },
    {
      name: "learned only: skills and insights to review, never waiting as before",
      results: [
        { section: "skills", done: { ...zero, restored: 2, waiting: 2 } },
        { section: "insights", done: { ...zero, restored: 1, waiting: 1 } },
      ],
      totals: { ...none, restored: 3, skills: 2, insights: 1 },
      parts: ["2 learned skills to review", "1 workflow insight to review"],
    },
    {
      name: "mixed",
      results: [
        { section: "memory", done: { ...zero, restored: 1, active: 1, unreadable: false } },
        { section: "skills", done: { ...zero, restored: 1, waiting: 1 } },
      ],
      totals: { ...none, restored: 2, active: 1, skills: 1 },
      parts: ["1 in use", "0 waiting for your review as before", "1 learned skill to review"],
    },
    {
      name: "unreadable files count once each and nothing else",
      results: [
        { section: "memory", done: { unreadable: true } },
        { section: "future", done: { unreadable: true } },
      ],
      totals: { ...none, unreadable: 2 },
      parts: ["0 in use", "0 waiting for your review as before"],
    },
    {
      name: "known and refused count in every section",
      results: [
        { section: "memory", done: { ...zero, known: 3, refused: 2 } },
        { section: "skills", done: { ...zero, known: 1, refused: 1 } },
        { section: "insights", done: { ...zero, restored: 2, waiting: 2, refused: 1 } },
      ],
      totals: { ...none, restored: 2, insights: 2, known: 4, refused: 4 },
      parts: ["2 workflow insights to review"],
    },
  ]

  for (const row of rows)
    test(`tallies and words a restore: ${row.name}`, () => {
      const totals = VaultRestore.restoreTotals(row.results)
      expect(totals).toEqual(row.totals)
      expect(VaultRestore.restoredParts(totals)).toEqual(row.parts)
    })

  test("a memory file restored in parts adds each part, and a refused part counts the file once", () => {
    // The desktop sends a large memory file in parts and stops at the first part the engine refuses.
    const total = VaultRestore.emptyTotals()
    VaultRestore.addRestored(total, "memory", { ...zero, restored: 2, active: 2, pinned: 1 })
    VaultRestore.addRestored(total, "memory", { ...zero, restored: 1, waiting: 1 })
    VaultRestore.addRestored(total, "memory", { unreadable: true })
    expect(total).toEqual({ ...none, restored: 3, active: 2, pinned: 1, waiting: 1, unreadable: 1 })
    expect(VaultRestore.restoredParts(total)).toEqual(["2 in use (1 pinned)", "1 waiting for your review as before"])
  })

  test("the module is browser-safe, and the CLI, the desktop and the Backup tab all count through it", async () => {
    const read = (file: string) => Bun.file(new URL(file, import.meta.url)).text()
    expect(await read("../src/vault-restore.ts")).not.toMatch(/from "node:/)
    const callers = {
      engine: await read("../../engine/src/cli/cmd/vault.ts"),
      desktop: await read("../../desktop/src/main/vault-backup.ts"),
      app: await read("../../app/src/components/settings-v2/memory-backup-model.ts"),
    }
    for (const [name, source] of Object.entries(callers)) {
      expect([name, source.includes('from "@vectordevai/schema/vault-restore"')]).toEqual([name, true])
      // No caller keeps its own counting or its own phrase for what came back.
      expect([name, /\.(active|pinned|waiting) \+=/.test(source)]).toEqual([name, false])
      expect([name, source.includes("waiting for your review as before`")]).toEqual([name, false])
    }
  })
})
