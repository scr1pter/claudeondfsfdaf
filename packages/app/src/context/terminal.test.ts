import { describe, expect, mock, test } from "bun:test"
import { resolveTemplate } from "@solid-primitives/i18n"
import type { DirectorySDK } from "./sdk"
import { dict } from "@/i18n/en"
import { ServerScope } from "@/utils/server-scope"

// The workspace session's store and the persisted tabs need Solid's reactive build, not the server one Bun picks.
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)

let getWorkspaceTerminalCacheKey: typeof import("./terminal").getWorkspaceTerminalCacheKey
let getLegacyTerminalStorageKeys: (dir: string, legacySessionID?: string) => string[]
let migrateTerminalState: (value: unknown) => unknown
let createWorkspaceTerminalSession: typeof import("./terminal").createWorkspaceTerminalSession
const toasts: unknown[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  mock.module("@/context/platform", () => ({ usePlatform: () => ({ platform: "web" }) }))
  mock.module("@/context/language", () => ({
    useLanguage: () => ({
      t: (key: keyof typeof dict, params?: Record<string, string | number | boolean>) =>
        resolveTemplate(dict[key] ?? key, params),
    }),
  }))
  mock.module("@/utils/toast", () => ({ showToast: (toast: unknown) => toasts.push(toast) }))
  mock.module("@solidjs/router", () => ({
    useNavigate: () => () => undefined,
    useParams: () => ({}),
    useLocation: () => ({}),
    useSearchParams: () => [{}, () => undefined],
  }))
  mock.module("@vectordevai/ui/context", () => ({
    createSimpleContext: () => ({
      use: () => undefined,
      provider: () => undefined,
    }),
  }))
  const mod = await import("./terminal")
  getWorkspaceTerminalCacheKey = mod.getWorkspaceTerminalCacheKey
  getLegacyTerminalStorageKeys = mod.getLegacyTerminalStorageKeys
  migrateTerminalState = mod.migrateTerminalState
  createWorkspaceTerminalSession = mod.createWorkspaceTerminalSession
}

describe("getWorkspaceTerminalCacheKey", () => {
  test("uses workspace-only directory cache key", () => {
    expect(String(getWorkspaceTerminalCacheKey("/repo"))).toBe("local\u0000/repo\u0000__workspace__")
  })

  test("can include a server scope", () => {
    expect(String(getWorkspaceTerminalCacheKey("/repo", "ssh:debian" as ServerScope))).toBe(
      "ssh:debian\u0000/repo\u0000__workspace__",
    )
  })
})

describe("getLegacyTerminalStorageKeys", () => {
  test("keeps workspace storage path when no legacy session id", () => {
    expect(getLegacyTerminalStorageKeys("/repo")).toEqual(["/repo/terminal.v1"])
  })

  test("includes legacy session path before workspace path", () => {
    expect(getLegacyTerminalStorageKeys("/repo", "session-123")).toEqual([
      "/repo/terminal/session-123.v1",
      "/repo/terminal.v1",
    ])
  })
})

describe("migrateTerminalState", () => {
  test("drops invalid terminals and restores a valid active terminal", () => {
    expect(
      migrateTerminalState({
        active: "missing",
        all: [
          null,
          { id: "one", title: "Terminal 2" },
          { id: "one", title: "duplicate", titleNumber: 9 },
          { id: "two", title: "logs", titleNumber: 4, rows: 24, cols: 80 },
          { title: "no-id" },
        ],
      }),
    ).toEqual({
      active: "one",
      all: [
        { id: "one", title: "Terminal 2", titleNumber: 2 },
        { id: "two", title: "logs", titleNumber: 4, rows: 24, cols: 80 },
      ],
    })
  })

  test("keeps a valid active id", () => {
    expect(
      migrateTerminalState({
        active: "two",
        all: [
          { id: "one", title: "Terminal 1" },
          { id: "two", title: "shell", titleNumber: 7 },
        ],
      }),
    ).toEqual({
      active: "two",
      all: [
        { id: "one", title: "Terminal 1", titleNumber: 1 },
        { id: "two", title: "shell", titleNumber: 7 },
      ],
    })
  })

  test("keeps an agent terminal's session, its finished process's exit code and a PTY gone without one", () => {
    expect(
      migrateTerminalState({
        active: "one",
        all: [
          { id: "one", title: "dev server", titleNumber: 1, agent: "ses_agent", exitCode: 0 },
          { id: "two", title: "tests", titleNumber: 2, agent: 7, exitCode: "1" },
          { id: "three", title: "watch", titleNumber: 3, agent: "ses_agent", gone: true },
          { id: "four", title: "logs", titleNumber: 4, gone: "yes" },
        ],
      }),
    ).toEqual({
      active: "one",
      all: [
        { id: "one", title: "dev server", titleNumber: 1, agent: "ses_agent", exitCode: 0 },
        { id: "two", title: "tests", titleNumber: 2 },
        { id: "three", title: "watch", titleNumber: 3, agent: "ses_agent", gone: true },
        { id: "four", title: "logs", titleNumber: 4 },
      ],
    })
  })
})

describe("a new terminal", () => {
  // A directory client whose server cannot start a terminal, as when node-pty has no build for this platform.
  const broken = {
    directory: "/repo",
    client: {
      pty: {
        create: () => Promise.reject(new Error("node-pty could not load its platform package")),
        list: () => Promise.resolve({ data: [] }),
      },
    },
    event: { on: () => () => undefined },
  } as unknown as DirectorySDK

  test("that the server cannot start is reported to the user, not only logged", async () => {
    toasts.length = 0
    const session = solid.createRoot(() => createWorkspaceTerminalSession(broken, "/repo-broken", ServerScope.local))
    expect(await session.new()).toBeUndefined()
    expect(session.all()).toEqual([])
    expect(toasts).toEqual([
      {
        variant: "error",
        title: "Could not open a terminal",
        description: "node-pty could not load its platform package",
      },
    ])
  })
})

describe("a terminal's screen, saved as the panel lets go of it", () => {
  test("goes to the server while its tab is open, and nowhere once the tab closed", async () => {
    const updates: unknown[] = []
    const sdk = {
      directory: "/repo",
      client: {
        pty: {
          create: () => Promise.resolve({ data: { id: "pty_1", title: "Terminal 1" } }),
          list: () => Promise.resolve({ data: [] }),
          remove: () => Promise.resolve({ data: true }),
          update: (input: unknown) => {
            updates.push(input)
            return Promise.resolve({ data: {} })
          },
        },
      },
      event: { on: () => () => undefined },
    } as unknown as DirectorySDK
    const session = solid.createRoot(() => createWorkspaceTerminalSession(sdk, "/repo-closed", ServerScope.local))
    expect(await session.new()).toBe("pty_1")
    const panel = session.bind()

    panel.update({ id: "pty_1", buffer: "$ ls", rows: 24, cols: 80 })
    expect(updates).toEqual([{ ptyID: "pty_1", title: undefined, size: { rows: 24, cols: 80 } }])
    expect(session.all()[0]?.buffer).toBe("$ ls")

    await session.close("pty_1")
    panel.update({ id: "pty_1", buffer: "$ exit", rows: 24, cols: 80 })
    expect(updates).toHaveLength(1)
    expect(session.all()).toEqual([])
  })
})

describe("a terminal started again", () => {
  test("takes its own tab, and none once that tab closed meanwhile", async () => {
    const started: PromiseWithResolvers<{ data: { id: string; title: string } }>[] = []
    const removed: string[] = []
    const sdk = {
      directory: "/repo",
      client: {
        pty: {
          create: () => {
            const next = Promise.withResolvers<{ data: { id: string; title: string } }>()
            started.push(next)
            return next.promise
          },
          list: () => Promise.resolve({ data: [] }),
          remove: (input: { ptyID: string }) => {
            removed.push(input.ptyID)
            return Promise.resolve({ data: true })
          },
        },
      },
      event: { on: () => () => undefined },
    } as unknown as DirectorySDK
    const answer = (id: string) => started.at(-1)!.resolve({ data: { id, title: id } })
    const session = solid.createRoot(() => createWorkspaceTerminalSession(sdk, "/repo-again", ServerScope.local))
    const ids = () => session.all().map((pty) => pty.id)
    for (const id of ["pty_1", "pty_2", "pty_3"]) {
      const opened = session.new()
      answer(id)
      await opened
    }

    // The tab before it closes: the new terminal still takes the place of the one it stands for.
    const second = session.clone("pty_2")
    await session.close("pty_1")
    answer("pty_4")
    await second
    expect(ids()).toEqual(["pty_4", "pty_3"])

    // Its own tab closes: the others keep theirs, and the new terminal does not run on unseen.
    const gone = session.clone("pty_4")
    await session.close("pty_4")
    answer("pty_5")
    await gone
    expect(ids()).toEqual(["pty_3"])
    expect(session.active()).toBe("pty_3")
    expect(removed).toEqual(["pty_1", "pty_4", "pty_5"])
  })
})
