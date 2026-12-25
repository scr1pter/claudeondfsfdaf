import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { JSX } from "solid-js"
import type { askMcpSignIn } from "./dialog-mcp-sign-in"

// The sign-in dialog for an engine on another computer on happy-dom: the real dialog and askMcpSignIn, compiled with
// the installed Solid preset as the settings pages' tests do, reading the pasted address with the real redirectCode.
// The dialog stack, the language, the platform and the UI primitives are replaced. This is not browser acceptance.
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

const URL_ = "https://auth.example.com/authorize?state=s1"
const opened: string[] = []
const open: { onClose?: () => void; dispose?: () => void } = {}
// One dialog at a time, as the stack holds it: close runs its onClose and then disposes it.
const dialog = {
  push: (element: () => JSX.Element, onClose?: () => void) => {
    const host = document.createElement("div")
    document.body.append(host)
    open.onClose = onClose
    open.dispose = web.render(element, host)
  },
  close: () => {
    open.onClose?.()
    open.dispose?.()
    open.onClose = undefined
    open.dispose = undefined
  },
}
let ask: typeof askMcpSignIn

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "MCP sign-in dialog Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]components[\\/]dialog-mcp-sign-in\.tsx$/ }, async (args) => ({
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
  mock.module("@vectordevai/ui/context/dialog", () => ({ useDialog: () => dialog }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/context/platform", () => ({ usePlatform: () => ({ openLink: (url: string) => opened.push(url) }) }))
  mock.module("@vectordevai/ui/dialog", () => ({
    Dialog: (props: { title?: string; children?: JSX.Element }) => {
      const frame = document.createElement("div")
      frame.setAttribute("role", "dialog")
      frame.setAttribute("aria-label", props.title ?? "")
      web.insert(frame, () => props.children)
      return frame
    },
  }))
  mock.module("@vectordevai/ui/button", () => ({
    Button: (props: { type?: string; disabled?: boolean; onClick?: () => void; children?: JSX.Element }) => {
      const button = document.createElement("button")
      button.type = props.type === "submit" ? "submit" : "button"
      solid.createRenderEffect(() => {
        button.disabled = !!props.disabled
      })
      button.addEventListener("click", () => props.onClick?.())
      web.insert(button, () => props.children)
      return button
    },
  }))
  mock.module("@vectordevai/ui/text-field", () => ({
    TextField: (props: { label?: string; value?: string; error?: string; onChange?: (value: string) => void }) => {
      const field = document.createElement("label")
      const input = document.createElement("input")
      input.setAttribute("aria-label", props.label ?? "")
      input.addEventListener("input", () => props.onChange?.(input.value))
      const error = document.createElement("p")
      error.setAttribute("role", "alert")
      web.insert(error, () => props.error)
      field.append(input, error)
      return field
    },
  }))
  ask = (await import("./dialog-mcp-sign-in")).askMcpSignIn
}
afterEach(() => {
  open.dispose?.()
  open.onClose = undefined
  open.dispose = undefined
  document.body.replaceChildren()
  opened.length = 0
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

/** Asks for the address as the toggle does, and returns the open dialog and what the ask settled on. */
function start() {
  const settled: { code?: string; done: boolean } = { done: false }
  const answer = ask(dialog as never, { name: "linear", url: URL_, state: "s1" }).then((code) => {
    settled.code = code
    settled.done = true
    return code
  })
  const input = document.querySelector("input")!
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find((button) => button.textContent?.trim() === text)!
  return {
    answer,
    settled,
    button,
    paste: (value: string) => {
      input.value = value
      input.dispatchEvent(new Event("input"))
    },
    finish: () => document.querySelector("form")!.requestSubmit(),
    error: () => document.querySelector('[role="alert"]')?.textContent ?? "",
  }
}

describe("the MCP sign-in dialog", () => {
  test("finishes with the code in the address the sign-in ended on, and closes", async () => {
    const view = start()
    expect(view.button("mcp.signIn.finish").disabled).toBe(true)
    view.paste("http://127.0.0.1:19876/mcp/oauth/callback?code=abc&state=s1")
    expect(view.button("mcp.signIn.finish").disabled).toBe(false)
    view.finish()
    expect(await view.answer).toBe("abc")
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  test("an address from another sign-in says so and keeps the dialog open", async () => {
    const view = start()
    view.paste("http://127.0.0.1:19876/mcp/oauth/callback?code=abc&state=s2")
    view.finish()
    expect(view.error()).toBe("mcp.signIn.problem.state")
    await Promise.resolve()
    expect(view.settled.done).toBe(false)
    view.paste("http://127.0.0.1:19876/mcp/oauth/callback?code=abc&state=s1")
    expect(view.error()).toBe("")
    view.finish()
    expect(await view.answer).toBe("abc")
  })

  test("a declined sign-in says so", () => {
    const view = start()
    view.paste("http://127.0.0.1:19876/mcp/oauth/callback?error=access_denied&state=s1")
    view.finish()
    expect(view.error()).toBe("mcp.signIn.problem.declined")
  })

  test("Cancel ends the sign-in with no code", async () => {
    const view = start()
    view.paste("http://127.0.0.1:19876/mcp/oauth/callback?code=abc&state=s1")
    view.button("common.cancel").click()
    expect(await view.answer).toBeUndefined()
  })

  test("a dialog shown over it ends the sign-in with no code", async () => {
    const view = start()
    open.dispose?.()
    expect(await view.answer).toBeUndefined()
  })

  test("opens the sign-in page again on request", () => {
    const view = start()
    view.button("mcp.signIn.openAgain").click()
    expect(opened).toEqual([URL_])
  })
})
