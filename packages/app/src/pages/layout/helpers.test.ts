import { describe, expect, test } from "bun:test"
import {
  collectNewSessionDeepLinks,
  collectOpenProjectDeepLinks,
  deepLinkEvent,
  deepLinkSessions,
  drainPendingDeepLinks,
  parseDeepLink,
  parseNewSessionDeepLink,
  takeDeepLinks,
} from "./deep-links"
import { type Session } from "@vectordevai/sdk/v2/client"
import {
  VECTOR_ICON,
  getProjectAvatarSource,
  childSessionOnPath,
  closeHomeProject,
  displayName,
  effectiveWorkspaceOrder,
  errorMessage,
  hasProjectPermissions,
  homeProjectNavigation,
  homeProjectDirectories,
  homeSessionServerStatus,
  latestRootSession,
  roots,
  toggleHomeProjectSelection,
} from "./helpers"
import { pathKey } from "@/utils/path-key"
import { ServerConnection } from "@/context/server"

const serverKey = ServerConnection.Key.make

const session = (input: Partial<Session> & Pick<Session, "id" | "directory">) =>
  ({
    title: "",
    version: "v2",
    parentID: undefined,
    messageCount: 0,
    permissions: { session: {}, share: {} },
    time: { created: 0, updated: 0, archived: undefined },
    ...input,
  }) as Session

describe("layout deep links", () => {
  test("parses open-project deep links", () => {
    expect(parseDeepLink("vector://open-project?directory=/tmp/demo")).toBe("/tmp/demo")
  })

  test("ignores non-project deep links", () => {
    expect(parseDeepLink("vector://other?directory=/tmp/demo")).toBeUndefined()
    expect(parseDeepLink("https://example.com")).toBeUndefined()
  })

  test("ignores malformed deep links safely", () => {
    expect(() => parseDeepLink("vector://open-project/%E0%A4%A%")).not.toThrow()
    expect(parseDeepLink("vector://open-project/%E0%A4%A%")).toBeUndefined()
  })

  test("parses links when URL.canParse is unavailable", () => {
    const original = Object.getOwnPropertyDescriptor(URL, "canParse")
    Object.defineProperty(URL, "canParse", { configurable: true, value: undefined })
    try {
      expect(parseDeepLink("vector://open-project?directory=/tmp/demo")).toBe("/tmp/demo")
    } finally {
      if (original) Object.defineProperty(URL, "canParse", original)
      if (!original) Reflect.deleteProperty(URL, "canParse")
    }
  })

  test("ignores open-project deep links without directory", () => {
    expect(parseDeepLink("vector://open-project")).toBeUndefined()
    expect(parseDeepLink("vector://open-project?directory=")).toBeUndefined()
  })

  test("collects only valid open-project directories", () => {
    const result = collectOpenProjectDeepLinks([
      "vector://open-project?directory=/a",
      "vector://other?directory=/b",
      "vector://open-project?directory=/c",
    ])
    expect(result).toEqual(["/a", "/c"])
  })

  test("parses new-session deep links with optional prompt", () => {
    expect(parseNewSessionDeepLink("vector://new-session?directory=/tmp/demo")).toEqual({ directory: "/tmp/demo" })
    expect(parseNewSessionDeepLink("vector://new-session?directory=/tmp/demo&prompt=hello%20world")).toEqual({
      directory: "/tmp/demo",
      prompt: "hello world",
    })
  })

  test("ignores new-session deep links without directory", () => {
    expect(parseNewSessionDeepLink("vector://new-session")).toBeUndefined()
    expect(parseNewSessionDeepLink("vector://new-session?directory=")).toBeUndefined()
  })

  test("collects only valid new-session deep links", () => {
    const result = collectNewSessionDeepLinks([
      "vector://new-session?directory=/a",
      "vector://open-project?directory=/b",
      "vector://new-session?directory=/c&prompt=ship%20it",
    ])
    expect(result).toEqual([{ directory: "/a" }, { directory: "/c", prompt: "ship it" }])
  })

  test("drains global deep links once", () => {
    const target = {
      __VECTOR__: {
        deepLinks: ["vector://open-project?directory=/a"],
      },
    } as unknown as Window & { __VECTOR__?: { deepLinks?: string[] } }

    expect(drainPendingDeepLinks(target)).toEqual(["vector://open-project?directory=/a"])
    expect(drainPendingDeepLinks(target)).toEqual([])
  })

  // A desktop window: the renderer queues every link it gets in __VECTOR__.deepLinks, and announces a live one too.
  const desktopWindow = (queued: string[]) =>
    Object.assign(new EventTarget(), { __VECTOR__: { deepLinks: queued } }) as unknown as Window & {
      __VECTOR__: { deepLinks: string[] }
    }
  const send = (target: ReturnType<typeof desktopWindow>, urls: string[]) => {
    target.__VECTOR__.deepLinks = [...target.__VECTOR__.deepLinks, ...urls]
    target.dispatchEvent(new CustomEvent(deepLinkEvent, { detail: { urls } }))
  }

  test("a layout opens each queued or live link once and reports it handled", () => {
    const launch = "vector://new-session?directory=/work&prompt=ship%20it"
    const live = "vector://open-project?directory=/other"
    const later = "vector://open-project?directory=/later"
    const target = desktopWindow([launch])
    const handled: string[][] = []
    const opened: string[][] = []
    const take = () =>
      takeDeepLinks(target, {
        platform: { deepLinksHandled: (urls) => handled.push(urls) },
        server: { isLocal: () => true },
        open: (urls) => opened.push(urls),
      })

    const first = take()
    expect(opened).toEqual([[launch]])
    send(target, [live])
    expect(opened).toEqual([[launch], [live]])
    expect(handled).toEqual(opened)

    // A server switch remounts the layout: the remounted one opens only the link that came while none listened.
    first()
    send(target, [later])
    expect(opened).toHaveLength(2)
    const second = take()
    expect(opened).toEqual([[launch], [live], [later]])
    expect(handled).toEqual(opened)
    second()
  })

  test("a remote server's links are reported handled but not opened", () => {
    const link = "vector://open-project?directory=/work"
    const handled: string[][] = []
    const opened: string[][] = []
    takeDeepLinks(desktopWindow([link]), {
      platform: { deepLinksHandled: (urls) => handled.push(urls) },
      server: { isLocal: () => false },
      open: (urls) => opened.push(urls),
    })()
    expect(handled).toEqual([[link]])
    expect(opened).toEqual([])
  })

  test("the new layout opens each link in a new session of its project, in the order the links came", () => {
    expect(
      deepLinkSessions([
        "vector://new-session?directory=/work&prompt=ship%20it",
        "vector://settings",
        "vector://open-project?directory=/other",
      ]),
    ).toEqual([
      { directory: "/work", href: "/L3dvcms/session?prompt=ship%20it" },
      { directory: "/other", href: "/L290aGVy/session" },
    ])
  })

  // The new layout is always on and every route renders inside it, while the legacy shell mounts only to redirect an
  // old /:dir URL. So the new layout has to take the links, and the legacy shell must not take them as well.
  test("the new layout takes the desktop's links and the legacy shell leaves them to it", async () => {
    const [current, legacy] = await Promise.all(
      ["../layout-new.tsx", "../layout.tsx"].map((file) => Bun.file(new URL(file, import.meta.url)).text()),
    )
    expect(current).toMatch(/onMount\(\(\) =>\s*onCleanup\(\s*takeDeepLinks\(window, \{\s*platform,\s*server,/)
    expect(legacy).toMatch(
      /if \(settings\.general\.newLayoutDesigns\(\)\) return\s*onCleanup\(takeDeepLinks\(window, \{ platform, server,/,
    )
    expect(legacy).not.toContain("drainPendingDeepLinks(")
  })
})

describe("layout workspace helpers", () => {
  test("normalizes trailing slash in workspace key", () => {
    expect(String(pathKey("/tmp/demo///"))).toBe("/tmp/demo")
    expect(String(pathKey("C:\\tmp\\demo\\\\"))).toBe("C:/tmp/demo")
  })

  test("preserves posix and drive roots in workspace key", () => {
    expect(String(pathKey("/"))).toBe("/")
    expect(String(pathKey("///"))).toBe("/")
    expect(String(pathKey("C:\\"))).toBe("C:/")
    expect(String(pathKey("C://"))).toBe("C:/")
    expect(String(pathKey("C:///"))).toBe("C:/")
  })

  test("keeps local first while preserving known order", () => {
    const result = effectiveWorkspaceOrder("/root", ["/root", "/b", "/c"], ["/root", "/c", "/a", "/b"])
    expect(result).toEqual(["/root", "/c", "/b"])
  })

  test("finds the latest root session across workspaces", () => {
    const result = latestRootSession(
      [
        {
          path: { directory: "/root" },
          session: [session({ id: "root", directory: "/root", time: { created: 1, updated: 1, archived: undefined } })],
        },
        {
          path: { directory: "/workspace" },
          session: [
            session({
              id: "workspace",
              directory: "/workspace",
              time: { created: 2, updated: 2, archived: undefined },
            }),
          ],
        },
      ],
      120_000,
    )

    expect(result?.id).toBe("workspace")
  })

  test("detects project permissions with a filter", () => {
    const result = hasProjectPermissions(
      {
        root: [{ id: "perm-root" }, { id: "perm-hidden" }],
        child: [{ id: "perm-child" }],
      },
      (item) => item.id === "perm-child",
    )

    expect(result).toBe(true)
  })

  test("ignores project permissions filtered out", () => {
    const result = hasProjectPermissions(
      {
        root: [{ id: "perm-root" }],
      },
      () => false,
    )

    expect(result).toBe(false)
  })

  test("ignores archived and child sessions when finding latest root session", () => {
    const result = latestRootSession(
      [
        {
          path: { directory: "/workspace" },
          session: [
            session({
              id: "archived",
              directory: "/workspace",
              time: { created: 10, updated: 10, archived: 10 },
            }),
            session({
              id: "child",
              directory: "/workspace",
              parentID: "parent",
              time: { created: 20, updated: 20, archived: undefined },
            }),
            session({
              id: "root",
              directory: "/workspace",
              time: { created: 30, updated: 30, archived: undefined },
            }),
          ],
        },
      ],
      120_000,
    )

    expect(result?.id).toBe("root")
  })

  test("never offers a Vectorscope reviewer or a tool session as the latest root session", () => {
    const result = latestRootSession(
      [
        {
          path: { directory: "/workspace" },
          session: [
            session({ id: "task", directory: "/workspace", time: { created: 10, updated: 10, archived: undefined } }),
            session({
              id: "review",
              directory: "/workspace",
              title: "Vectorscope review · #7 · security",
              time: { created: 20, updated: 20, archived: undefined },
            }),
            session({
              id: "planner",
              directory: "/workspace",
              title: "Vector Tool · Browser Agent Planner",
              time: { created: 30, updated: 30, archived: undefined },
            }),
          ],
        },
      ],
      120_000,
    )

    expect(result?.id).toBe("task")
  })

  test("lists the user's sessions, parallel agents and teams but none of Vector's helpers", () => {
    const store = {
      path: { directory: "/workspace" },
      session: [
        session({ id: "own", directory: "/workspace", title: "Fix the login flow" }),
        session({
          id: "parallel",
          directory: "/workspace",
          title: "Agent 2",
          metadata: { vector: { kind: "parallel-agent", workspaceId: "w1" } },
        }),
        // A team member is a parallel agent the team runs.
        session({
          id: "team",
          directory: "/workspace",
          title: "Payments team · reviewer",
          metadata: { vector: { kind: "parallel-agent", workspaceId: "w2" } },
        }),
        session({ id: "review", directory: "/workspace", title: "#7 review", internal: "vectorscope.review" }),
        session({
          id: "autocomplete",
          directory: "/workspace",
          title: "Autocomplete",
          internal: "codespace.autocomplete",
        }),
        // Helpers an engine created before it could mark them.
        session({ id: "legacy-tool", directory: "/workspace", title: "Vector Tool · Inline file edit" }),
        session({ id: "legacy-review", directory: "/workspace", title: "Vectorscope review · #7 · security" }),
      ],
    }
    expect(roots(store).map((item) => item.id)).toEqual(["own", "parallel", "team"])
    expect(latestRootSession([store], 120_000)?.id).not.toBe("review")
  })

  test("finds the direct child on the active session path", () => {
    const list = [
      session({ id: "root", directory: "/workspace" }),
      session({ id: "child", directory: "/workspace", parentID: "root" }),
      session({ id: "leaf", directory: "/workspace", parentID: "child" }),
    ]

    expect(childSessionOnPath(list, "root", "leaf")?.id).toBe("child")
    expect(childSessionOnPath(list, "child", "leaf")?.id).toBe("leaf")
    expect(childSessionOnPath(list, "root", "root")).toBeUndefined()
    expect(childSessionOnPath(list, "root", "other")).toBeUndefined()
  })

  test("formats fallback project display name", () => {
    expect(displayName({ worktree: "/tmp/app" })).toBe("app")
    expect(displayName({ worktree: "/tmp/app", name: "My App" })).toBe("My App")
    expect(displayName({ worktree: "/" })).toBe("/")
  })

  test("scopes home project selection by server", () => {
    expect(
      toggleHomeProjectSelection(undefined, serverKey("https://debian.example"), "/home/luke/repos/amazon"),
    ).toEqual({
      server: serverKey("https://debian.example"),
      directory: "/home/luke/repos/amazon",
    })
    expect(
      toggleHomeProjectSelection(
        { server: serverKey("https://windows.example"), directory: "/home/luke/repos/amazon" },
        serverKey("https://debian.example"),
        "/home/luke/repos/amazon",
      ),
    ).toEqual({ server: serverKey("https://debian.example"), directory: "/home/luke/repos/amazon" })
    expect(
      toggleHomeProjectSelection(
        { server: serverKey("https://debian.example"), directory: "/home/luke/repos/amazon" },
        serverKey("https://debian.example"),
        "/home/luke/repos/amazon",
      ),
    ).toEqual({ server: serverKey("https://debian.example") })
  })

  test("closes a home project through its server context", () => {
    const closed: string[] = []

    expect(
      closeHomeProject(
        { server: serverKey("https://windows.example"), directory: "/shared" },
        serverKey("https://debian.example"),
        { close: (directory) => closed.push(directory) },
        "/shared",
      ),
    ).toEqual({ server: serverKey("https://windows.example"), directory: "/shared" })
    expect(closed).toEqual(["/shared"])
    expect(
      closeHomeProject(
        { server: serverKey("https://debian.example"), directory: "/shared" },
        serverKey("https://debian.example"),
        { close: (directory) => closed.push(directory) },
        "/shared",
      ),
    ).toEqual({ server: serverKey("https://debian.example") })
  })

  test("defers home project navigation until its server is active", () => {
    expect(
      homeProjectNavigation(serverKey("sidecar"), serverKey("https://debian.example"), "/YW1hem9u/session"),
    ).toEqual({
      server: serverKey("https://debian.example"),
      href: "/YW1hem9u/session",
    })
    expect(
      homeProjectNavigation(
        serverKey("https://debian.example"),
        serverKey("https://debian.example"),
        "/YW1hem9u/session",
      ),
    ).toEqual({
      href: "/YW1hem9u/session",
    })
  })

  test("preserves picker order when adding multiple projects", () => {
    expect(homeProjectDirectories(["/first", "/second"])).toEqual(["/first", "/second"])
    expect(homeProjectDirectories("/only")).toEqual(["/only"])
    expect(homeProjectDirectories(null)).toEqual([])
  })

  test("hides status derived from an inactive server", () => {
    let reads = 0
    const status = () => {
      reads++
      return { working: true, tint: "red" }
    }
    expect(homeSessionServerStatus(false, status)).toEqual({
      working: false,
      tint: undefined,
    })
    expect(reads).toBe(0)
    expect(homeSessionServerStatus(true, status)).toEqual({
      working: true,
      tint: "red",
    })
    expect(reads).toBe(1)
  })

  test("extracts api error message and fallback", () => {
    expect(errorMessage({ data: { message: "boom" } }, "fallback")).toBe("boom")
    expect(errorMessage(new Error("broken"), "fallback")).toBe("broken")
    expect(errorMessage("unknown", "fallback")).toBe("fallback")
  })
})

describe("getProjectAvatarSource", () => {
  test("shows Vector's own repository with the icon bundled with the app, so it reaches no server", () => {
    expect(getProjectAvatarSource("4b0ea68d7af9a6031a7ffda7ad66e0cb83315750")).toBe(VECTOR_ICON)
    expect(VECTOR_ICON.startsWith("/")).toBe(true)
    expect(getProjectAvatarSource("other", { url: "https://example.com/icon.png" })).toBe(
      "https://example.com/icon.png",
    )
  })
})
