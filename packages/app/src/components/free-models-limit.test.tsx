import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"

// The card a free-model limit leaves, on happy-dom, compiled with the installed Solid preset as the research plan's
// test does. Only the contexts are replaced, with an engine that records what reached it.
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
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)

const seen: string[] = []
const engine = { takes: false }

beforeAll(() => {
  Bun.plugin({
    name: "free models limit Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /(?:app|ui)[\\/]src[\\/].*(?<!\.test)\.tsx$/ }, async (args) => ({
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
  const client = {
    session: {
      resumeFreeModels: async (input: { sessionID: string }) => {
        seen.push(`resume ${input.sessionID}`)
        return { data: true }
      },
    },
  }
  mock.module("@solidjs/router", () => ({ useParams: () => ({}) }))
  mock.module("@/context/sdk", () => ({ useSDK: () => () => ({ client, directory: "/repo" }) }))
  mock.module("@/context/sync", () => ({
    useSync: () => () => ({ session: { get: (id: string) => ({ id, directory: "/repo" }) } }),
  }))
  mock.module("@/context/permission", () => ({
    usePermission: () => ({
      settle: async (sessionID: string) => {
        seen.push(`mode ${sessionID}`)
        return engine.takes
      },
    }),
  }))
  mock.module("@/context/local", () => ({
    useLocal: () => ({
      model: { set() {} },
      zdr: {
        confirm: async () => {
          seen.push("zero data retention")
          return true
        },
      },
    }),
  }))
  mock.module("@/context/language", () => ({
    useLanguage: () => ({ t: (key: string) => key, intl: () => "en" }),
  }))
  mock.module("@/hooks/use-providers", () => ({ useProviders: () => ({ connected: () => [{ id: "openrouter" }] }) }))
  mock.module("@vectordevai/ui/context/dialog", () => ({ useDialog: () => ({ show() {} }) }))
})
afterAll(() => {
  document.body.replaceChildren()
  Bun.plugin.clearAll()
  mock.restore()
})

test("the turn goes on only once the engine has the mode the message box shows", async () => {
  const { FreeModelsLimit } = await import("./free-models-limit")
  const host = document.createElement("div")
  document.body.append(host)
  const dispose = web.render(
    () =>
      solid.createComponent(FreeModelsLimit, {
        sessionID: "ses_chat",
        limit: { reason: "daily", messageID: "msg_1", modelID: "maker/coder:free" } as unknown as Parameters<
          typeof FreeModelsLimit
        >[0]["limit"],
      }),
    host,
  )
  const resume = () =>
    [...host.querySelectorAll("button")].find((item) => item.textContent === "freeModels.limit.resume")
  const until = async (done: () => boolean | undefined) => {
    for (let turn = 0; turn < 200 && !done(); turn++) await new Promise((resolve) => setTimeout(resolve, 5))
    expect(done()).toBe(true)
  }
  resume()!.click()
  await until(() => seen.length > 0 && !resume()!.disabled)
  expect(seen).toEqual(["mode ses_chat"])

  engine.takes = true
  resume()!.click()
  await until(() => host.textContent?.includes("freeModels.limit.resumed"))
  expect(seen).toEqual(["mode ses_chat", "mode ses_chat", "zero data retention", "resume ses_chat"])
  dispose()
})
