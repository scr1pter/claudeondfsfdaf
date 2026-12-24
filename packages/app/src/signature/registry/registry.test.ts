// Pure tests for the Signature registries and frame helpers (U07). Run: bun test src/signature/registry/registry.test.ts
import { describe, expect, test } from "bun:test"
import frameCommands from "../commands/frame.command"
import { cycleTarget, type NavTarget } from "../frame/nav-order"
import { movePin, parsePinKey, pinKey, withPin, withoutPin } from "../frame/pinned-store"
import {
  carriedWidth,
  clampSidebarWidth,
  headerPaddingLeft,
  migratedWidth,
  SIDEBAR_EXPANDED,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  sidebarColumnWidth,
  toggledSidebar,
} from "../frame/sidebar-store"
import { signature } from "../i18n"
import { assertId, byOrder, collect, fromModules } from "./common"
import {
  createCommandRegistry,
  defineCommand,
  keybindClashes,
  normalizeKeybind,
  slashGroups,
  toCommandOptions,
} from "./commands"
import type { FrameContext } from "./context"
import { createMoreRegistry, defineMoreRow, moreMenu } from "./more"
import { closeOverlay, createOverlayRegistry, defineOverlay, openOverlay } from "./overlays"
import { createPanelRegistry, definePanel, LEGACY_PANEL_IDS } from "./panels"
import { createPlaceRegistry, definePlace, parsePlacePath, placeHref } from "./places"
import { createSettingsPageRegistry, defineSettingsPage, searchSettings, settingsNav } from "./settings-pages"

const Nothing = () => null

function context(patch: Partial<FrameContext> = {}): FrameContext & { calls: string[] } {
  const calls: string[] = []
  let mode: "expanded" | "rail" | "hidden" = "expanded"
  let on = false
  return {
    calls,
    navigate: (href) => calls.push(`navigate ${href}`),
    openPlace: (id, rest) => calls.push(`place ${id} ${rest ?? ""}`.trim()),
    openPanel: (id) => calls.push(`panel ${id}`) > 0,
    trigger: (id) => calls.push(`trigger ${id}`),
    has: () => true,
    sidebar: { mode: () => mode, setMode: (next) => (mode = next), toggle: () => calls.push("toggle") },
    overlays: { open: (id) => calls.push(`open ${id}`), close: (id) => calls.push(`close ${id}`) },
    bridge: {
      workspaceMode: () => "agent",
      open: new Proxy({}, { get: (_, name) => () => calls.push(`bridge ${String(name)}`) }),
    } as unknown as FrameContext["bridge"],
    platform: { desktop: true, os: "macos", channel: "dev" },
    signature: { on: () => on, set: (value) => ((on = value), calls.push(`signature ${value}`)) },
    requestLive: () => calls.push("live"),
    cycle: (kind, direction) => calls.push(`cycle ${kind} ${direction}`),
    pathname: () => "/",
    t: (key) => `t:${key}`,
    ...patch,
  }
}

describe("common", () => {
  test("ids are lower-case kebab or dotted", () => {
    expect(() => assertId("x", "session.new")).not.toThrow()
    expect(() => assertId("x", "more-view")).not.toThrow()
    for (const bad of ["", "Session", "a b", "-a", "a-", "a..b", "1a"]) expect(() => assertId("x", bad)).toThrow()
  })

  test("order first, missing order last, then id", () => {
    const sorted = byOrder([{ id: "c" }, { id: "b", order: 2 }, { id: "a" }, { id: "d", order: 1 }])
    expect(sorted.map((item) => item.id)).toEqual(["d", "b", "a", "c"])
  })

  test("collect throws on a duplicate id", () => {
    expect(() => collect("x", [{ id: "a" }, { id: "a" }])).toThrow(/defined twice/)
  })

  test("fromModules reads default exports, single or lists, in path order", () => {
    const got = fromModules("x", {
      "./b.ts": { default: [{ id: "b1" }, { id: "b2" }] },
      "./a.ts": { default: { id: "a" } },
    })
    expect(got.map((item) => item.id)).toEqual(["a", "b1", "b2"])
    expect(() => fromModules("x", { "./c.ts": {} })).toThrow(/c\.ts has no default export/)
  })
})

describe("places", () => {
  const registry = createPlaceRegistry([
    definePlace({
      id: "settings",
      title: "vxs.frame.newSession",
      glyph: "gear",
      component: Nothing,
      sidebarSelect: "more",
      header: "route",
      order: 2,
    }),
    definePlace({
      id: "oncall",
      title: "vxs.frame.newSession",
      glyph: "oncall",
      component: Nothing,
      sidebarSelect: "verb",
      header: "none",
      order: 1,
    }),
  ])

  test("hrefs and parsing round-trip", () => {
    expect(placeHref("settings")).toBe("/place/settings")
    expect(placeHref("settings", "/models/codium")).toBe("/place/settings/models/codium")
    expect(parsePlacePath("/place/settings/models/codium")).toEqual({ id: "settings", rest: "models/codium" })
    expect(parsePlacePath("/place/oncall")).toEqual({ id: "oncall", rest: "" })
    expect(parsePlacePath("/server/x/session/y")).toBeUndefined()
    // A broken address is that of no place; it never throws while the window is drawn.
    expect(parsePlacePath("/place/%E0%A4%A")).toEqual({ id: "", rest: "" })
  })

  test("list, lookup, selection groups and matching", () => {
    expect(registry.list().map((place) => place.id)).toEqual(["oncall", "settings"])
    expect(registry.selectable("verb").map((place) => place.id)).toEqual(["oncall"])
    expect(registry.match("/place/settings/x")?.id).toBe("settings")
    expect(registry.match("/place/nope")).toBeUndefined()
  })
})

describe("panels", () => {
  const registry = createPanelRegistry([
    definePanel({
      id: "review",
      label: "vxs.frame.newSession",
      glyph: "review",
      order: 2,
      canOpen: () => true,
      render: Nothing,
    }),
    definePanel({
      id: "preview",
      label: "vxs.frame.newSession",
      glyph: "globe",
      order: 1,
      canOpen: (ctx) => !!ctx.session,
      render: Nothing,
    }),
  ])

  test("today's ids are kept", () => {
    expect(LEGACY_PANEL_IDS).toEqual(["context", "review", "codespace", "preview", "sources"])
  })

  test("openable follows canOpen, in order; tabs map to panels by id prefix", () => {
    expect(registry.openable(context()).map((panel) => panel.id)).toEqual(["review"])
    expect(registry.openable({ ...context(), session: { id: "s", directory: "/d" } }).map((panel) => panel.id)).toEqual(
      ["preview", "review"],
    )
    expect(registry.forTab("review:src/a.ts")?.id).toBe("review")
    expect(registry.forTab("gone")).toBeUndefined()
  })
})

describe("more rows", () => {
  const row = (id: string, order: number, visible = true, sepBefore = false) =>
    defineMoreRow({
      id,
      label: "vxs.frame.newSession",
      glyph: "more",
      order,
      sepBefore,
      visible: () => visible,
      open: () => {},
    })

  test("separators only sit between visible rows", () => {
    const menu = moreMenu(
      [row("a", 1, true, true), row("b", 2, false), row("c", 3, true, true), row("d", 4, false, true)],
      context(),
    )
    expect(menu.map((entry) => (entry.type === "row" ? entry.row.id : "|"))).toEqual(["a", "|", "c"])
  })

  test("a separator before a hidden row carries to the next visible one", () => {
    const menu = createMoreRegistry([row("a", 1), row("b", 2, false, true), row("c", 3)]).menu(context())
    expect(menu.map((entry) => (entry.type === "row" ? entry.row.id : "|"))).toEqual(["a", "|", "c"])
  })
})

describe("commands", () => {
  test("keybinds normalise modifiers and case", () => {
    expect(normalizeKeybind("shift+mod+E")).toEqual(["mod+shift+e"])
    expect(normalizeKeybind("mod+k, mod+p")).toEqual(["mod+k", "mod+p"])
  })

  test("a registry with two commands on the same keys throws", () => {
    const a = defineCommand({
      id: "a",
      title: "vxs.frame.newSession",
      group: "vxs.frame.group.general",
      keybind: "mod+b",
      run: () => {},
    })
    const b = defineCommand({
      id: "b",
      title: "vxs.frame.newSession",
      group: "vxs.frame.group.general",
      keybind: "MOD+B",
      run: () => {},
    })
    expect(keybindClashes([a, b])).toEqual([["mod+b", ["a", "b"]]])
    expect(() => createCommandRegistry([a, b])).toThrow(/bound twice/)
  })

  test("options translate, hide, disable and run with the context", () => {
    const ctx = context()
    const [run, hidden] = toCommandOptions(
      [
        defineCommand({
          id: "x.run",
          title: "vxs.frame.newSession",
          group: "vxs.frame.group.general",
          slash: { group: "vxs.frame.group.general", hint: "vxs.frame.back" },
          run: (c) => c.trigger("x"),
        }),
        defineCommand({
          id: "x.hidden",
          title: "vxs.frame.back",
          group: "vxs.frame.group.general",
          palette: false,
          when: () => false,
          run: () => {},
        }),
      ],
      ctx,
    )
    expect(run).toMatchObject({
      id: "x.run",
      title: "t:vxs.frame.newSession",
      category: "t:vxs.frame.group.general",
      slash: "run",
      hidden: false,
      disabled: false,
    })
    expect(hidden).toMatchObject({ hidden: true, disabled: true })
    run!.onSelect?.("palette")
    expect(ctx.calls).toEqual(["trigger x"])
  })

  test("slash groups keep enabled commands only, grouped in order", () => {
    const def = (id: string, group: "vxs.frame.group.general" | "vxs.frame.group.navigation", enabled = true) =>
      defineCommand({
        id,
        title: "vxs.frame.newSession",
        group,
        slash: { group, hint: "vxs.frame.back" },
        when: () => enabled,
        run: () => {},
      })
    const groups = slashGroups(
      [
        def("a.one", "vxs.frame.group.general"),
        def("b.two", "vxs.frame.group.navigation"),
        def("c.three", "vxs.frame.group.general", false),
      ],
      context(),
    )
    expect(groups.map((group) => [group.group, group.rows.map((row) => row.name)])).toEqual([
      ["vxs.frame.group.general", ["one"]],
      ["vxs.frame.group.navigation", ["two"]],
    ])
  })

  test("frame commands: ids, keys (B12), no clashes, copy exists", () => {
    const registry = createCommandRegistry(frameCommands)
    const keys = Object.fromEntries(registry.list().map((def) => [def.id, def.keybind]))
    expect(keys).toMatchObject({
      "sidebar.toggle": "mod+b",
      "session.new": "mod+n",
      "workspace.mode.toggle": "mod+shift+e",
      "live.open": "mod+shift+l",
    })
    for (const id of [
      "session.previous",
      "session.next",
      "project.previous",
      "project.next",
      "vector.signature.toggle",
    ])
      expect(registry.get(id)).toBeDefined()
    expect(
      registry
        .overrides()
        .map((def) => def.id)
        .sort(),
    ).toEqual([
      "live.open",
      "project.next",
      "project.previous",
      "session.new",
      "session.next",
      "session.previous",
      "sidebar.toggle",
      "workspace.mode.toggle",
    ])
    for (const def of registry.list()) {
      expect(signature[def.title]).toBeString()
      expect(signature[def.group]).toBeString()
    }
  })

  test("frame commands call the frame", () => {
    const ctx = context()
    const registry = createCommandRegistry(frameCommands)
    for (const id of [
      "sidebar.toggle",
      "session.new",
      "session.next",
      "project.previous",
      "workspace.mode.toggle",
      "live.open",
      "vector.signature.toggle",
    ])
      registry.get(id)!.run(ctx)
    expect(ctx.calls).toEqual([
      "toggle",
      "bridge newSession",
      "cycle session 1",
      "cycle project -1",
      "bridge codeEditor",
      "live",
      "signature true",
    ])
  })

  test("the dev toggle is off in prod", () => {
    const def = createCommandRegistry(frameCommands).get("vector.signature.toggle")!
    expect(def.when!(context({ platform: { desktop: true, channel: "prod" } }))).toBe(false)
    expect(def.when!(context())).toBe(true)
  })
})

describe("settings pages", () => {
  const page = (
    id: string,
    group: "vxs.frame.group.general" | "vxs.frame.group.navigation",
    order: number,
    keywords: string[],
  ) =>
    defineSettingsPage({
      id,
      label: "vxs.frame.newSession",
      group,
      order,
      glyph: "gear",
      component: Nothing,
      search: [{ section: "vxs.frame.back", keywords }],
    })
  const pages = [
    page("general", "vxs.frame.group.general", 1, ["theme", "language"]),
    page("keys", "vxs.frame.group.navigation", 2, ["shortcuts"]),
    page("models", "vxs.frame.group.general", 3, ["codium"]),
  ]

  test("nav groups keep page order", () => {
    const nav = settingsNav(createSettingsPageRegistry(pages).list())
    expect(nav.map((group) => [group.group, group.pages.map((p) => p.id)])).toEqual([
      ["vxs.frame.group.general", ["general", "models"]],
      ["vxs.frame.group.navigation", ["keys"]],
    ])
  })

  test("search matches word starts across label, section and keywords", () => {
    const t = (key: string) => (key === "vxs.frame.back" ? "Appearance" : "Page")
    expect(searchSettings(pages, "short", t).map((hit) => hit.page)).toEqual(["keys"])
    expect(searchSettings(pages, "appear cod", t).map((hit) => hit.page)).toEqual(["models"])
    expect(searchSettings(pages, "ortcut", t)).toEqual([])
    expect(searchSettings(pages, "  ", t)).toEqual([])
  })
})

describe("overlays", () => {
  const registry = createOverlayRegistry([
    defineOverlay({ id: "palette", component: Nothing }),
    defineOverlay({ id: "help", component: Nothing }),
    defineOverlay({ id: "toast-ish", component: Nothing, exclusive: false }),
  ])

  test("exclusive overlays replace each other; others stack", () => {
    let stack = openOverlay([], "toast-ish", {}, registry.isExclusive)
    stack = openOverlay(stack, "palette", { q: "a" }, registry.isExclusive)
    stack = openOverlay(stack, "help", {}, registry.isExclusive)
    expect(stack.map((item) => item.id)).toEqual(["toast-ish", "help"])
    stack = openOverlay(stack, "toast-ish", { n: 2 }, registry.isExclusive)
    expect(stack).toEqual([
      { id: "help", props: {} },
      { id: "toast-ish", props: { n: 2 } },
    ])
    expect(closeOverlay(stack).map((item) => item.id)).toEqual(["help"])
    expect(closeOverlay(stack, "help").map((item) => item.id)).toEqual(["toast-ish"])
  })
})

describe("frame helpers", () => {
  test("columns: 383 / 52 / 0, header padding 20 / 26 / 78", () => {
    expect(sidebarColumnWidth({ mode: "expanded", width: SIDEBAR_EXPANDED })).toBe(383)
    expect(sidebarColumnWidth({ mode: "rail", width: 400 })).toBe(52)
    expect(sidebarColumnWidth({ mode: "hidden", width: 400 })).toBe(0)
    expect(sidebarColumnWidth({ mode: "expanded", width: 9999 })).toBe(SIDEBAR_MAX)
    expect(clampSidebarWidth(10)).toBe(SIDEBAR_MIN)
    expect(clampSidebarWidth(Number.NaN)).toBe(383)
    expect([headerPaddingLeft("expanded"), headerPaddingLeft("rail"), headerPaddingLeft("hidden")]).toEqual([
      "20px",
      "max(20px, calc(78px / var(--vxs-lights-zoom, 1) - 52px))",
      "calc(78px / var(--vxs-lights-zoom, 1))",
    ])
  })

  test("⌘B returns to the last collapsed mode", () => {
    expect(toggledSidebar({ mode: "expanded", collapsed: "hidden" })).toEqual({ mode: "hidden", collapsed: "hidden" })
    expect(toggledSidebar({ mode: "rail", collapsed: "hidden" })).toEqual({ mode: "expanded", collapsed: "rail" })
    expect(toggledSidebar({ mode: "expanded", collapsed: "rail" })).toEqual({ mode: "rail", collapsed: "rail" })
  })

  test("the old width migrates once, except its untouched default", () => {
    expect(migratedWidth(null)).toBeUndefined()
    expect(migratedWidth("320")).toBeUndefined()
    expect(migratedWidth("abc")).toBeUndefined()
    expect(migratedWidth("300")).toBe(300)
    expect(migratedWidth("900")).toBe(SIDEBAR_MAX)
  })

  test("a chosen width is kept; the former start width, 264, was not a choice and becomes the new one", () => {
    expect(carriedWidth(SIDEBAR_EXPANDED, null)).toBe(SIDEBAR_EXPANDED)
    expect(carriedWidth(264, null)).toBe(SIDEBAR_EXPANDED)
    expect(carriedWidth(264, "320")).toBe(SIDEBAR_EXPANDED)
    expect(carriedWidth(300, null)).toBe(300)
    expect(carriedWidth(264, "300")).toBe(300)
    // Dragged to in the old frame, where nothing starts at 264.
    expect(carriedWidth(SIDEBAR_EXPANDED, "264")).toBe(264)
  })

  test("pins: newest first, no doubles, move and parse", () => {
    const a = pinKey("http://localhost:4096", "ses_a")
    const b = pinKey("local", "ses_b")
    expect(parsePinKey(a)).toEqual({ server: "http://localhost:4096", session: "ses_a" })
    expect(parsePinKey("nope")).toBeUndefined()
    let keys = withPin(withPin([], a), b)
    expect(keys).toEqual([b, a])
    expect(withPin(keys, a)).toEqual([b, a])
    keys = movePin(keys, b, 5)
    expect(keys).toEqual([a, b])
    expect(withoutPin(keys, a)).toEqual([b])
  })

  test("previous and next wrap around the active row", () => {
    const list: NavTarget[] = ["a", "b", "c"].map((key) => ({ key, href: `/${key}`, active: key === "a" }))
    expect(cycleTarget(list, -1)?.key).toBe("c")
    expect(cycleTarget(list, 1)?.key).toBe("b")
    expect(
      cycleTarget(
        list.map((item) => ({ ...item, active: false })),
        -1,
      )?.key,
    ).toBe("c")
    expect(cycleTarget([], 1)).toBeUndefined()
  })
})
