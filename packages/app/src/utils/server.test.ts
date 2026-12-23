import { describe, expect, test } from "bun:test"
import { basicAuthTokenFromCredentials, consumeInviteCredentials, createSdkForServer } from "./server"

describe("basicAuthTokenFromCredentials", () => {
  test("encodes credentials with the default username", () => {
    expect(basicAuthTokenFromCredentials({ password: "secret" })).toBe(btoa("vector:secret"))
  })
})

describe("consumeInviteCredentials", () => {
  test("decodes and clears fragment credentials while preserving the route", () => {
    let replaced: string | undefined
    const credentials = consumeInviteCredentials(
      {
        pathname: "/workspace",
        search: "?mode=review",
        hash: `#view=timeline&auth_token=${encodeURIComponent(btoa("kit:sec:ret"))}`,
      },
      (url) => {
        replaced = url
      },
    )

    expect(credentials).toEqual({ username: "kit", password: "sec:ret" })
    expect(replaced).toBe("/workspace?mode=review#view=timeline")
  })

  test("clears malformed credential fragments without returning credentials", () => {
    let replaced: string | undefined
    const credentials = consumeInviteCredentials(
      { pathname: "/", search: "", hash: "#auth_token=not-base64" },
      (url) => {
        replaced = url
      },
    )

    expect(credentials).toBeUndefined()
    expect(replaced).toBe("/")
  })

  test("leaves unrelated fragments unchanged", () => {
    let replaced = false
    expect(
      consumeInviteCredentials({ pathname: "/", search: "", hash: "#message-1" }, () => {
        replaced = true
      }),
    ).toBeUndefined()
    expect(replaced).toBe(false)
  })
})

test("createSdkForServer sends in-memory credentials in the Authorization header", async () => {
  const requests: Request[] = []
  const sdk = createSdkForServer({
    server: { url: "https://invite.example", username: "guest", password: "secret" },
    fetch: async (request) => {
      requests.push(request)
      return Response.json([])
    },
  })

  await sdk.session.list()
  expect(requests[0].headers.get("authorization")).toBe(`Basic ${btoa("guest:secret")}`)
  expect(new URL(requests[0].url).searchParams.has("auth_token")).toBe(false)
})

describe("createSdkForServer with a login that can change", () => {
  const setup = (server = { url: "https://box.example" }) => {
    const headers: (string | null)[] = []
    const login: { username?: string; password?: string } = {}
    const sdk = createSdkForServer({
      server,
      login: () => login,
      throwOnError: true,
      fetch: async (request) => {
        headers.push(request.headers.get("authorization"))
        return Response.json([])
      },
    })
    return { headers, login, sdk }
  }

  test("each request carries the user name and password of that moment", async () => {
    const { headers, login, sdk } = setup()
    await sdk.session.list()
    Object.assign(login, { password: "first" })
    await sdk.session.list()
    Object.assign(login, { username: "kit", password: "second" })
    await sdk.session.list()
    Object.assign(login, { username: undefined, password: undefined })
    await sdk.session.list()
    expect(headers).toEqual([null, `Basic ${btoa("vector:first")}`, `Basic ${btoa("kit:second")}`, null])
  })

  test("the event stream does too", async () => {
    const { headers, login, sdk } = setup()
    login.password = "later"
    const events = await sdk.global.event({ sseMaxRetryAttempts: 1 })
    await events.stream.next()
    expect(headers).toEqual([`Basic ${btoa("vector:later")}`])
  })

  test("a password never goes over plain http to a far address, and the error does not show it", async () => {
    const { headers, login, sdk } = setup({ url: "http://far.example" })
    login.password = "hunter2"
    const error = await sdk.session.list().catch((reason: unknown) => reason)
    expect(headers).toEqual([])
    expect(error).toBeInstanceOf(Error)
    expect(Bun.inspect(error)).not.toContain("hunter2")
    expect(Bun.inspect(error)).not.toContain(btoa("vector:hunter2"))
  })
})
