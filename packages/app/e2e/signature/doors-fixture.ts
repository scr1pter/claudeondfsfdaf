// Stand-in places, overlays, Settings pages, panes and feeds for doors.spec.ts, so the real openers can be followed to
// a new screen before that screen is built. They are added to the redesign's registries (signature/registry/load.glob.ts)
// only in a browser test: page.route rewrites the module on the dev server, e2e/vite.config.ts rewrites it in the test
// build. A page gets them only when it names them in localStorage, so every other spec sees the app as it ships.
import type { Page } from "@playwright/test"

const KEY = "vector.e2e.doors"

export type DoorFixtures = { places?: string[]; overlays?: string[]; settings?: string[]; panes?: string[]; toast?: boolean }

/** The module with each registry's list extended by the page's stand-ins. */
export function withDoorFixtures(code: string, toast = "@vectordevai/ui/signature/recipes/toast") {
  return `import { showVxsToast } from "${toast}"
${code.replaceAll("fromModules(", "withFixtures(")}
function withFixtures(kind, modules) {
  const wanted = JSON.parse(globalThis.localStorage?.getItem("${KEY}") ?? "{}")
  if (wanted.toast) globalThis.showVxsToast = showVxsToast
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
      label: "vxs.sidebar.verb.more",
      glyph: "globe",
      order: 30 + index,
      badge: () => ({ text: "2/5", dot: true, label: "2 of 5 steps" }),
      onCommand: (_ctx, source) => (document.documentElement.dataset.paneCommand = source ?? "code"),
      canOpen: (ctx) => !!ctx.session,
      render: () => box("pane:" + id)(),
    })),
    feed: wanted.places ? [{ id: "e2e", run: () => { document.documentElement.dataset.feed = "ran" } }] : [],
  }
  // A stand-in takes the place of a real file with its id, so these tests stay the same as screens are built.
  const standIns = made[kind] ?? []
  const taken = new Set(standIns.map((item) => item.id))
  return [...fromModules(kind, modules).filter((item) => !taken.has(item.id)), ...standIns]
}
`
}

/** Call before page.goto. */
export async function installDoorFixtures(page: Page, fixtures: DoorFixtures) {
  await page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [KEY, JSON.stringify(fixtures)])
  // The dev server only: the test build's modules are bundled, and already rewritten.
  await page.route(/\/signature\/registry\/load\.glob\.ts(\?.*)?$/, async (route) => {
    const response = await route.fetch()
    // The dev server has already resolved the imports, so the toast's address is taken from a module that has it.
    const frame = await route.fetch({ url: new URL("/src/signature/frame/frame-root.tsx", route.request().url()).href })
    const toast = /from "([^"]*\/recipes\/toast\.tsx[^"]*)"/.exec(await frame.text())?.[1]
    await route.fulfill({ response, body: withDoorFixtures(await response.text(), toast) })
  })
}
