import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { Agent, PermissionRule } from "@vectordevai/sdk/v2/client"
import type { SettingsPermissionsV2 } from "./permissions"

// Settings > Permissions on happy-dom: the real page, compiled with the installed Solid preset as the usage page's test
// does, inside an error boundary like the app's. Only the global, server and language contexts are replaced. A read the
// engine refuses must leave the page's own line on screen rather than reach the boundary, which would replace the whole
// window.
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

const FAILED = "settings.permissions.loadFailed"
const engine = {
  agents: undefined as readonly Partial<Agent>[] | undefined,
  approved: undefined as readonly PermissionRule[] | undefined,
}
let Permissions: typeof SettingsPermissionsV2
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "permissions page Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]settings-v2[\\/]permissions\.tsx$/ }, async (args) => ({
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
  const answer = async <T,>(value: T | undefined) => {
    if (value === undefined) throw new Error("The engine refused the read")
    return { data: value }
  }
  const client = {
    app: { agents: () => answer(engine.agents) },
    permission: { approved: { list: () => answer(engine.approved) } },
  }
  mock.module("@/context/global", () => ({
    useGlobal: () => ({ ensureServerCtx: () => ({ sdk: { createClient: () => client } }) }),
  }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/context/server", () => ({ useServer: () => ({ current: { type: "sidecar" } }) }))
  Permissions = (await import("./permissions")).SettingsPermissionsV2
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

function mount() {
  const caught: unknown[] = []
  const host = document.createElement("div")
  document.body.append(host)
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(solid.ErrorBoundary, {
          fallback: (error: unknown) => {
            caught.push(error)
            return "The app error page"
          },
          get children() {
            return solid.createComponent(Permissions, { repositoryPath: "/repo" })
          },
        }),
      host,
    ),
  )
  const section = (name: string) => host.querySelector(`[data-section="${name}"]`)?.textContent ?? ""
  return { host, caught, section }
}

async function until(done: () => boolean) {
  for (let attempt = 0; attempt < 200 && !done(); attempt++) await new Promise((resolve) => setTimeout(resolve, 1))
  expect(done()).toBe(true)
}

const build: Partial<Agent> = { name: "build", mode: "primary", permission: [{ permission: "*", pattern: "*", action: "allow" }] }
const allowed: PermissionRule = { permission: "bash", pattern: "npm test", action: "allow" }

describe("Settings > Permissions", () => {
  test("a failed read of the agents shows the page's own line under Tools, and the allowed answers stay", async () => {
    engine.agents = undefined
    engine.approved = [allowed]
    const page = mount()
    await until(() => page.section("defaults").includes(FAILED) || page.caught.length > 0)
    expect(page.caught).toEqual([])
    await until(() => page.section("approved").includes("npm test"))
    expect(page.section("approved")).not.toContain(FAILED)
    expect(page.host.textContent).not.toContain("The app error page")
  })

  test("a failed read of the allowed answers shows the line there, and the tools stay", async () => {
    engine.agents = [build]
    engine.approved = undefined
    const page = mount()
    await until(() => page.section("approved").includes(FAILED) || page.caught.length > 0)
    expect(page.caught).toEqual([])
    await until(() => page.host.querySelectorAll('[data-slot="permission-action"]').length > 0)
    expect(page.section("defaults")).not.toContain(FAILED)
  })
})
