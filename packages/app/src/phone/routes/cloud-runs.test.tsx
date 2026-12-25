import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import type { AddressInfo } from "node:net"
import type { CloudRunsRoute as Route } from "./cloud-runs"
import type { RouteProps } from "./parts"

// The phone's GitHub runs page on happy-dom: the real route and the real phoneApi, compiled with the installed Solid
// preset as the other page tests do. A loopback server stands in for Vector's API on the page's own origin, so each
// test reads what the page shows for one answer to GET /api/remote/cloud-runs.
const compiler = createRequire(createRequire(import.meta.url).resolve("vite-plugin-solid"))
const babel = compiler("@babel/core") as {
  transformSync(source: string, options: object): { code?: string | null } | null
}
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserWeb = "solid-js/web/dist/web.js"
const web: typeof import("solid-js/web") = await import(browserWeb)
mock.module("solid-js/web", () => web)

const run = {
  id: "run_1",
  repository: "acme/app",
  url: "https://github.com/acme/app/actions/runs/123456",
  event: "issue_comment",
  purpose: "review",
  startedAt: Date.now() - 5 * 60_000,
  endedAt: Date.now() - 60_000,
  outcome: "no-changes",
  verdict: "none",
}
const api = {
  answer: { status: 200, body: "{}" },
  reads: [] as { url: string | undefined; authorization: string | undefined }[],
}
const server = createServer((request, response) => {
  api.reads.push({ url: request.url, authorization: request.headers.authorization })
  if (!request.url?.startsWith("/api/remote/cloud-runs?")) return void response.writeHead(404).end()
  response.writeHead(api.answer.status, { "content-type": "application/json" }).end(api.answer.body)
})
const session = {
  accessToken: "phone-session-fixture",
  refreshToken: "refresh-fixture",
  expiresAt: Date.now() + 60_000,
}
const cleanups: (() => void)[] = []
let CloudRunsRoute: typeof Route

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "phone GitHub runs Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]phone[\\/]routes[\\/](cloud-runs|parts|remote-parts)\.tsx$/ }, async (args) => ({
        contents:
          babel.transformSync(await Bun.file(args.path).text(), {
            filename: args.path,
            babelrc: false,
            configFile: false,
            parserOpts: { plugins: ["typescript", "jsx"] },
            presets: [[compiler.resolve("babel-preset-solid"), { generate: "dom", hydratable: false }]],
          })?.code ?? "",
        loader: "ts",
      }))
    },
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  // The phone app calls its own origin (api.ts), so the page lives on the stand-in API's.
  ;(window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}/github`,
  )
  CloudRunsRoute = (await import("./cloud-runs")).CloudRunsRoute
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  api.reads = []
})
afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  Bun.plugin.clearAll()
  mock.restore()
})

function mount() {
  const host = document.createElement("div")
  document.body.append(host)
  cleanups.push(web.render(() => solid.createComponent(CloudRunsRoute, { session } as RouteProps), host))
  return host
}

async function until(host: HTMLElement, check: () => boolean) {
  const deadline = Date.now() + 5_000
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`The page did not change: ${host.textContent}`)
    await Bun.sleep(5)
  }
}

const refresh = (host: HTMLElement) =>
  [...host.querySelectorAll("button")].find((button) => button.textContent === "Refresh")

test("a refused read shows the API's message and Refresh, and Refresh then lists the runs", async () => {
  api.answer = {
    status: 503,
    body: JSON.stringify({
      error: { code: "REMOTE_RUNS_UNAVAILABLE", message: "Your GitHub runs could not be read." },
    }),
  }
  const host = mount()
  await until(host, () => Boolean(host.querySelector(".phone-notice")))
  expect(host.querySelector(".phone-notice")?.textContent).toBe("Your GitHub runs could not be read.")
  expect(host.textContent).not.toContain("Loading runs…")
  expect(host.querySelector('[aria-label="Your newest GitHub runs"]')).toBeNull()
  expect(api.reads).toEqual([
    { url: "/api/remote/cloud-runs?limit=20", authorization: `Bearer ${session.accessToken}` },
  ])
  await until(host, () => refresh(host)?.disabled === false)

  api.answer = { status: 200, body: JSON.stringify({ available: true, runs: [run] }) }
  refresh(host)!.click()
  await until(host, () => Boolean(host.querySelector('[aria-label="Your newest GitHub runs"]')))
  expect(host.querySelector(".phone-notice")).toBeNull()
  expect(host.textContent).toContain("acme/app")
  expect(host.querySelector<HTMLAnchorElement>("a.phone-button")?.href).toBe(run.url)
  expect(api.reads).toHaveLength(2)
})

test("a read that fails after a list shows the problem in its place, and the page keeps working", async () => {
  api.answer = { status: 200, body: JSON.stringify({ available: true, runs: [run] }) }
  const host = mount()
  await until(host, () => Boolean(host.querySelector('[aria-label="Your newest GitHub runs"]')))
  await until(host, () => refresh(host)?.disabled === false)

  api.answer = { status: 502, body: "Bad gateway" }
  refresh(host)!.click()
  await until(host, () => Boolean(host.querySelector(".phone-notice")))
  expect(host.querySelector(".phone-notice")?.textContent).toBe("Something went wrong.")
  expect(host.querySelector('[aria-label="Your newest GitHub runs"]')).toBeNull()
  expect(host.textContent).not.toContain("Loading runs…")
  await until(host, () => refresh(host)?.disabled === false)

  api.answer = { status: 200, body: JSON.stringify({ available: true, runs: [] }) }
  refresh(host)!.click()
  await until(host, () => !host.querySelector(".phone-notice"))
  expect(host.textContent).toContain("Runs of Vector's GitHub agent show here")
  expect(api.reads).toHaveLength(3)
})
