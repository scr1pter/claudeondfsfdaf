import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"

// The accounts an earlier version saved, in the real store file. Only the network is a stand-in.
let userData = ""
const electronMock = { app: { getPath: () => userData } }
mock.module("electron", () => ({ default: electronMock, ...electronMock }))

const { disconnectCloudProvider, savedCloudConnections } = await import("./cloud-connections")
const { getStore, removeStoreFile } = await import("./store")

const STORE = "cloud-provider-connections"
// "fixture-access-token" and "fixture-refresh-token" as an earlier version saved them, under the key below.
const ACCESS = "v1.zTrWk5stAwxmq9uW.OOflkAsBhJlJ3vqtFwgBMg.9iDWuSbFEhzfS3J_jqluuFxTYXU"
const REFRESH = "v1.rlbVPneIXRBpj8wl.FTNgwrSSdUhd0Q0cTx9FiQ.T6hZhNKvQ7oU3aMFeLmGfSi1L2GK"
const connectedAt = "2026-10-01T00:00:00.000Z"
const VERCEL = {
  provider: "vercel",
  accessToken: ACCESS,
  account: "acme",
  teamId: "team_1",
  configurationId: "icfg_1",
  connectedAt,
}
const SUPABASE = { provider: "supabase", accessToken: ACCESS, refreshToken: REFRESH, account: "Acme data", connectedAt }

const key = process.env.VECTOR_CREDENTIAL_KEY
const policy = Egress.policy()
const save = (...records: object[]) => getStore(STORE).set("records", records)
const saved = async () => JSON.parse(await readFile(join(userData, STORE), "utf8")).records

/** The providers and Vector's connection service, which answer every request the same. */
function provider(answer: () => Response) {
  const requests: Request[] = []
  return {
    requests,
    send: async (input: string | URL, init: RequestInit) => {
      requests.push(new Request(input, init))
      return answer()
    },
  }
}

beforeAll(async () => {
  userData = await mkdtemp(join(tmpdir(), "vector-cloud-connections-"))
  process.env.VECTOR_CREDENTIAL_KEY = Buffer.alloc(32, 7).toString("base64")
})
beforeEach(() => removeStoreFile(STORE))
afterEach(() => Egress.configure(policy))
afterAll(async () => {
  if (key === undefined) delete process.env.VECTOR_CREDENTIAL_KEY
  if (key !== undefined) process.env.VECTOR_CREDENTIAL_KEY = key
  await rm(userData, { recursive: true, force: true })
})

test("lists only the accounts that are saved, by provider and name", () => {
  expect(savedCloudConnections()).toEqual([])
  save(VERCEL, SUPABASE, { provider: "netlify", accessToken: ACCESS, connectedAt }, "not an account")
  expect(savedCloudConnections()).toEqual([
    { provider: "vercel", account: "acme" },
    { provider: "supabase", account: "Acme data" },
  ])
})

test("disconnecting Vercel uninstalls Vector's integration and leaves the other account", async () => {
  save(VERCEL, SUPABASE)
  const vercel = provider(() => new Response(null, { status: 204 }))
  expect(await disconnectCloudProvider("vercel", vercel.send)).toEqual({ revoked: true })
  expect(vercel.requests.map((request) => [request.method, request.url])).toEqual([
    ["DELETE", "https://api.vercel.com/v1/integrations/configuration/icfg_1?teamId=team_1"],
  ])
  expect(vercel.requests[0]?.headers.get("authorization")).toBe("Bearer fixture-access-token")
  expect(await saved()).toEqual([SUPABASE])
})

test("an integration that is already gone counts as removed, and a refusal does not", async () => {
  const answers: [Response, boolean][] = [
    [new Response(null, { status: 404 }), true],
    [Response.json({ error: { invalidToken: true } }, { status: 403 }), true],
    [Response.json({ error: { code: "forbidden" } }, { status: 403 }), false],
    [new Response("no", { status: 401 }), false],
    [new Response(null, { status: 500 }), false],
  ]
  for (const [answer, revoked] of answers) {
    save(VERCEL)
    expect(await disconnectCloudProvider("vercel", provider(() => answer).send)).toEqual({ revoked })
    expect(await saved()).toEqual([])
  }
})

test("disconnecting Supabase ends the grant through Vector's connection service, and says when that failed", async () => {
  save(SUPABASE)
  const service = provider(() => Response.json({ ok: true }))
  expect(await disconnectCloudProvider("supabase", service.send)).toEqual({ revoked: true })
  expect(service.requests.map((request) => [request.method, request.url])).toEqual([
    ["POST", "https://vectordev.ai/api/cloud/oauth/revoke"],
  ])
  expect(await service.requests[0]?.json()).toEqual({ provider: "supabase", refreshToken: "fixture-refresh-token" })
  expect(await saved()).toEqual([])

  for (const answer of [Response.json({ ok: false }), Response.json({ ok: false }, { status: 502 })]) {
    save(SUPABASE)
    expect(await disconnectCloudProvider("supabase", provider(() => answer).send)).toEqual({ revoked: false })
    expect(await saved()).toEqual([])
  }
})

test("a pasted token, and one saved under another key, are only forgotten", async () => {
  const none = provider(() => Response.json({ ok: true }))
  save({ provider: "vercel", accessToken: ACCESS, connectedAt })
  expect(await disconnectCloudProvider("vercel", none.send)).toEqual({ revoked: false })
  save({ provider: "supabase", accessToken: ACCESS, connectedAt })
  expect(await disconnectCloudProvider("supabase", none.send)).toEqual({ revoked: false })
  // The first character of what is sealed is another one.
  save({ ...SUPABASE, refreshToken: REFRESH.replace(".T6h", ".U6h") })
  expect(await disconnectCloudProvider("supabase", none.send)).toEqual({ revoked: false })
  expect(none.requests).toEqual([])
  expect(await saved()).toEqual([])
})

test("accounts that cannot be read are deleted by disconnecting one, and one that is not there is said to be so", async () => {
  await writeFile(join(userData, STORE), '{"records":[{"provider":"verc')
  expect(() => savedCloudConnections()).toThrow()
  const none = provider(() => Response.json({ ok: true }))
  expect(await disconnectCloudProvider("vercel", none.send)).toEqual({ revoked: false })
  expect(existsSync(join(userData, STORE))).toBe(false)
  expect(savedCloudConnections()).toEqual([])
  expect(await disconnectCloudProvider("vercel", none.send)).toEqual({ revoked: false, missing: true })
  expect(none.requests).toEqual([])
})

test("Vector Local decides the requests by their source, and the account is forgotten either way", async () => {
  const requests: string[] = []
  const fetch = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push(new Request(input, init).url)
        return Response.json({ ok: true })
      },
      { preconnect: () => undefined },
    ),
  )
  try {
    save(SUPABASE)
    Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
    expect(await disconnectCloudProvider("supabase")).toEqual({ revoked: false })
    expect(requests).toEqual([])
    expect(Egress.events().at(-1)).toMatchObject({ source: "vector-cloud", decision: "block" })
    expect(await saved()).toEqual([])

    save(SUPABASE)
    Egress.configure(
      LocalPolicy.resolve({ global: { enabled: true, allow: [{ source: "vector-cloud", reason: "a test" }] } }),
    )
    expect(await disconnectCloudProvider("supabase")).toEqual({ revoked: true })
    expect(requests).toEqual(["https://vectordev.ai/api/cloud/oauth/revoke"])
  } finally {
    fetch.mockRestore()
  }
})
