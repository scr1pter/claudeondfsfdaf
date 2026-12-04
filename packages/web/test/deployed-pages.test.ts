import path from "node:path"
import { expect, test } from "bun:test"
import { PAGE_PATHS, verifyDeployedPages } from "../../../script/verify-deployed-pages"

const repo = path.join(import.meta.dir, "../../..")
const page = (title: string) =>
  new Response(`<!doctype html><html><head><title>${title}</title></head><body></body></html>`, {
    headers: { "content-type": "text/html; charset=utf-8" },
  })
const healthy: Record<string, () => Response> = {
  "/": () => page("Vector — the self-evolving, low-cost AI agentic harness"),
  "/docs": () => page("Vector documentation — Vector docs"),
  "/login": () => page("Sign in to Vector"),
  "/download": () => page("Download Vector"),
  "/account": () => page("Your Vector account"),
  "/install": () => new Response("#!/bin/sh\nset -eu\n", { headers: { "content-type": "text/plain; charset=utf-8" } }),
  "/api/auth/config": () =>
    Response.json({ url: "https://example.supabase.co", publishableKey: "key", available: true }),
  "/changelog.json": () => Response.json({ releases: [{ version: "1.99.112" }] }),
  "/models/api.json": () => Response.json({ openrouter: { models: {} } }),
  "/policy/providers.json": () => Response.json({ chatgptSignIn: false }),
}

// A loopback site that answers each path from `routes`, falling back to the healthy answer.
async function site(routes: Record<string, () => Response>, check: (origin: string) => Promise<void>) {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const pathname = new URL(request.url).pathname
      const answer = routes[pathname] ?? healthy[pathname]
      return answer ? answer() : new Response("missing", { status: 404 })
    },
  })
  try {
    await check(server.url.toString())
  } finally {
    server.stop(true)
  }
}

test("a healthy deploy passes every page and file check", async () => {
  expect(Object.keys(healthy)).toEqual([...PAGE_PATHS])
  await site({}, async (origin) => {
    expect((await verifyDeployedPages(origin)).map((item) => item.path)).toEqual([...PAGE_PATHS])
  })
})

test("a missing page, an HTML fallback, an empty changelog or unavailable accounts fail the check", async () => {
  for (const [routes, message] of [
    [{ "/login": () => new Response("missing", { status: 404 }) }, "/login: expected HTTP 200, received 404"],
    [{ "/download": () => page("Vector") }, "/download: expected <title>Download Vector</title>"],
    [{ "/changelog.json": () => page("Vector") }, "/changelog.json: expected application/json, received text/html"],
    [
      { "/changelog.json": () => Response.json({ releases: [] }) },
      "/changelog.json: expected a non-empty releases list",
    ],
    [{ "/api/auth/config": () => Response.json({ available: false }) }, "/api/auth/config: expected available: true"],
    [{ "/models/api.json": () => Response.json([]) }, "/models/api.json: expected a JSON object"],
    [{ "/policy/providers.json": () => Response.json({}) }, "/policy/providers.json: expected chatgptSignIn"],
    [
      { "/install": () => new Response("<html>", { headers: { "content-type": "text/plain" } }) },
      "/install: expected a shell script",
    ],
    [{ "/account": () => Response.redirect("/login", 302) }, "/account"],
  ] as const)
    await site(routes, async (origin) => {
      await expect(verifyDeployedPages(origin)).rejects.toThrow(message)
    })
})

test("the checked titles are the pages' own", async () => {
  const source = (file: string) => Bun.file(path.join(repo, "packages/web/src/pages", file)).text()
  expect(await source("index.astro")).toContain('title="Vector — ')
  expect(await source("docs/index.astro")).toContain('title="Vector documentation"')
  expect(await source("login.astro")).toContain('title="Sign in to Vector"')
  expect(await source("download.astro")).toContain('title="Download Vector"')
  expect(await source("account.astro")).toContain('title="Your Vector account"')
  expect(await Bun.file(path.join(repo, "packages/web/public/install")).text()).toStartWith("#!")
  expect(await Bun.file(path.join(repo, "packages/web/public/policy/providers.json")).json()).toHaveProperty(
    "chatgptSignIn",
  )
})

test("the production checks run the page checks after every production deploy", async () => {
  const workflow = Bun.YAML.parse(
    await Bun.file(path.join(repo, ".github/workflows/vector-site-smoke.yml")).text(),
  ) as {
    jobs: Record<string, { if?: string; steps: Array<{ uses?: string; run?: string }> }>
  }
  expect(workflow.jobs.pages?.if).toBe(workflow.jobs.schemas?.if)
  expect(workflow.jobs.pages?.steps.map((step) => step.uses ?? step.run)).toEqual([
    ...workflow.jobs.schemas!.steps.slice(0, 2).map((step) => step.uses),
    "bun script/verify-deployed-pages.ts https://vectordev.ai",
  ])
})
