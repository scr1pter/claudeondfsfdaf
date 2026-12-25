import { describe, expect, test } from "bun:test"
import { basicAuthTokenFromCredentials, clearAuthToken, createSdkForServer } from "./server"

describe("basicAuthTokenFromCredentials", () => {
  test("encodes credentials with the default username", () => {
    expect(basicAuthTokenFromCredentials({ password: "secret" })).toBe(btoa("vector:secret"))
  })
})

describe("clearAuthToken", () => {
  const cleared = (input: { pathname: string; search: string; hash: string }) => {
    const urls: string[] = []
    clearAuthToken(input, (url) => urls.push(url))
    return urls
  }

  test("clears credentials from the query and the fragment while preserving the route", () => {
    const token = encodeURIComponent(btoa("kit:sec:ret"))
    expect(
      cleared({
        pathname: "/workspace",
        search: `?mode=review&auth_token=${token}`,
        hash: `#view=timeline&auth_token=${token}`,
      }),
    ).toEqual(["/workspace?mode=review#view=timeline"])
    expect(cleared({ pathname: "/", search: "", hash: "#auth_token=not-base64" })).toEqual(["/"])
    expect(cleared({ pathname: "/", search: "?auth_token=", hash: "#message-1" })).toEqual(["/#message-1"])
  })

  test("leaves other addresses unchanged", () => {
    expect(cleared({ pathname: "/", search: "?mode=review", hash: "#message-1" })).toEqual([])
  })
})

test("createSdkForServer sends in-memory credentials in the Authorization header", async () => {
  const requests: Request[] = []
  const sdk = createSdkForServer({
    server: { url: "https://server.example", username: "vector", password: "secret" },
    fetch: async (request) => {
      requests.push(request)
      return Response.json([])
    },
  })

  await sdk.session.list()
  expect(requests[0].headers.get("authorization")).toBe(`Basic ${btoa("vector:secret")}`)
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
