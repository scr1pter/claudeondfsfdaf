// Stand-in places, overlays, Settings pages, panes and feeds for doors.spec.ts, so the real openers can be followed to
// a new screen before that screen is built. They are added to the redesign's registries (signature/registry/load.glob.ts)
// only in a browser test: page.route rewrites the module on the dev server, e2e/vite.config.ts rewrites it in the test
// build. A page gets them only when it names them in localStorage, so every other spec sees the app as it ships.
import type { Page } from "@playwright/test"

const KEY = "vector.e2e.doors"

export type DoorFixtures = { places?: string[]; overlays?: string[]; settings?: string[]; panes?: string[] }

/** The module with each registry's list extended by the page's stand-ins. */
export function withDoorFixtures(code: string) {
  return `${code.replaceAll("fromModules(", "withFixtures(")}
function withFixtures(kind, modules) {
  const wanted = JSON.parse(globalThis.localStorage?.getItem("${KEY}") ?? "{}")
  const box = (door) => (props) => {
    const node = document.createElement("div")
    node.dataset.door = door
    node.dataset.rest = props?.rest ?? ""
    node.dataset.props = JSON.stringify(Object.keys(props ?? {}))
    node.textContent = door
    return node
  }
  const made = {
    place: (wanted.places ?? []).map((id) => ({
      id,
      title: "vxs.sidebar.verb.more",
      glyph: "globe",
      sidebarSelect: "none",
      header: "none",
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
      label: "vxs.sidebar.verb.oncall",
      glyph: "globe",
      order: 30 + index,
      badge: () => ({ text: "2/5", dot: true, label: "2 of 5 steps" }),
      onCommand: (_ctx, source) => (document.documentElement.dataset.paneCommand = source ?? "code"),
      canOpen: (ctx) => !!ctx.session,
      render: () => box("pane:" + id)(),
    })),
    feed: wanted.places ? [{ id: "e2e", run: () => { document.documentElement.dataset.feed = "ran" } }] : [],
  }
  return [...fromModules(kind, modules), ...(made[kind] ?? [])]
}
`
}

/** Call before page.goto. */
export async function installDoorFixtures(page: Page, fixtures: DoorFixtures) {
  await page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [KEY, JSON.stringify(fixtures)])
  // The dev server only: the test build's modules are bundled, and already rewritten.
  await page.route(/\/signature\/registry\/load\.glob\.ts(\?.*)?$/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: withDoorFixtures(await response.text()) })
  })
}
