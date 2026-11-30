import { afterEach, describe, expect, spyOn, test } from "bun:test"
import { readdir } from "node:fs/promises"
import path from "node:path"
import ts from "typescript"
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
    // The plain fetch, called or passed on, would leave a request unlabelled, which Vector Local blocks whatever is
    // allowed.
    const files = (await readdir(import.meta.dir)).filter(
      (file) => /^cloud-.*\.ts$/.test(file) && !file.includes(".test."),
    )
    const plain = (
      await Promise.all(
        files.map(async (file) =>
          plainFetches(file, await Bun.file(path.join(import.meta.dir, file)).text()).map((line) => `${file}:${line}`),
        ),
      )
    ).flat()
    expect(files.length).toBeGreaterThan(10)
    expect(plain).toEqual([])
  })

  test("the scan finds the plain fetch however it is written", () => {
    const source = [
      "const a = await fetch(url)", // 1
      "return fetch(url, init)", // 2
      "fetch(url).then(read)", // 3
      "const b = (request = fetch) => request", // 4
      "const c = options.request ?? fetch", // 5
      "send({ request: fetch })", // 6
      "send({ fetch })", // 7
      "globalThis.fetch(url)", // 8
      "// a plain fetch in a comment, and 'fetch' in a string", // 9
      "Egress.fetch('vector-cloud', url)", // 10
      "const d = { fetch: cloudFetch }", // 11
      "cloudFetch(url)", // 12
    ].join("\n")
    expect(plainFetches("sample.ts", source)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })
})

// The lines where a file names the global fetch: a call, a default, a value passed on, or globalThis.fetch. Another
// object's fetch, such as Egress.fetch, and a property merely named fetch are not it; comments and strings never are.
function plainFetches(file: string, text: string) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const names = (node: ts.Node): ts.Identifier[] => [
    ...(ts.isIdentifier(node) && node.text === "fetch" && !otherFetch(node) ? [node] : []),
    ...node.getChildren(source).flatMap(names),
  ]
  return names(source).map((node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1)
}

function otherFetch(node: ts.Identifier) {
  const parent = node.parent
  if (ts.isPropertyAccessExpression(parent) && parent.name === node)
    return !["globalThis", "window", "self"].includes(parent.expression.getText())
  return (
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isMethodSignature(parent)) &&
    parent.name === node
  )
}
