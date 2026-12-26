import { expect, test } from "bun:test"
import { clearOldAppCache } from "./app-cache"

function fixture(clearCache: () => Promise<void>) {
  const values = new Map<string, unknown>()
  const logged: unknown[] = []
  const store = {
    get: (key: string) => values.get(key),
    set: (key: string, value: boolean) => void values.set(key, value),
  }
  return { logged, start: () => clearOldAppCache({ clearCache }, store, (_, error) => logged.push(String(error))) }
}

test("the app's old web cache is emptied once, not at every start", async () => {
  const cleared: number[] = []
  const app = fixture(async () => void cleared.push(1))
  await app.start()
  await app.start()
  expect(cleared).toHaveLength(1)
})

test("a cache that could not be emptied is written down and tried again at the next start", async () => {
  const tries: number[] = []
  const app = fixture(async () => {
    if (tries.push(1) === 1) throw new Error("busy")
  })
  await app.start()
  expect(app.logged).toEqual(["Error: busy"])
  await app.start()
  await app.start()
  expect(tries).toHaveLength(2)
})
