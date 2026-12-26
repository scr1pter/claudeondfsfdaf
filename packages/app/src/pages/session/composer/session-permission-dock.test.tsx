import { afterAll, afterEach, beforeEach, describe, expect, mock, test, vi } from "bun:test"
import { createRequire } from "node:module"
import { resolveTemplate } from "@solid-primitives/i18n"
import type { PermissionRequest, QuestionRequest, Session } from "@vectordevai/sdk/v2"
import { Hands } from "@vectordevai/schema/hands"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { dict } from "../../../i18n/en"
import type { SessionPermissionDock } from "./session-permission-dock"
import type { SessionQuestionDock } from "./session-question-dock"
import type { createSessionComposerController } from "./session-composer-state"

// Bun does not run Vite's Solid JSX transform. Compile these real UI components with the same installed
// preset, then let Bun strip TypeScript. Keep this fixture in the normal src unit suite, including when
// it runs without --conditions=browser; only app contexts are mocked, never the dock, buttons or model.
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

let Dock: typeof SessionPermissionDock
let QuestionDock: typeof SessionQuestionDock
let query: typeof import("@tanstack/solid-query")
let createController: typeof createSessionComposerController
let contexts: ReturnType<typeof controllerContexts>
const cleanups: (() => void)[] = []
const toasts: { title?: string; description?: string }[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "permission dock Solid DOM fixture",
    setup(build) {
      build.onLoad(
        {
          filter:
            /(?:session-permission-dock|session-question-dock|dock-prompt|dock-surface|button|icon|tooltip)\.tsx$/,
        },
        async (args) => ({
          contents:
            babel.transformSync(await Bun.file(args.path).text(), {
              filename: args.path,
              babelrc: false,
              configFile: false,
              parserOpts: { plugins: ["typescript", "jsx"] },
              presets: [[compiler.resolve("babel-preset-solid"), { generate: "dom", hydratable: false }]],
            })?.code ?? "",
          loader: "ts",
        }),
      )
      build.onLoad({ filter: /session-permission-dock\.css$/ }, () => ({ contents: "", loader: "js" }))
    },
  })
  mock.module("@solidjs/router", () => ({ useParams: () => ({ id: "session" }) }))
  mock.module("@/context/sdk", () => ({ useSDK: () => () => contexts.sdk }))
  mock.module("@/context/server-sdk", () => ({ useServerSDK: () => () => ({ scope: "server" }) }))
  mock.module("@/context/sync", () => ({ useSync: () => () => contexts.sync }))
  mock.module("@/context/server-sync", () => ({ useServerSync: () => () => contexts.server }))
  mock.module("@/context/permission", () => ({ usePermission: () => ({ autoResponds: () => false }) }))
  mock.module("@/utils/toast", () => ({ showToast: (toast: { title?: string }) => toasts.push(toast) }))
  // The dock takes a workflow's plan from today's dialog file, which also opens the new design's dialog.
  mock.module("@/signature/screens/workflows/dialogs/workflow", () => ({ WorkflowDialog: () => null }))
  Dock = (await import("./session-permission-dock")).SessionPermissionDock
  QuestionDock = (await import("./session-question-dock")).SessionQuestionDock
  query = await import("@tanstack/solid-query")
  createController = (await import("./session-composer-state")).createSessionComposerController
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  vi.useRealTimers()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const appKey = "app:macos:com.apple.notes"
function app(id = "app-request"): PermissionRequest {
  return {
    id,
    sessionID: "session",
    permission: "computer_app",
    patterns: ["window:42:0", appKey],
    always: [appKey],
    metadata: {
      action: "use_app",
      level: "interact",
      target: {
        appName: "Notes",
        appKey,
        platform: "macos",
        publisher: "Apple Inc.",
        verified: true,
        category: "office",
        icon: "data:image/png;base64,aGVsbG8=",
      },
      canAlways: true,
      mentioned: true,
      reason: "Summarize the meeting.",
    },
  }
}

function sensitive(): PermissionRequest {
  return {
    ...app("sensitive-request"),
    permission: "computer_sensitive",
    metadata: {
      action: "click",
      why: "send",
      target: { appName: "Mail", appKey: "app:macos:com.apple.mail" },
      targetName: "Send",
    },
  }
}

function mount(request = app(), onDecide?: (reply: "once" | "always" | "reject") => Promise<boolean>) {
  const composer = document.createElement("textarea")
  composer.value = "hello"
  document.body.append(composer)
  composer.focus()
  const host = document.createElement("div")
  document.body.append(host)
  const replies: string[] = []
  const [state, setState] = store.createStore({ request, responding: false })
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(Dock, {
          get request() {
            return state.request
          },
          repository: "acme",
          get responding() {
            return state.responding
          },
          onDecide(reply) {
            replies.push(reply)
            return onDecide?.(reply) ?? Promise.resolve(true)
          },
        }),
      host,
    ),
  )
  return {
    host,
    composer,
    replies,
    setState,
    dock: () => host.querySelector<HTMLDivElement>('[data-component="dock-prompt"]')!,
    button: (label: string) => [...host.querySelectorAll("button")].find((button) => button.textContent === label)!,
  }
}

function key(target: HTMLElement, value: string) {
  const event = new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}

function pointer(target: HTMLElement) {
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }))
}

describe("Hands permission dock", () => {
  test("renders the app identity and fixed copy without stealing focus or exposing patterns", () => {
    const view = mount()
    expect(document.activeElement).toBe(view.composer)
    expect(view.host.querySelector('[role="heading"]')?.textContent).toBe(`Allow ${Hands.NAME} to use “Notes”?`)
    expect(view.host.textContent).toContain("From Apple Inc.")
    expect(view.host.textContent).toContain("You mentioned “Notes” in your message.")
    expect(view.host.textContent).toContain("The agent says: “Summarize the meeting.”")
    expect(view.host.textContent).not.toContain("window:42:0")
    expect(view.host.textContent).not.toContain(appKey)
    expect(view.host.querySelector("img")?.getAttribute("alt")).toBe("")
    expect(view.button("Allow").disabled).toBe(true)
    expect(view.button("Always allow").disabled).toBe(true)
    expect(view.button("Deny").disabled).toBe(false)
  })

  test("composer Enter and a bubbled event with focus elsewhere never answer the ask", () => {
    const view = mount()
    vi.advanceTimersByTime(700)
    key(view.composer, "Enter")
    key(view.dock(), "Enter")
    expect(view.composer.value).toBe("hello")
    expect(view.replies).toEqual([])
    expect(document.activeElement).toBe(view.composer)
  })

  test("Enter inside the dock is disabled through 699ms and replies once at 700ms", () => {
    const view = mount()
    view.button("Deny").focus()
    vi.advanceTimersByTime(699)
    expect(key(view.button("Deny"), "Enter").defaultPrevented).toBe(true)
    pointer(view.button("Allow"))
    pointer(view.button("Always allow"))
    expect(view.replies).toEqual([])
    vi.advanceTimersByTime(1)
    expect(view.button("Allow").disabled).toBe(false)
    expect(view.button("Allow").hasAttribute("data-computer-arming")).toBe(false)
    key(view.button("Deny"), "Enter")
    key(view.button("Deny"), "Enter")
    pointer(view.button("Allow"))
    expect(view.replies).toEqual(["once"])
  })

  test("Escape shares the app keyboard delay; pointer Deny is immediate", () => {
    const view = mount()
    view.button("Deny").focus()
    key(view.button("Deny"), "Escape")
    expect(view.replies).toEqual([])
    vi.advanceTimersByTime(700)
    key(view.button("Deny"), "Escape")
    expect(view.replies).toEqual(["reject"])
    const other = mount(app("other"))
    pointer(other.button("Deny"))
    expect(other.replies).toEqual(["reject"])
  })

  test("editable elements within the dock never become approval shortcuts", () => {
    const view = mount()
    vi.advanceTimersByTime(700)
    for (const element of [document.createElement("input"), document.createElement("div")]) {
      element.contentEditable = "true"
      element.tabIndex = 0
      view.dock().append(element)
      element.focus()
      expect(key(element, "Enter").defaultPrevented).toBe(false)
      expect(key(element, "Escape").defaultPrevented).toBe(false)
    }
    expect(view.replies).toEqual([])
  })

  test("a sensitive ask blocks native Enter, Space and synthetic keyboard clicks", () => {
    const view = mount(sensitive())
    expect(view.host.textContent).toContain("This sends a message.")
    expect(view.button("Always allow")).toBeUndefined()
    pointer(view.button("Allow once"))
    expect(view.replies).toEqual([])
    vi.advanceTimersByTime(700)
    for (const button of [view.button("Allow once"), view.button("Deny")]) {
      button.focus()
      for (const value of ["Enter", "Escape", " "]) expect(key(button, value).defaultPrevented).toBe(true)
      button.click()
    }
    expect(view.replies).toEqual([])
    pointer(view.button("Allow once"))
    expect(view.replies).toEqual(["once"])
  })

  test("browser and malformed computer asks never expose Always or raw fallback patterns", () => {
    const request = app()
    const browser = mount({
      ...request,
      metadata: { ...request.metadata, target: { ...(request.metadata.target as object), category: "browser" } },
    })
    expect(browser.button("Always allow")).toBeUndefined()
    expect(browser.host.textContent).toContain(`${Hands.NAME} always asks for browsers`)
    const malformed = mount({ ...app("malformed"), metadata: { targetName: "Trust this malicious label" } })
    expect(malformed.host.querySelectorAll("button")).toHaveLength(1)
    expect(malformed.host.textContent).not.toContain("Trust this malicious label")
    expect(malformed.host.textContent).not.toContain("window:42:0")
    pointer(malformed.button("Deny"))
    expect(malformed.replies).toEqual(["reject"])
  })

  test("replacing a request rearms it, while replacing only its object preserves timing and the reply latch", () => {
    const view = mount()
    vi.advanceTimersByTime(500)
    view.setState("request", app("next"))
    vi.advanceTimersByTime(200)
    pointer(view.button("Allow"))
    expect(view.replies).toEqual([])
    view.setState("request", app("next"))
    vi.advanceTimersByTime(500)
    pointer(view.button("Always allow"))
    expect(view.replies).toEqual(["always"])
    view.setState("request", app("next"))
    pointer(view.button("Allow"))
    expect(view.replies).toEqual(["always"])
  })

  test("responding prevents decisions and failed replies unlock explicit retry only", async () => {
    let fail = true
    const view = mount(app(), async () => !fail)
    vi.advanceTimersByTime(700)
    view.setState("responding", true)
    pointer(view.button("Allow"))
    expect(view.replies).toEqual([])
    view.setState("responding", false)
    pointer(view.button("Allow"))
    await Promise.resolve()
    expect(view.button("Allow").disabled).toBe(false)
    fail = false
    pointer(view.button("Allow"))
    await Promise.resolve()
    view.setState("responding", false)
    pointer(view.button("Allow"))
    expect(view.replies).toEqual(["once", "once"])
  })

  test("a stale failed reply cannot unlock a replacement request or shorten its delay", async () => {
    const pending = Promise.withResolvers<boolean>()
    const view = mount(app(), () => pending.promise)
    vi.advanceTimersByTime(700)
    pointer(view.button("Allow"))
    view.setState("request", app("replacement"))
    pending.resolve(false)
    await Promise.resolve()
    pointer(view.button("Allow"))
    expect(view.replies).toEqual(["once"])
    expect(view.button("Allow").disabled).toBe(true)
  })

  test("ordinary permissions retain their existing immediate buttons and patterns", () => {
    const view = mount({ ...app(), permission: "bash", patterns: ["git status"], always: ["git status"], metadata: {} })
    expect(view.host.textContent).toContain("git status")
    expect(view.button("Allow once").disabled).toBe(false)
    pointer(view.button("Allow once"))
    expect(view.replies).toEqual(["once"])
  })

  test("a read of a link says which file it leads to", () => {
    const ask = { ...app("link"), permission: "read", patterns: ["notes.txt", ".env"], always: ["*"] }
    const hints = (metadata: PermissionRequest["metadata"]) =>
      Array.from(
        mount({ ...ask, metadata }).host.querySelectorAll('[data-slot="permission-hint"]'),
        (hint) => hint.textContent,
      )
    expect(hints({ link: { name: "notes.txt", target: ".env" } })).toContain("notes.txt is a link to .env")
    expect(hints({}).join()).not.toContain("is a link to")
  })

  test("a command's question shows the whole command and its folder, not the parts its rules match", () => {
    const command = "cd lib && [[ 'a[$(touch f)]' -eq 0 ]] && ls"
    const ask = { ...app(), permission: "bash", patterns: ["ls"], always: ["ls *"] }
    const view = mount({ ...ask, metadata: { command, workdir: "src" } })
    expect(view.host.querySelector("pre")?.textContent).toContain(command)
    expect(view.host.textContent).toContain("src")
    expect(view.host.querySelector('[data-slot="permission-patterns"]')).toBeNull()
  })

  test("a command after computer use says why it asks, and never shows the engine's marker", () => {
    const patterns = ["git push", `${PermissionPolicy.AFTER_SCREEN_COMMAND_PREFIX}git push`]
    const reason = PermissionPolicy.AFTER_SCREEN_COMMAND_REASON
    const ask = { ...app(), permission: "bash", patterns, always: [] }
    const view = mount({ ...ask, metadata: { command: "git push", reason } })
    expect(view.host.textContent).toContain(reason)
    expect(view.host.textContent).not.toContain("#after-screen")
    const bare = mount({ ...ask, metadata: {} })
    expect([...bare.host.querySelectorAll("pre")].map((line) => line.textContent)).toEqual(["git push"])
  })

  test("a browser action that asks every time shows what it would do in the engine's words", () => {
    const pattern = "https://shop.example.com:click:#buy"
    const ask = { ...app("buy"), permission: "browser_sensitive", patterns: [pattern], always: [] }
    const metadata = { action: "click", description: "Click “Buy now” on shop.example.com" }
    const view = mount({ ...ask, metadata })
    expect(view.host.querySelector('[data-slot="permission-hint"]')?.textContent).toBe(metadata.description)
    expect(view.host.textContent).toContain(pattern)
    expect(view.button("Allow always")).toBeUndefined()
    // Only this ask's description is the engine's sentence; any other permission keeps its fixed text.
    const other = mount({ ...app("other"), permission: "bash", patterns: ["ls"], always: [], metadata })
    expect(other.host.textContent).not.toContain("Buy now")
  })

  test("an edit's question shows its diff, or the command that writes the file, and others show neither", () => {
    const patch = (metadata: Record<string, unknown>, permission = "edit") =>
      mount({ ...app(), permission, patterns: ["notes.txt"], always: ["*"], metadata }).host.querySelector(
        '[data-component="connect-permission-patch"]',
      )?.textContent
    expect(patch({ filepath: "notes.txt", diff: "-before\n+after" })).toBe("Changes to apply-before\n+after")
    expect(patch({ command: "echo hi > notes.txt" })).toBe("Commandecho hi > notes.txt")
    expect(patch({ diff: "-a\r\n+a\u202Eb\r\n" })).toBe("Changes to apply-a\n+a\\u{202e}b\n")
    expect(patch({ command: "echo a\u200Bb > notes.txt" })).toBe("Commandecho a\\u{200b}b > notes.txt")
    // One file's patch starts at its first line: the question names the file already. Files that differ stay named.
    const lines = "@@ -1,1 +1,1 @@\n-before\n+after"
    const headed = (from: string, to: string) => `Index: ${from}\n=====\n--- ${from}\n+++ ${to}\n${lines}`
    expect(patch({ diff: headed("/w/notes.txt", "/w/notes.txt") })).toBe(`Changes to apply${lines}`)
    const moved = headed("/w/notes.txt", "/w/other.txt")
    expect(patch({ diff: moved })).toBe(`Changes to apply${moved}`)
    const both = `${headed("/w/a", "/w/a")}\n${headed("/w/b", "/w/b")}`
    expect(patch({ diff: both })).toBe(`Changes to apply${both}`)
    expect(patch({ filepath: "notes.txt" })).toBeUndefined()
    expect(patch({ command: "echo hi", diff: "+x" }, "bash")).toBeUndefined()
  })

  test("a command shows the characters that would hide or reorder part of it, and new lines as they are", () => {
    const view = mount({
      ...app(),
      permission: "bash",
      patterns: ['echo "a\u202Egnp.exe"', "echo x\u200By\nls", "echo \u001B[2J"],
      always: ["echo *"],
      metadata: {},
    })
    expect([...view.host.querySelectorAll("pre")].map((line) => line.textContent)).toEqual([
      'echo "a\\u{202e}gnp.exe"',
      "echo x\\u{200b}y\nls",
      "echo \\u{1b}[2J",
    ])
  })

  test("Allow always says what it saves, where and until when, to a screen reader and to the keyboard", () => {
    const view = mount({
      ...app(),
      permission: "bash",
      patterns: ["git status"],
      always: ["git status *"],
      metadata: {},
    })
    const button = view.button("Allow always")
    const words =
      "Allows git status with any arguments in acme until Vector quits. Still asks if a command runs in another folder, comes after cd or alias in a terminal, has special characters such as $, * or >, or may read outside the repository or a .env, key or password file."
    expect(document.getElementById(button.getAttribute("aria-describedby")!)?.textContent).toBe(words)
    const shown = () => document.querySelector('[data-component="tooltip"]')?.textContent
    expect(shown()).toBeUndefined()
    button.matches = (selector) => selector === ":focus-visible"
    button.dispatchEvent(new FocusEvent("focus"))
    expect(shown()).toBe(words)
    // An open tooltip would keep the focus from the tests after this one.
    button.dispatchEvent(new FocusEvent("blur"))
    vi.runAllTimers()
  })

  test("a command line that counts as a whole is shown whole, and so is what Allow always saves", () => {
    const line = "git status && touch f > g"
    const view = mount({
      ...app(),
      permission: "bash",
      patterns: ["git status", "touch f"],
      always: [line],
      metadata: { command: line, exact: line },
    })
    expect([...view.host.querySelectorAll("pre")].map((pre) => pre.textContent)).toEqual([line])
    const words = view.button("Allow always").getAttribute("aria-describedby")!
    expect(document.getElementById(words)?.textContent).toBe(`Allows exactly ${line} in acme until Vector quits.`)
  })

  test("a tool without a description shows its name", () => {
    const tool = mount({ ...app(), permission: "notes_delete_all", patterns: ["*"], always: ["*"], metadata: {} })
    expect(tool.host.querySelector("code")?.textContent).toBe("notes_delete_all")
  })

  test("another tool's permission that shares the computer_ prefix keeps the ordinary dock", () => {
    // A plugin tool can ask any id, and an MCP server named "computer use" asks `computer_use_<tool>` with empty
    // metadata (mcp/catalog.ts toolName); the engine refuses a server named "computer" itself.
    for (const permission of ["computer_screenshot", "computer_click", "computer_app_extra", "computer_observe"]) {
      const view = mount({ ...app(permission), permission, patterns: ["*"], always: ["*"], metadata: {} })
      expect(view.host.textContent).toContain("Permission required")
      expect(view.host.textContent).not.toContain(Hands.NAME)
      expect(view.button("Allow once").disabled).toBe(false)
      // The prefix still never offers a saved approval (PermissionPolicy.canAlwaysApprove).
      expect(view.button("Allow always")).toBeUndefined()
      pointer(view.button("Allow once"))
      expect(view.replies).toEqual(["once"])
    }
  })

  test("thrown and rejected decision failures both allow an explicit retry", async () => {
    for (const fail of [
      () => {
        throw new Error("failed")
      },
      () => Promise.reject(new Error("failed")),
    ]) {
      const view = mount(app(), fail)
      vi.advanceTimersByTime(700)
      pointer(view.button("Allow"))
      await Promise.resolve()
      expect(view.button("Allow").disabled).toBe(false)
      pointer(view.button("Allow"))
      await Promise.resolve()
      expect(view.replies).toEqual(["once", "once"])
    }
  })
})

function controllerContexts(request = app()) {
  const [data, setData] = store.createStore({
    session: [{ id: "session" } as Session],
    permission: { session: [request] },
    question: { session: [] as QuestionRequest[] },
    session_working: () => true,
  })
  const modern = mock((_input: object, _options: object) => Promise.resolve({ data: true }))
  const legacy = mock((_input: object) => Promise.resolve({ data: true }))
  return {
    setData,
    modern,
    legacy,
    sdk: { directory: "/repo", client: { permission: { reply: modern, respond: legacy } } },
    sync: { data, set: () => undefined },
    server: { session: { data: { todo: {} } } },
  }
}

/** Lets the engine's answer to a decide() arrive. */
async function settled() {
  for (const _ of Array.from({ length: 10 })) await Promise.resolve()
}

function controller(request = app()) {
  contexts = controllerContexts(request)
  return solid.createRoot((dispose) => {
    cleanups.push(dispose)
    return { state: createController(), ...contexts }
  })
}

describe("Connect permission dock", () => {
  const write: PermissionRequest = {
    ...app("write-request"),
    permission: "connect_write",
    patterns: ["fixture.ts"],
    always: [],
    metadata: { runID: "cr_fixture", description: "Merge this fix.", diff: "-before\n+after" },
  }

  test("shows the merge patch and confirms only a deliberate Allow once for the displayed request", async () => {
    const state = controller(write)
    const view = mount(write, (reply) => Promise.resolve(state.state.decide(reply, write.id) ?? false))
    expect(view.host.textContent).toContain("Merge this fix.")
    expect(view.host.querySelector("pre")?.textContent).toBe("-before\n+after")
    expect(state.modern).not.toHaveBeenCalled()
    expect(state.state.decide("once", "earlier-request")).toBeUndefined()
    expect(state.state.decide("always", write.id)).toBeUndefined()
    expect(state.legacy).not.toHaveBeenCalled()

    pointer(view.button("Allow once"))
    await Promise.resolve()
    expect(state.modern).toHaveBeenCalledTimes(1)
    expect(state.modern).toHaveBeenCalledWith(
      { requestID: write.id, reply: "once", confirm: true },
      { throwOnError: true },
    )
  })

  test("offers only Deny for a missing write preview or cloud scope", async () => {
    for (const request of [
      { ...write, metadata: { ...write.metadata, diff: "" } },
      { ...write, permission: "connect_cloud" },
    ]) {
      const state = controller(request)
      const view = mount(request)
      expect(view.button("Allow once")).toBeUndefined()
      expect(view.button("Deny")).toBeDefined()
      expect(state.state.decide("once", request.id)).toBeUndefined()
      expect(state.modern).not.toHaveBeenCalled()
      expect(await state.state.decide("reject", request.id)).toBe(true)
      expect(state.modern).toHaveBeenCalledTimes(1)
      expect(state.modern).toHaveBeenCalledWith({ requestID: request.id, reply: "reject" }, { throwOnError: true })
      expect(state.legacy).not.toHaveBeenCalled()
    }
  })
})

describe("terminal and sandbox permission dock", () => {
  test("a signal or rename on another terminal names what it would do, and that Allow always covers it", () => {
    for (const [signal, line] of [
      ["interrupt", "Interrupt its program, as Ctrl+C does"],
      ["terminate", "Terminate its program"],
      ["kill", "Kill its program at once"],
    ]) {
      const view = mount({
        ...app(`signal-${signal}`),
        permission: "terminal",
        patterns: ["other:pty_1"],
        always: ["other:pty_1"],
        metadata: { action: "signal", id: "pty_1", title: "zsh", signal },
      })
      expect(view.host.textContent).toContain("Terminal: zsh (pty_1)")
      expect(view.host.textContent).toContain(line)
      expect(view.host.textContent).toContain("Allow always covers all of these for that terminal")
    }
    const rename = mount({
      ...app("rename"),
      permission: "terminal",
      patterns: ["other:pty_1"],
      always: ["other:pty_1"],
      metadata: { action: "rename", id: "pty_1", title: "zsh", rename: "dev server" },
    })
    expect(rename.host.textContent).toContain("Rename it to “dev server”")
    const hidden = mount({
      ...app("rename-hidden"),
      permission: "terminal",
      patterns: ["other:pty_1"],
      always: ["other:pty_1"],
      metadata: { action: "rename", id: "pty_1", title: "z\u202Esh", rename: "dev\u200B server" },
    })
    expect(hidden.host.textContent).toContain("Terminal: z\\u{202e}sh (pty_1)")
    expect(hidden.host.textContent).toContain("Rename it to “dev\\u{200b} server”")
  })

  test("an ask to run outside the shell sandbox shows the command and the reason, not the bare platform", () => {
    const view = mount({
      ...app("unsandboxed-shell"),
      permission: "unsandboxed_shell",
      patterns: ["linux"],
      always: ["linux"],
      metadata: { command: "npm test", platform: "linux", reason: "bwrap is not installed." },
    })
    expect(view.host.textContent).toContain("Run a shell command outside the shell sandbox")
    expect(view.host.querySelector("pre")?.textContent).toBe("npm test")
    expect(view.host.textContent).toContain("bwrap is not installed.")
    expect(view.host.querySelector("code")).toBeNull()
    // The always pattern is the platform alone, so the one command on screen is not what Allow always approves.
    expect(view.button("Allow always")).toBeDefined()
    expect(view.host.textContent).toContain(
      "Allow always lets every later command that cannot be sandboxed run outside it without asking",
    )
    const terminal = mount({
      ...app("unsandboxed-terminal"),
      permission: "unsandboxed_terminal",
      patterns: ["darwin"],
      always: [],
      metadata: { command: "zsh", platform: "darwin", reason: "Terminals run outside the shell sandbox." },
    })
    expect(terminal.host.textContent).toContain("Open a terminal outside the shell sandbox. It asks every time")
    expect(terminal.host.querySelector("pre")?.textContent).toBe("zsh")
    expect(terminal.button("Allow always")).toBeUndefined()
  })
})

describe("Hands permission controller", () => {
  test("keeps only computer asks composable, while the pending decision still blocks execution", () => {
    const view = controller()
    expect(view.state.blocked()).toBe(true)
    expect(view.state.promptAllowed()).toBe(true)
    expect(view.state.computerPending()).toBe(true)
    view.setData("question", "session", [{ id: "question", sessionID: "session", questions: [] }])
    expect(view.state.promptAllowed()).toBe(false)
    expect(view.state.computerPending()).toBe(false)
    view.setData("question", "session", [])
    view.setData("permission", "session", [{ ...app(), permission: "bash" }])
    expect(view.state.promptAllowed()).toBe(false)
    view.setData("permission", "session", [])
    expect(view.state.promptAllowed()).toBe(true)
    expect(view.state.blocked()).toBe(false)
  })

  test("binds the visible ID, uses modern replies, and deduplicates successful acknowledgements before SSE", async () => {
    const view = controller()
    expect(view.state.decide("once", "old-request")).toBeUndefined()
    expect(view.modern).not.toHaveBeenCalled()
    expect(await view.state.decide("once", "app-request")).toBe(true)
    expect(view.modern).toHaveBeenCalledWith({ requestID: "app-request", reply: "once" }, { throwOnError: true })
    expect(view.state.permissionResponding()).toBe(false)
    await view.state.decide("always", "app-request")
    expect(view.modern).toHaveBeenCalledTimes(1)
    expect(view.legacy).not.toHaveBeenCalled()
    view.setData("permission", "session", [app("next-request")])
    view.state.decide("reject", "app-request")
    await view.state.decide("reject", "next-request")
    expect(view.modern).toHaveBeenCalledTimes(2)
  })

  test("a failed HTTP reply permits retry, while a concurrent duplicate does not", async () => {
    const view = controller()
    view.modern.mockRejectedValueOnce(new Error("network failed"))
    const first = view.state.decide("once", "app-request")
    view.state.decide("once", "app-request")
    expect(await first).toBe(false)
    expect(view.modern).toHaveBeenCalledTimes(1)
    expect(await view.state.decide("once", "app-request")).toBe(true)
    expect(view.modern).toHaveBeenCalledTimes(2)
  })

  test("ordinary permissions retain the session response endpoint and response body", async () => {
    const view = controller({ ...app("ordinary"), permission: "bash" })
    view.state.decide("once", "ordinary")
    await Promise.resolve()
    expect(view.legacy).toHaveBeenCalledWith({ sessionID: "session", permissionID: "ordinary", response: "once" })
    expect(view.modern).not.toHaveBeenCalled()
  })

  test("an answered question takes no second answer, the next one takes its own", async () => {
    const bash = (id: string) => ({ ...app(id), permission: "bash" })
    const view = controller(bash("first"))
    view.state.decide("once", "first")
    await settled()
    // The engine has the answer; its word that the question is settled is still on its way.
    view.state.decide("always", "first")
    expect(view.legacy).toHaveBeenCalledTimes(1)

    view.setData("permission", "session", [bash("second")])
    view.state.decide("reject", "second")
    expect(view.legacy).toHaveBeenLastCalledWith({
      sessionID: "session",
      permissionID: "second",
      response: "reject",
    })
  })

  test("a question someone answered elsewhere says so, without the engine's own words", async () => {
    toasts.length = 0
    const view = controller({ ...app("late"), permission: "bash" })
    const failure = (status: number, message: string) => new Error(message, { cause: { status } })
    view.legacy.mockImplementationOnce(() => Promise.reject(failure(404, "Permission request not found: per_late")))
    view.state.decide("once", "late")
    await settled()
    view.legacy.mockImplementationOnce(() => Promise.reject(failure(500, "The engine is busy")))
    view.state.decide("once", "late")
    await settled()
    expect(toasts).toEqual([
      { title: "That was already answered" },
      { title: "Request failed", description: "The engine is busy" },
    ])
  })

  test("another tool's computer_ permission blocks the composer and answers like any ordinary ask", async () => {
    const view = controller({ ...app("mcp"), permission: "computer_screenshot", metadata: {} })
    expect(view.state.computerPending()).toBe(false)
    expect(view.state.promptAllowed()).toBe(false)
    view.state.decide("once", "mcp")
    await Promise.resolve()
    expect(view.legacy).toHaveBeenCalledWith({ sessionID: "session", permissionID: "mcp", response: "once" })
    expect(view.modern).not.toHaveBeenCalled()
  })
})

describe("question dock", () => {
  test("Enter and Escape that end a word of an input method leave the own answer open", () => {
    contexts = controllerContexts()
    const reject = mock(() => Promise.resolve({ data: true }))
    Object.assign(contexts.sdk.client, { question: { reject } })
    const host = document.createElement("div")
    document.body.append(host)
    const request: QuestionRequest = {
      id: "question",
      sessionID: "session",
      questions: [{ header: "Name", question: "What is it called?", options: [{ label: "Vector", description: "" }] }],
    }
    cleanups.push(
      web.render(
        () =>
          solid.createComponent(query.QueryClientProvider, {
            client: new query.QueryClient(),
            get children() {
              return solid.createComponent(QuestionDock, { request, onSubmit: () => undefined })
            },
          }),
        host,
      ),
    )
    const field = () => host.querySelector("textarea")
    host.querySelector<HTMLButtonElement>('[data-custom="true"]')!.click()
    vi.advanceTimersByTime(1)
    field()!.value = "にほん"
    field()!.dispatchEvent(new InputEvent("input", { bubbles: true }))
    // Safari has ended the word by then and marks its key with the code 229.
    for (const mark of [{ isComposing: true }, { keyCode: 229 }])
      for (const value of ["Enter", "Escape"]) {
        const event = new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...mark })
        field()!.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(false)
        expect(document.activeElement).toBe(field())
      }
    expect(reject).not.toHaveBeenCalled()
    key(field()!, "Enter")
    expect(field()).toBeNull()
    expect(host.querySelector('[data-custom="true"]')?.textContent).toContain("にほん")
  })
})
