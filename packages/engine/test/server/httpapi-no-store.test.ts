import { afterEach, describe, expect, test } from "bun:test"
import { Server } from "../../src/server/server"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"

afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
})

const cacheControl = async (path: string, directory: string) => {
  const abort = new AbortController()
  const response = await Server.Default().app.request(path, {
    headers: { "x-vector-directory": directory },
    signal: abort.signal,
  })
  const value = [response.status, response.headers.get("cache-control")]
  await response.body?.cancel()
  abort.abort()
  return value
}

// A browser may write any answer to its cache on disk unless the answer says "no-store".
describe("answers are never stored", () => {
  test("JSON answers and errors", async () => {
    await using tmp = await tmpdir()
    expect(await cacheControl("/session", tmp.path)).toEqual([200, "no-store"])
    expect(await cacheControl("/session/ses_missing/message", tmp.path)).toEqual([404, "no-store"])
  })

  test("both event streams", async () => {
    await using tmp = await tmpdir()
    expect(await cacheControl("/event", tmp.path)).toEqual([200, "no-store, no-transform"])
    expect(await cacheControl("/global/event", tmp.path)).toEqual([200, "no-store, no-transform"])
  })
})
