import { afterEach, describe, expect, spyOn, test } from "bun:test"
import { readdir } from "node:fs/promises"
import path from "node:path"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { supabaseSqlRunner } from "./cloud-migrations"
import { validateCloudProviderToken } from "./cloud-provider-token"
import { vercelRequest } from "./cloud-vercel-api"
import { probeVercelUrl } from "./cloud-vercel-checks"

// Vector Cloud under Vector Local: its requests are labelled "vector-cloud", so they stay off until the user allows
// Vector Cloud in Settings → Vector Local, and go once they do. As in github-api.test.ts, only the network below Vector
// Local is a stand-in.

const TOKEN = "fixture-token"
const on = LocalPolicy.resolve({ global: { enabled: true } })
const allowed = LocalPolicy.resolve({
  global: {
    enabled: true,
    allow: [{ source: "vector-cloud", reason: "Deploys", added_at: 1, added_by: "app" }],
  },
})

function network() {
  const requests: Request[] = []
  const fetch = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init)
        requests.push(request)
        const url = new URL(request.url)
        if (url.pathname === "/v2/user") return Response.json({ user: { username: "fixture", id: "user_1" } })
        if (url.pathname === "/v1/organizations") return Response.json([{ name: "Fixture org", id: "org_1" }])
        return Response.json({ ok: true })
      },
      { preconnect: () => undefined },
    ),
  )
  return { requests, restore: () => fetch.mockRestore() }
}

// One of each kind of request Vector Cloud makes from this computer: a pasted token's check with Vercel and with
// Supabase, a Vercel API call, a Supabase query and a check of a release's own address.
const calls = [
  { host: "api.vercel.com", run: () => validateCloudProviderToken("vercel", TOKEN) },
  { host: "api.supabase.com", run: () => validateCloudProviderToken("supabase", TOKEN) },
  { host: "api.vercel.com", run: () => vercelRequest({ token: TOKEN }, "/v9/projects") },
  { host: "api.supabase.com", run: () => supabaseSqlRunner("ref_1", TOKEN)("select 1") },
  {
    host: "fixture.vercel.app",
    // A release check answers a failed probe rather than throwing.
    run: async () => {
      const probe = await probeVercelUrl("https://fixture.vercel.app/")
      if (probe.kind !== "ok") throw new Error(probe.error)
    },
  },
]

const previous = Egress.policy()
afterEach(() => Egress.configure(previous))

describe("Vector Cloud under Vector Local", () => {
  test("goes once the user allows Vector Cloud, and is logged as Vector Cloud", async () => {
    const net = network()
    try {
      Egress.configure(allowed)
      for (const call of calls) {
        await call.run()
        expect(Egress.events().at(-1)).toMatchObject({
          source: "vector-cloud",
          purpose: "integration",
          decision: "allow",
          origin: `https://${call.host}`,
        })
      }
      expect(net.requests.map((request) => new URL(request.url).hostname)).toEqual(calls.map((call) => call.host))
      expect(net.requests[0]?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`)
    } finally {
      net.restore()
    }
  })

  test("stays off until the user allows it, and says so", async () => {
    const net = network()
    try {
      Egress.configure(on)
      for (const call of calls) {
        const said = await call.run().then(
          () => "went",
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        )
        expect({ host: call.host, said }).toEqual({
          host: call.host,
          said: expect.stringContaining(`Vector Local blocked a connection to ${call.host}.`),
        })
      }
      expect(net.requests).toEqual([])
    } finally {
      net.restore()
    }
  })

  test("every Vector Cloud request sends through the labelled fetch", async () => {
    // A default of the plain fetch would leave a request unlabelled, which Vector Local blocks whatever is allowed.
    const files = (await readdir(import.meta.dir)).filter(
      (file) => /^cloud-.*\.ts$/.test(file) && !file.includes(".test."),
    )
    const plain = (
      await Promise.all(
        files.map(async (file) => {
          const text = await Bun.file(path.join(import.meta.dir, file)).text()
          return [...text.matchAll(/(?:=|\?\?|\()\s*fetch\b(?!\w)/g)].map(() => file)
        }),
      )
    ).flat()
    expect(files.length).toBeGreaterThan(10)
    expect(plain).toEqual([])
  })
})
