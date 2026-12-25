import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { JSX } from "solid-js"
import type { SettingsUsageV2 } from "./usage"

// Settings → Usage & streaks on happy-dom: the real page, compiled with the installed Solid preset as the memory
// backup page's test does, inside an error boundary like the app's. Only the server SDK, the language, the button and
// the Codium card are replaced. A server without the usage route, or one that fails, must leave the page's own error
// card on screen rather than reach the boundary, which would replace the whole window.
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

const answers: (() => Promise<{ data?: unknown; error?: unknown }>)[] = []
let Usage: typeof SettingsUsageV2
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "usage page Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]settings-v2[\\/]usage\.tsx$/ }, async (args) => ({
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
  const usage = () => answers.shift()?.() ?? Promise.reject(new Error("unexpected usage call"))
  mock.module("@/context/server-sdk", () => ({
    useServerSDK: () => () => ({ client: { experimental: { session: { usage } } } }),
  }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/components/settings-vector-codium", () => ({ SettingsVectorCodium: () => null }))
  mock.module("@vectordevai/ui/v2/button-v2", () => ({
    ButtonV2: (props: { disabled?: boolean; onClick?: () => void; children?: JSX.Element }) => {
      const button = document.createElement("button")
      button.type = "button"
      solid.createRenderEffect(() => button.toggleAttribute("data-disabled", Boolean(props.disabled)))
      button.addEventListener("click", () => props.onClick?.())
      web.insert(button, () => props.children)
      return button
    },
  }))
  Usage = (await import("./usage")).SettingsUsageV2
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  answers.length = 0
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
            return solid.createComponent(Usage, {})
          },
        }),
      host,
    ),
  )
  return {
    host,
    caught,
    button: (text: string) =>
      [...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === text),
  }
}

async function until(done: () => boolean) {
  for (let attempt = 0; attempt < 200 && !done(); attempt++) await new Promise((resolve) => setTimeout(resolve, 1))
  expect(done()).toBe(true)
}

describe("Settings → Usage & streaks", () => {
  test("a server that answers the usage route with an error shows the page's error card, not the app error page", async () => {
    answers.push(async () => ({ error: { name: "NotFound", data: { message: "Not found" } } }))
    const page = mount()
    await until(() => Boolean(page.host.querySelector('[role="alert"]')) || page.caught.length > 0)
    expect(page.caught).toEqual([])
    expect(page.host.textContent).toContain("Usage data is unavailable")
    expect(page.host.textContent).not.toContain("The app error page")
  })

  test("a dropped connection shows the error card, and Refresh brings the usage back", async () => {
    answers.push(() => Promise.reject(new Error("fetch failed")))
    answers.push(async () => ({ data: { completedChats: 3 } }))
    const page = mount()
    await until(() => Boolean(page.host.querySelector('[role="alert"]')) || page.caught.length > 0)
    expect(page.caught).toEqual([])
    expect(page.host.textContent).toContain("Usage data is unavailable")
    page.button("Refresh")!.click()
    await until(() => page.host.textContent?.includes("Completed chats") === true || page.caught.length > 0)
    expect(page.caught).toEqual([])
    expect(page.host.querySelector('[role="alert"]')).toBeNull()
  })
})
