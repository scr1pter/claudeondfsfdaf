import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import Store from "electron-store"
import {
  cleanupStoreFiles,
  deleteStoreFileIfEmpty,
  removeLegacyAccessFiles,
  setAsideDamagedStores,
} from "./store-cleanup"

const roots: string[] = []

async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), "vector-store-cleanup-"))
  roots.push(root)
  return root
}

async function writeStore(root: string, name: string, value: string, modified: Date) {
  await writeFile(join(root, name), value)
  await utimes(join(root, name), modified, modified)
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe("store cleanup", () => {
  test("removes empty scoped stores and leaves global stores alone", async () => {
    const root = await tempRoot()
    const now = new Date("2026-07-01T00:00:00.000Z")
    await writeStore(root, "vector.draft.empty.dat", "{}", now)
    await writeStore(root, "vector.workspace.empty.dat", "{\n}", now)
    await writeStore(root, "vector.global.dat", "{}", now)
    await writeStore(root, "vector.workspace.empty.dat.json", "{}", now)

    const result = await cleanupStoreFiles(root, now.getTime())

    expect(result.deleted.sort()).toEqual(["vector.draft.empty.dat", "vector.workspace.empty.dat"])
    expect((await readdir(root)).sort()).toEqual(["vector.global.dat", "vector.workspace.empty.dat.json"])
  })

  test("removes stale drafts by age without removing non-empty workspace stores", async () => {
    const root = await tempRoot()
    const now = new Date("2026-07-01T00:00:00.000Z")
    await writeStore(root, "vector.draft.old.dat", '{"draft:prompt":"hello"}', new Date("2026-05-01T00:00:00.000Z"))
    await writeStore(root, "vector.draft.recent.dat", '{"draft:prompt":"hello"}', now)
    await writeStore(
      root,
      "vector.workspace.old.dat",
      '{"workspace:layout":"wide"}',
      new Date("2025-01-01T00:00:00.000Z"),
    )
    await writeStore(root, "vector.workspace.recent.dat", '{"workspace:layout":"wide"}', now)

    const result = await cleanupStoreFiles(root, now.getTime())

    expect(result.deleted).toEqual(["vector.draft.old.dat"])
    expect((await readdir(root)).sort()).toEqual([
      "vector.draft.recent.dat",
      "vector.workspace.old.dat",
      "vector.workspace.recent.dat",
    ])
  })

  test("caps scoped stores by recency", async () => {
    const root = await tempRoot()
    const now = new Date("2026-07-01T00:00:00.000Z")
    await Promise.all(
      Array.from({ length: 102 }, (_, index) =>
        writeStore(
          root,
          `vector.draft.${index}.dat`,
          '{"draft:prompt":"hello"}',
          new Date(now.getTime() - index * 1000),
        ),
      ),
    )

    const result = await cleanupStoreFiles(root, now.getTime())

    const remaining = await readdir(root)

    expect(result.deleted.sort()).toEqual(["vector.draft.100.dat", "vector.draft.101.dat"])
    expect(remaining).toHaveLength(100)
  })

  test("removes a scoped store immediately when it becomes empty", async () => {
    const root = await tempRoot()
    await writeStore(root, "vector.draft.empty.dat", "{}", new Date("2026-07-01T00:00:00.000Z"))
    await writeStore(root, "vector.global.dat", "{}", new Date("2026-07-01T00:00:00.000Z"))

    expect(await deleteStoreFileIfEmpty(root, "vector.draft.empty.dat")).toBe(true)
    expect(await deleteStoreFileIfEmpty(root, "vector.global.dat")).toBe(false)
    expect(await readdir(root)).toEqual(["vector.global.dat"])
  })

  test("removes legacy access files and tolerates ones that are already gone", async () => {
    const root = await tempRoot()
    const now = new Date("2026-07-01T00:00:00.000Z")
    await writeStore(root, "vector-license.json", "{}", now)
    await writeStore(root, "vector-license-config.json", "{}", now)
    await writeStore(root, "vector.global.dat", "{}", now)

    await removeLegacyAccessFiles(root)
    await removeLegacyAccessFiles(join(root, "missing"))

    expect(await readdir(root)).toEqual(["vector.global.dat"])
  })
})

test("a store that cannot be read is set aside with what is in it, and a good one stays", async () => {
  const dir = await tempRoot()
  const damaged = { cut: '{"records":[{"provider":"verc', empty: "", zero: "\0".repeat(64), list: "[]" }
  await Promise.all(Object.entries(damaged).map(([name, text]) => writeFile(join(dir, name), text)))
  await writeFile(join(dir, "good"), '{"records":[]}')

  expect(setAsideDamagedStores(dir, [...Object.keys(damaged), "good", "missing"], 7)).toEqual(Object.keys(damaged))
  expect((await readdir(dir)).sort()).toEqual(
    [...Object.keys(damaged).map((name) => `${name}.damaged-7`), "good"].sort(),
  )
  for (const [name, text] of Object.entries(damaged))
    expect(await Bun.file(join(dir, `${name}.damaged-7`)).text()).toBe(text)

  // Now each opens as a new one does.
  Object.keys(damaged).forEach((name) =>
    expect(new Store({ name, cwd: dir, fileExtension: "" }).get("records")).toBeUndefined(),
  )
})
