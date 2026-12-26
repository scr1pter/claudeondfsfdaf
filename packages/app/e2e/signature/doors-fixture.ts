// Stand-in places, overlays, Settings pages, panes and feeds for doors.spec.ts, so the real openers can be followed to
// a new screen before that screen is built. They are added to the redesign's registries (signature/registry/load.glob.ts)
// only in a browser test: page.route rewrites the module on the dev server, e2e/vite.config.ts rewrites it in the test
// build. A page gets them only when it names them in localStorage, so every other spec sees the app as it ships.
import type { Page } from "@playwright/test"

const KEY = "vector.e2e.doors"

export type DoorFixtures = {
  places?: string[]
  overlays?: string[]
  settings?: string[]
  /** Settings pages to leave out, as if nobody had built them. */
  unbuilt?: string[]
  panes?: string[]
  toast?: boolean
  /** Doors ("page:general") that fail: as they are first drawn, or on a later update, at the event "vector-e2e-break". */
  broken?: Record<string, "draw" | "update">
  runs?: { total: number; running: number }
  /** An update waiting to be installed: a web build has no updater. The agents a restart stops are the app's own count. */
  update?: string
}

/** The module with each registry's list extended by the page's stand-ins. */
export function withDoorFixtures(
  code: string,
  from = { toast: "@vectordevai/ui/signature/recipes/toast", facts: "../data/sidebar-facts", solid: "solid-js" },
) {
  return `import { showVxsToast } from "${from.toast}"
import { provideSidebarFacts } from "${from.facts}"
import { createMemo, createSignal } from "${from.solid}"
${code.replaceAll("fromModules(", "withFixtures(")}
function withFixtures(kind, modules) {
  const wanted = JSON.parse(globalThis.localStorage?.getItem("${KEY}") ?? "{}")
  if (wanted.toast) globalThis.showVxsToast = showVxsToast
  // globalThis.mended, set by the test, ends every failure.
  const fail = (door) => {
    if (!globalThis.mended) throw new Error("broken " + door)
    return ""
  }
  const box = (door) => (props) => {
    if (wanted.broken?.[door] === "draw") fail(door)
    const node = document.createElement("div")
    node.dataset.door = door
    node.dataset.rest = props?.rest ?? ""
    node.dataset.props = JSON.stringify(Object.keys(props ?? {}))
    node.textContent = door
    if (wanted.broken?.[door] !== "update") return node
    const [hit, setHit] = createSignal(false)
    addEventListener("vector-e2e-break", () => setHit(true), { once: true })
    return [node, createMemo(() => hit() && fail(door))]
  }
  const made = {
    place: (wanted.places ?? []).map((id) => ({
      id,
      title: "vxs.sidebar.verb.more",
      glyph: "globe",
      sidebarSelect: "none",
      header: "none",
      // The real Settings has the whole window; its stand-in only where that matters.
      cover: id === "settings" && wanted.broken ? "window" : undefined,
      component: box("place:" + id),
    })),
    overlay: (wanted.overlays ?? []).map((id) => ({ id, component: box("overlay:" + id) })),
    "settings page": (wanted.settings ?? []).map((id) => ({
      id,
      label: "vxs.sidebar.verb.more",
      group: "vxs.sidebar.verb.more",
      order: 1,
      glyph: "globe",
      component: box("page:" + id),
      search: [],
    })),
    panel: (wanted.panes ?? []).map((id, index) => ({
      id,
      label: "vxs.sidebar.verb.more",
      glyph: "globe",
      order: 30 + index,
      badge: () => ({ text: "2/5", dot: true, label: "2 of 5 steps" }),
      onCommand: (_ctx, source) => (document.documentElement.dataset.paneCommand = source ?? "code"),
      canOpen: (ctx) => !!ctx.session,
      render: () => box("pane:" + id)(),
    })),
    feed: wanted.places || wanted.runs || wanted.update ? [{ id: "e2e", run: (ctx) => {
      document.documentElement.dataset.feed = "ran"
      if (wanted.update) ctx.bridge.update.pending = () => ({ version: wanted.update, installing: false })
      if (wanted.runs) provideSidebarFacts(() => ({ runs: wanted.runs }))
    } }] : [],
  }
  // A stand-in takes the place of the real screen with its id; the app itself still refuses two of one id.
  const fakes = made[kind] ?? []
  const left = kind === "settings page" ? (wanted.unbuilt ?? []) : []
  const real = fromModules(kind, modules).filter((def) => !left.includes(def.id) && !fakes.some((fake) => fake.id === def.id))
  return [...real, ...fakes]
}
`
}

/** Call before page.goto. */
export async function installDoorFixtures(page: Page, fixtures: DoorFixtures) {
  await page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [KEY, JSON.stringify(fixtures)])
  // The dev server only: the test build's modules are bundled, and already rewritten.
  await page.route(/\/signature\/registry\/load\.glob\.ts(\?.*)?$/, async (route) => {
    // The dev server closes a connection it did not use for five seconds. One used again in that moment breaks: ask again.
    const response = await route.fetch({ maxRetries: 3 })
    const code = await response.text()
    // A dev server with e2e/vite.config.ts has rewritten it as well.
    if (code.includes("function withFixtures(")) return route.fulfill({ response, body: code })
    // The dev server has already resolved the imports, and adds a time to the address of an edited module: the
    // addresses are taken from modules of the app that have them, or a second copy of the module would load.
    const address = async (module: string, name: string) => {
      const source = await route.fetch({ url: new URL(module, route.request().url()).href, maxRetries: 3 })
      const found = new RegExp(`from "([^"]*/${name}\\.[jt]sx?[^"]*)"`).exec(await source.text())?.[1]
      if (!found) throw new Error(`${module} does not import ${name}`)
      return found
    }
    const from = {
      toast: await address("/src/signature/frame/frame-root.tsx", "recipes/toast"),
      facts: await address("/src/signature/more/coordinated-runs.more.ts", "data/sidebar-facts"),
      solid: await address("/src/signature/frame/frame-root.tsx", "solid-js"),
    }
    await route.fulfill({ response, body: withDoorFixtures(code, from) })
  })
}
