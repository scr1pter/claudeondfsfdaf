import { describe, expect, test } from "bun:test"

// @vectordevai/effect-sqlite-node (a core dependency over Node's node:sqlite) opens each connection with a busy timeout,
// so its `PRAGMA journal_mode = WAL` waits out another process's WAL recovery (SQLITE_BUSY_RECOVERY) instead of failing
// at once. That is the gap #59 closed in core's own Node adapter. Core's tests run under Bun, so this pins the source,
// as there is no behavioral test of core's Node adapter either.

const read = (file: string) => Bun.file(new URL(file, import.meta.url)).text()

describe("effect-sqlite-node", () => {
  test("opens with a 5 s busy timeout, before the WAL switch", async () => {
    const source = await read("../../effect-sqlite-node/src/index.ts")
    const open = source.indexOf("new DatabaseSync(options.filename, {")
    const wal = source.indexOf('db.exec("PRAGMA journal_mode = WAL;")')
    expect(open).toBeGreaterThan(-1)
    expect(wal).toBeGreaterThan(open)
    expect(source.slice(open, source.indexOf("})", open))).toMatch(/\btimeout: options\.timeout \?\? 5000,/)
  })

  test("defaults the timeout as core's own Node adapter does", async () => {
    const fallback = (source: string) => /\btimeout: \w+\.timeout \?\? (\d+),/.exec(source)?.[1]
    expect([
      fallback(await read("../../effect-sqlite-node/src/index.ts")),
      fallback(await read("../src/database/sqlite.node.ts")),
    ]).toEqual(["5000", "5000"])
  })
})
