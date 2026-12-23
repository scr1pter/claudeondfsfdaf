import { expect, test } from "bun:test"
import { clearAppCache } from "./app-cache"

const main = await Bun.file(new URL("./index.ts", import.meta.url)).text()

test("the app's web cache is emptied at each start, before a window can fill it", () => {
  const clearing = main.indexOf("clearAppCache(session.defaultSession")
  expect(clearing).toBeGreaterThan(main.indexOf("app.whenReady()"))
  expect(clearing).toBeLessThan(main.indexOf("restoreMainWindows()", main.indexOf("app.whenReady()")))
})

test("a cache that cannot be emptied is written down and does not stop the start", async () => {
  const logged: unknown[] = []
  await clearAppCache({ clearCache: () => Promise.reject(new Error("busy")) }, (message, error) =>
    logged.push(message, String(error)),
  )
  expect(logged).toEqual(["could not clear the app's web cache", "Error: busy"])
})
