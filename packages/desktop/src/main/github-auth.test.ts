import { afterEach, expect, mock, test } from "bun:test"

mock.module("electron", () => ({ shell: { openExternal: () => Promise.resolve() } }))
mock.module("./store", () => ({ getStore: () => undefined, removeStoreFileIfEmpty: () => undefined }))
mock.module("./vault-secrets", () => ({ vaultSecrets: { available: () => true } }))

const github = await import("./github-auth")
const gitlab = await import("./gitlab-auth")
const network = globalThis.fetch
afterEach(() => {
  globalThis.fetch = network
})

test("GitHub sign-in asks for the workflow permission only when automatic reviews need it", () => {
  expect(github.deviceLoginScope()).toBe("repo")
  expect(github.deviceLoginScope({ workflow: false })).toBe("repo")
  expect(github.deviceLoginScope({ workflow: true })).toBe("repo workflow")
})

for (const [host, auth, path] of [
  ["GitHub", github, "/login/device/code"],
  ["GitLab", gitlab, "/oauth/authorize_device"],
] as const)
  test(`a ${host} code that comes after a newer sign-in began does not take its place`, async () => {
    const codes: ((code: string) => void)[] = []
    globalThis.fetch = Object.assign(
      async (input: RequestInfo | URL) => {
        if (!String(input).endsWith(path)) return Response.json({ error: "authorization_pending" })
        const code = Promise.withResolvers<string>()
        codes.push(code.resolve)
        return code.promise.then((name) =>
          Response.json({ device_code: name, user_code: name, verification_uri: "https://example.com/device" }),
        )
      },
      { preconnect: network.preconnect },
    )
    const left = auth.startDeviceLogin().catch((error: Error) => error.message)
    const shown = auth.startDeviceLogin()
    codes[1]!("SHOWN")
    expect((await shown).userCode).toBe("SHOWN")
    const waiting = auth.completeDeviceLogin()
    codes[0]!("LATE")
    expect(await left).toBe(`${host} sign-in was cancelled.`)
    // Leaving ends the wait for the code on screen, so nothing asks the host any more.
    auth.cancelDeviceLogin()
    expect(await waiting).toEqual({ ok: false, error: `${host} sign-in was cancelled.` })
  })
