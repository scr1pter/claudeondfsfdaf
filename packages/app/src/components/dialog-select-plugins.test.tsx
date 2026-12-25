import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import { resolveTemplate } from "@solid-primitives/i18n"
import { Hands } from "@vectordevai/schema/hands"
import type { McpStatus } from "@vectordevai/sdk/v2/client"
import type { JSX } from "solid-js"
import { dict } from "../i18n/en"
import type { ServerConnection } from "@/context/server"
import { ServerScope } from "../utils/server-scope"
import type { DialogSelectPlugins } from "./dialog-select-plugins"

// Bun does not run Vite's Solid JSX transform. Compile the real dialog and catalog with the installed preset, as the
// share dialog's test does. Only app contexts, the dialog frame and the switch are replaced; the dismissal is stored
// through the real `persisted`, on a desktop-shaped storage whose reads answer only when the test releases them, as
// the desktop's IPC store does.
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
const ui = await import("@vectordevai/ui/i18n/en")
const translations: Record<string, string> = { ...dict, ...ui.dict }
const t = (key: string, params?: Record<string, string | number | boolean>) =>
  resolveTemplate(translations[key] ?? key, params)
mock.module("@/context/language", () => ({ useLanguage: () => ({ t }) }))

const noticeKey = "vector.global.dat:plugins.computer-use-notice"
const notice = t("computer.community.installed", { name: Hands.NAME })

let Plugins: typeof DialogSelectPlugins
let desktop: ReturnType<typeof desktopStorage>
const cleanups: (() => void)[] = []
// What useMcpAdd resolves with: the status the engine reported for the server once it tried to start it.
const installs: unknown[] = []
const installed: { status: McpStatus | undefined } = { status: undefined }
// The engine the app is connected to. Its first tests run on the one the desktop starts itself.
const engine = { scope: ServerScope.local }
const toasts: { title?: string; description?: string }[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "plugins dialog Solid DOM fixture",
    setup(build) {
      // Windows paths use backslashes, so the catalog's directory separator matches either one.
      build.onLoad({ filter: /(?:dialog-select-plugins|plugins[\\/]catalog)\.tsx$/ }, async (args) => ({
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
  // A supported desktop on its built-in engine, so the row reads as Hands' and an installed copy has a notice.
  mock.module("@/context/platform", () => ({
    usePlatform: () => ({ platform: "desktop", storage: desktop.storage, computer: { supported: true } }),
  }))
  mock.module("@/context/server-sdk", () => ({
    useServerSDK: () => () => ({ scope: engine.scope }),
  }))
  mock.module("@/utils/toast", () => ({ showToast: (options: (typeof toasts)[number]) => toasts.push(options) }))
  mock.module("@/context/sync", () => ({
    useSync: () => () => ({
      data: { config: {}, mcp: { "computer-use": { status: "connected" } } },
      mcp: { refresh: async () => undefined },
    }),
  }))
  mock.module("@/context/mcp", () => ({
    useMcpAdd: () => ({
      isPending: false,
      mutateAsync: async (input: unknown) => {
        installs.push(input)
        return installed.status
      },
    }),
    useMcpToggle: () => ({ isPending: false, mutate: () => undefined }),
    useMcpRemove: () => ({ isPending: false, mutate: () => undefined }),
  }))
  // Kobalte's modal Dialog root and switch are not part of the notice under test.
  mock.module("@vectordevai/ui/dialog", () => ({
    Dialog: (props: { children?: JSX.Element }) => {
      const frame = document.createElement("div")
      frame.setAttribute("role", "dialog")
      web.insert(frame, () => props.children)
      return frame
    },
  }))
  mock.module("@vectordevai/ui/switch", () => ({ Switch: () => null }))
  Plugins = (await import("./dialog-select-plugins")).DialogSelectPlugins
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

// Values are kept by storage name and key, as the desktop keeps one store per name.
function desktopStorage(saved: Record<string, string>) {
  const values = new Map(Object.entries(saved))
  const loaded = Promise.withResolvers<void>()
  return {
    values,
    release: () => loaded.resolve(),
    storage: (name = "default") => ({
      getItem: async (key: string) => {
        await loaded.promise
        return values.get(`${name}:${key}`) ?? null
      },
      setItem: async (key: string, value: string) => {
        values.set(`${name}:${key}`, value)
      },
      removeItem: async (key: string) => {
        values.delete(`${name}:${key}`)
      },
    }),
  }
}

function mount(saved: Record<string, string>) {
  desktop = desktopStorage(saved)
  const host = document.createElement("div")
  document.body.append(host)
  cleanups.push(web.render(() => solid.createComponent(Plugins, {}), host))
  const row = () => host.querySelector('[data-plugin="computer-use"]')
  return { row, notice: () => row()?.querySelector("[data-computer-notice]") ?? null }
}

async function settle() {
  for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setTimeout(resolve, 1))
}

async function until(done: () => boolean) {
  for (let attempt = 0; attempt < 200 && !done(); attempt++) await new Promise((resolve) => setTimeout(resolve, 1))
  expect(done()).toBe(true)
}

describe("plugins dialog community notice on the desktop's asynchronous storage", () => {
  test("a dismissed notice stays hidden while the stored dismissal loads, and after", async () => {
    const view = mount({ [noticeKey]: JSON.stringify({ dismissed: true }) })
    // Until the read answers, the store holds its default `dismissed: false`.
    await settle()
    expect(view.row()?.textContent).toContain(
      t("computer.community.description", { name: Hands.NAME, mention: Hands.MENTION }),
    )
    expect(view.notice()).toBeNull()
    desktop.release()
    await settle()
    expect(view.row()).not.toBeNull()
    expect(view.notice()).toBeNull()
  })

  test("with no stored dismissal the notice waits for the read, then shows until Dismiss, which is stored", async () => {
    const view = mount({})
    await settle()
    expect(view.row()).not.toBeNull()
    expect(view.notice()).toBeNull()
    desktop.release()
    await until(() => view.notice()?.textContent?.includes(notice) === true)
    const dismiss = [...view.notice()!.querySelectorAll("button")].find((button) => button.textContent === "Dismiss")
    dismiss!.click()
    expect(view.notice()).toBeNull()
    await until(() => desktop.values.get(noticeKey) === JSON.stringify({ dismissed: true }))
  })
})

describe("plugins dialog token form", () => {
  // GitHub asks for a token, and no server by its name is stored, as the engine stores nothing for a refused add.
  async function submitToken(token: string) {
    installs.length = 0
    mount({})
    desktop.release()
    const row = () => document.querySelector('[data-plugin="github"]')
    const form = () => row()?.querySelector<HTMLFormElement>("#plugin-token-form-github") ?? null
    ;[...row()!.querySelectorAll("button")].find((button) => button.textContent === "Connect…")!.click()
    const input = form()!.querySelector("input")!
    input.value = token
    input.dispatchEvent(new Event("input", { bubbles: true }))
    form()!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    await until(() => installs.length === 1)
    await settle()
    return { form, token: () => form()?.querySelector("input")?.value }
  }

  test("an install the engine refuses keeps the form open with the token typed, so it can be corrected", async () => {
    installed.status = { status: "failed", error: "GitHub refused this token." }
    const view = await submitToken("ghp_mistyped")
    expect(installs).toMatchObject([{ name: "github", secrets: { token: "ghp_mistyped" } }])
    expect(view.form()).not.toBeNull()
    expect(view.token()).toBe("ghp_mistyped")
  })

  test("an install that connects closes the form", async () => {
    installed.status = { status: "connected" }
    const view = await submitToken("ghp_example")
    expect(installs).toMatchObject([{ name: "github", secrets: { token: "ghp_example" } }])
    expect(view.form()).toBeNull()
  })
})

describe("a plugin that runs through npx", () => {
  const PATH = "/opt/node/bin/npx"
  const connect = async (scope: ServerScope, available = true) => {
    installs.length = 0
    toasts.length = 0
    installed.status = { status: "connected" }
    engine.scope = scope
    const window = globalThis.window as unknown as { api?: object }
    // The desktop resolves the runner on this computer.
    window.api = {
      runtime: {
        preparePluginCommand: async (command: string[]) => ({
          command: available ? [PATH, ...command.slice(1)] : command,
          status: { name: "npx", available, error: available ? undefined : "npx was not found." },
        }),
      },
    }
    cleanups.push(() => delete window.api)
    mount({})
    desktop.release()
    const row = document.querySelector('[data-plugin="chrome-devtools"]')!
    ;[...row.querySelectorAll("button")].find((button) => button.textContent!.startsWith("Connect"))!.click()
    await settle()
    return installs as { config: { command: string[] } }[]
  }
  const elsewhere = ["https://build-box.example.com", "wsl:Ubuntu"].map((key) =>
    ServerScope.fromServerKey(key as ServerConnection.Key),
  )

  test("gets this computer's path of the runner only on an engine that runs on this computer", async () => {
    expect((await connect(ServerScope.local))[0]!.config.command[0]).toBe(PATH)
    for (const cleanup of cleanups.splice(0)) cleanup()
    for (const scope of elsewhere) {
      expect((await connect(scope))[0]!.config.command[0]).toBe("npx")
      for (const cleanup of cleanups.splice(0)) cleanup()
      // What this computer has says nothing about that one.
      expect(await connect(scope, false)).toHaveLength(1)
      for (const cleanup of cleanups.splice(0)) cleanup()
    }
  })

  test("says that the runner is missing on this computer", async () => {
    expect(await connect(ServerScope.local, false)).toHaveLength(0)
    expect(toasts).toMatchObject([{ description: "npx was not found." }])
  })
})
