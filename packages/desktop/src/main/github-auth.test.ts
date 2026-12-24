import { afterEach, expect, mock, test } from "bun:test"

mock.module("electron", () => ({ shell: { openExternal: () => Promise.resolve() } }))
mock.module("./store", () => ({ getStore: () => undefined, removeStoreFileIfEmpty: () => undefined }))
mock.module("./vault-secrets", () => ({ vaultSecrets: { available: () => true } }))

const { cancelDeviceLogin, completeDeviceLogin, deviceLoginScope, startDeviceLogin } = await import("./github-auth")
const network = globalThis.fetch
afterEach(() => {
  globalThis.fetch = network
})

test("GitHub sign-in asks for the workflow permission only when automatic reviews need it", () => {
  expect(deviceLoginScope()).toBe("repo")
  expect(deviceLoginScope({ workflow: false })).toBe("repo")
  expect(deviceLoginScope({ workflow: true })).toBe("repo workflow")
})

test("a GitHub code that comes after a newer sign-in began does not take its place", async () => {
  const codes: ((code: string) => void)[] = []
  globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL) => {
      if (!String(input).endsWith("/login/device/code")) return Response.json({ error: "authorization_pending" })
      const code = Promise.withResolvers<string>()
      codes.push(code.resolve)
      return code.promise.then((name) =>
        Response.json({ device_code: name, user_code: name, verification_uri: "https://example.com/device" }),
      )
    },
    { preconnect: network.preconnect },
  )
  const left = startDeviceLogin().catch((error: Error) => error.message)
  const shown = startDeviceLogin()
  codes[1]!("SHOWN")
  expect((await shown).userCode).toBe("SHOWN")
  const waiting = completeDeviceLogin()
  codes[0]!("LATE")
  expect(await left).toBe("GitHub sign-in was cancelled.")
  // Leaving ends the wait for the code on screen, so nothing asks GitHub any more.
  cancelDeviceLogin()
  expect(await waiting).toEqual({ ok: false, error: "GitHub sign-in was cancelled." })
})
