import { describe, expect, test } from "bun:test"
import { createServerCredentials } from "@/context/server-credentials"

const URL_ = "https://build-box.local"
const settle = () => new Promise((done) => setTimeout(done))

/** A keychain that answers each read when told to. */
function fake() {
  const reads: PromiseWithResolvers<{ username?: string; password: string } | null>[] = []
  const deleted: string[] = []
  const credentials = createServerCredentials({
    get: () => {
      const next = Promise.withResolvers<{ username?: string; password: string } | null>()
      reads.push(next)
      return next.promise
    },
    set: async () => true,
    delete: async (url) => {
      deleted.push(url)
    },
  })
  return { credentials, reads, deleted }
}

describe("saved server passwords", () => {
  test("not read is not the same as none", async () => {
    const { credentials, reads } = fake()
    void credentials.read(URL_)
    expect(credentials.unread(URL_)).toBe("reading")
    reads[0]!.reject(new Error("locked"))
    await settle()
    expect(credentials.unread(URL_)).toBe("failed")
    void credentials.read(URL_)
    reads[1]!.resolve(null)
    await settle()
    expect(credentials.unread(URL_)).toBeUndefined()
    expect(credentials.known[URL_]).toBeUndefined()
  })

  test("a late read does not bring back what was changed meanwhile", async () => {
    const { credentials, reads, deleted } = fake()
    void credentials.read(URL_)
    credentials.set(URL_, { username: "vector", password: "new" })
    reads[0]!.resolve({ password: "old" })
    await settle()
    expect(credentials.known[URL_]).toEqual({ username: "vector", password: "new" })
    void credentials.read(URL_)
    credentials.remove(URL_)
    reads[1]!.resolve({ password: "old" })
    await settle()
    expect(credentials.known[URL_]).toBeUndefined()
    expect(deleted).toEqual([URL_])
  })

  test("a password that is known stays when a later read fails", async () => {
    const { credentials, reads } = fake()
    credentials.set(URL_, { password: "new" })
    void credentials.read(URL_)
    reads[0]!.reject(new Error("locked"))
    await settle()
    expect(credentials.known[URL_]?.password).toBe("new")
    expect(credentials.unread(URL_)).toBeUndefined()
  })
})
