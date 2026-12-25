// Compares the packed app with the dev server, surface by surface. The packer puts the style files in another order than
// the dev server does, so a rule that wins only by its place can win in one and lose in the other. Every element that is
// on screen must have the same computed styles (stacking, place, size, colour) in both.
//
//   VITE_VECTOR_SERVER_HOST=127.0.0.1 VITE_VECTOR_SERVER_PORT=4096 bunx vite --host 127.0.0.1 --port 3220 --strictPort
//   bunx vite build --outDir /tmp/app && bunx vite preview --outDir /tmp/app --host 127.0.0.1 --port 3221 --strictPort
//   bun e2e/tools/build-compare.ts http://127.0.0.1:3220 http://127.0.0.1:3221 [surface ...]
//
// `--off` compares today's design (the switch off) in two packed apps, `main`'s and this version's, which must be drawn
// alike. Build both the same way, `main` in a worktree of its own:
//
//   bun e2e/tools/build-compare.ts --off <main url> <build url> [surface ...]
//
// `PICTURES=<folder>` before the command also draws each surface there and counts the pixels that differ.
//
// It exits 1 when a surface differs or cannot be opened. No sample data: a packed app ignores it.

import { chromium, type Page } from "@playwright/test"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { seedSignature } from "../signature/flag"
import scenario from "./signature-scenarios/account"
import { installScenario, type Scenario } from "./signature-scenarios/base"
import { compareImages } from "./signature-compare"
import { answerMemory } from "./signature-scenarios/memory"

const help = async (page: Page, name: string) => {
  await page.locator("[data-vector-nav-footer]").getByRole("button", { name: "Help", exact: true }).click()
  await page.getByRole("menuitem", { name, exact: true }).click()
}
const launch = (page: Page) =>
  page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent("vector:delegate-parallel", { detail: { missions: ["Fix the tests", "Update the docs"] } }),
    ),
  )

const pages = [
  ...new Bun.Glob("*.page.tsx").scanSync(new URL("../../src/signature/settings/pages", import.meta.url).pathname),
]
  .map((file) => `[data-settings-page="${file.replace(".page.tsx", "")}"]`)
  .join()

/**
 * `path` is where it starts (the session without one); `shown` must be on screen before the comparison and after it.
 * `hold` keeps the pointer on it: a toast goes away by itself, but not from under the pointer.
 */
type Surface = {
  path?: string
  /** Changes the sample before the app reads it. */
  sample?: (setup: Scenario) => Scenario
  /** Routes that win over the sample's. */
  routes?: (page: Page) => Promise<unknown>
  open: (page: Page) => Promise<unknown>
  shown: string
  hold?: boolean
  /** Reads only what `shown` names: it stands in another place of the page in one of the two. */
  alone?: boolean
}

const signature: Record<string, Surface> = {
  sidebar: { open: async () => {}, shown: "[data-vxs-sidebar]" },
  "account popover": {
    open: (page) => page.locator("[data-vector-account-chip]").click(),
    shown: "[data-vxs-account-popover]",
  },
  "help menu": {
    open: (page) => page.locator("[data-vector-nav-footer]").getByRole("button", { name: "Help", exact: true }).click(),
    shown: '[role="menu"]',
  },
  "more menu": {
    open: (page) => page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: /^More/ }).click(),
    shown: '[role="menu"]',
  },
  "host menu": { open: (page) => page.locator('[data-chip="host"]').first().click(), shown: '[role="menu"]' },
  "edit repository": {
    open: async (page) => {
      const project = page.locator('[data-vxs-part="tree-project"]').first()
      await project.hover()
      await project.locator("[aria-haspopup]").click()
      await page.getByRole("menuitem", { name: "Edit repository…" }).click()
    },
    shown: '[role="dialog"]',
  },
  "send feedback": { open: (page) => help(page, "Send feedback"), shown: '[role="dialog"]' },
  toast: {
    open: async (page) => {
      const row = page.locator('[data-vxs-part="tree-host"] [data-vxs-key^="ses_"]').last()
      await row.hover()
      await row.getByRole("button", { name: /^More for / }).click()
      await page.getByRole("menuitem", { name: "Copy session link" }).click()
    },
    shown: '[data-vxs="toast-region"] [role="status"]',
    hold: true,
  },
  launcher: { open: launch, shown: "[data-vector-agent-launcher-overlay]" },
  settings: { path: "/place/settings", open: async () => {}, shown: '[data-place="settings"], [data-vxs-settings]' },
}

const press = (name: string | RegExp) => (page: Page) =>
  page
    .getByRole("button", { name, exact: typeof name === "string" })
    .first()
    .click()
const page = (name: string): Surface => ({ open: press(name), shown: "main" })
const menu = (name: string | RegExp): Surface => ({
  open: press(name),
  shown: '[role="menu"], [role="listbox"], [role="dialog"]',
})
/** A picture, wide enough to show the preview's own size. */
const picture = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="500"><rect width="900" height="500" fill="#3b6b9a"/></svg>')}`
/** The first message of the session, with that picture. */
const withPicture = (setup: Scenario): Scenario => ({
  ...setup,
  mock: {
    ...setup.mock,
    pageMessages: (id, limit, before) => {
      const page = setup.mock.pageMessages(id, limit, before) as { items: { info: { id: string }; parts: object[] }[] }
      if (id !== setup.sessionID) return page
      const file = { type: "file", mime: "image/svg+xml", filename: "panel.svg", url: picture }
      return {
        ...page,
        items: page.items.map((item, index) =>
          index
            ? item
            : {
                ...item,
                parts: [...item.parts, { ...file, id: "prt_picture", sessionID: id, messageID: item.info.id }],
              },
        ),
      }
    },
  },
})
const held = ["/home/you/.vector/AGENTS.md", "/home/you/.vector/agent/review.md"]
/** Two prompt files that the engine holds back. */
const heldFiles = (page: Page) =>
  page.route(/\/config\/prompt-trust(?:\?|$)/, (route) =>
    route.fulfill({
      json: { held, files: held.map((path) => ({ path, hash: "1" })) },
      headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
    }),
  )
/** A list of choices in Settings, by keyboard: `main` closes what the mouse opens, and draws the list behind Settings. */
const choices = (tab: string, title: string): Surface => ({
  open: async (page) => {
    await press("Settings")(page)
    await page.getByRole("tab", { name: tab, exact: true }).click()
    await page
      .locator(".settings-v2-row-modern")
      .filter({ has: page.getByText(title, { exact: true }) })
      .locator('[data-component="select-v2"]')
      .press("Enter")
  },
  shown: '[data-slot="select-v2-content"]',
  alone: true,
})

/** Today's design: its pages, the panes and menus of a session, and Settings. */
const today: Record<string, Surface> = {
  session: { open: async () => {}, shown: "main" },
  home: { path: "/", open: async () => {}, shown: "main" },
  "new session": { path: "new-session", open: async () => {}, shown: "main" },
  "branch menu": menu(/Switch branch/),
  "session menu": menu("More options"),
  "model menu": menu("Codium Auto"),
  "mode menu": menu("Manual"),
  "effort menu": menu("Balanced"),
  "speed menu": menu("Normal"),
  "context pane": page("View context usage"),
  "changes pane": page("Toggle review"),
  "tasks pane": page("Background tasks"),
  terminal: page("Toggle terminal"),
  "hidden sidebar": page("Hide Vector sidebar"),
  editor: page("editor"),
  search: { open: press(/^Search/), shown: '[role="dialog"]' },
  "new workspace": { open: press("New workspace"), shown: '[role="dialog"], [data-vector-agent-launcher-overlay]' },
  "agent dashboard": page("Agent Dashboard"),
  browser: page("Browser"),
  vectorscope: page("Vectorscope"),
  mcp: { open: press("MCP"), shown: "main" },
  plugins: { open: press("Plugins"), shown: "main" },
  help: { open: press("Help"), shown: "[data-vector-help-panel], [role='dialog']" },
  "image preview": {
    sample: withPicture,
    open: (page) => page.locator('[data-slot="user-message-attachment"][data-type="image"]').click(),
    shown: '[data-component="image-preview"] img',
  },
  "held files": { routes: heldFiles, open: async () => {}, shown: '[data-component="prompt-trust-banner"]' },
  "held files, listed": {
    routes: heldFiles,
    open: (page) => page.locator('[data-component="prompt-trust-banner"] [aria-expanded]').click(),
    shown: '[data-component="prompt-trust-banner"] [aria-expanded="true"]',
  },
  "short list": choices("General", "Follow-up behavior"),
  "long list": choices("Notifications", "Agent sound"),
  settings: { open: press("Settings"), shown: '[role="dialog"]' },
  ...Object.fromEntries(
    [
      "Account",
      "Memory",
      "Vector Local",
      "Usage & streak",
      "GitHub",
      "Agents",
      "Providers & keys",
      "Default models",
      "Environment & servers",
      "Repository trust",
      "Permissions",
      "Keyboard shortcuts",
    ].map((name) => [
      `settings ${name}`,
      {
        open: async (page: Page) => {
          await press("Settings")(page)
          await page.getByRole("tab", { name, exact: true }).click()
        },
        shown: '[role="dialog"]',
      },
    ]),
  ),
}

/** One line per element: where it is in the page, what it is, and its styles with those of its two pseudo-elements. */
function read(alone?: string) {
  // Without margins: Chrome gives an "auto" one as 0 or as its size from one reading to the next, and the place of the
  // box says the same.
  // The packer writes some values shorter: a gradient without its first and last place, 0 for 0%.
  const plain = (written: string) => {
    // The two apps have two addresses.
    const value = written.replaceAll(location.origin, "")
    return value.includes("gradient(") ? value.replace(/ (0|100)%(?=[,)])/g, "") : value.replace(/^0% 0%/, "0px 0px")
  }
  // With reduced motion a thousandth of a second and a hundredth of that both mean that nothing moves.
  const still = (name: string, value: string) =>
    /^(animation|transition)-duration$/.test(name) && value.split(", ").every((time) => parseFloat(time) <= 0.001)
      ? "0s"
      : value
  const drawn = (element: Element) =>
    !["SCRIPT", "STYLE", "LINK", "HEAD", "NOSCRIPT"].includes(element.tagName) && element.checkVisibility()
  const styles = (element: Element, pseudo?: string) => {
    const computed = getComputedStyle(element, pseudo)
    if (pseudo && computed.content === "none") return {}
    return Object.fromEntries(
      [...computed]
        .filter((name) => !name.startsWith("--") && !name.startsWith("margin"))
        .map((name) => [name, still(name, plain(computed.getPropertyValue(name)))]),
    )
  }
  const name = (element: Element) =>
    element.tagName.toLowerCase() +
    [...element.attributes]
      .filter((attribute) => attribute.name.startsWith("data-") || attribute.name === "role")
      .slice(0, 3)
      .map((attribute) => `[${attribute.name}="${attribute.value.replace(/cl-\d+/g, "cl").slice(0, 40)}"]`)
      .join("")
  const walk = (element: Element, path: string): { path: string; name: string; styles: Record<string, string>[] }[] => {
    const box = element.getBoundingClientRect()
    const place = { x: `${box.x}`, y: `${box.y}`, w: `${box.width}`, h: `${box.height}` }
    return [
      {
        path,
        name: name(element),
        styles: [{ ...styles(element), ...place }, styles(element, "::before"), styles(element, "::after")],
      },
      ...[...element.children].filter(drawn).flatMap((child, index) => walk(child, `${path}/${index}`)),
    ]
  }
  return walk((alone && document.querySelector(alone)) || document.body, "")
}

async function shoot(page: Page, url: string, surface: Surface, picture?: string) {
  const setup = surface.sample?.(scenario()) ?? scenario()
  await page.clock.setFixedTime(new Date("2026-11-20T12:00:00"))
  await installScenario(page, setup, url)
  // A plain packed app asks its own address, not the development server's engine.
  await answerMemory(page, new URL(url).port)
  await page.route(/\/experimental\/session\/usage/, (route) =>
    route.fulfill({ json: { currentStreak: 5, lifetimeTokens: 0, codiumResponses: 40, favoriteModels: [], days: [] } }),
  )
  await surface.routes?.(page)
  const { "vector.signature.sample.v1": _, ...storage } = setup.storage ?? {}
  await seedSignature(page, { on: !off, storage })
  await page.goto(
    url + (surface.path === "new-session" ? setup.paths["new-session"] : (surface.path ?? setup.paths.session)),
  )
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 60_000 })
  // Attached, not shown: Settings takes the whole window.
  if (!off) await page.locator("[data-vxs-sidebar]").first().waitFor({ state: "attached" })
  // What only the dev server draws: its debug bar, and the Settings rows of pages that nobody has built yet.
  await page.addStyleTag({
    content: `aside[aria-label="Development performance diagnostics"], [data-settings-page]:not(${pages}), [data-vxs-settings="nav"] [role="group"]:not(:has(${pages})) { display: none !important }`,
  })
  await surface.open(page)
  const shown = page.locator(surface.shown).first()
  await shown.waitFor()
  if (surface.hold) await shown.hover()
  // Two readings alike: everything has arrived and come to rest.
  const settle = async (last: string, left: number): Promise<ReturnType<typeof read>> => {
    await page.waitForTimeout(400)
    const next = await page.evaluate(read, surface.alone ? surface.shown : undefined)
    const text = JSON.stringify(next)
    if (text === last || left === 0) return next
    return settle(text, left - 1)
  }
  const elements = await settle("", 15)
  if (!(await shown.isVisible())) throw new Error("it went away before it was read")
  if (picture) await page.screenshot({ path: picture })
  return elements
}

/** Only its size or place differs: something else on the page moved it. */
const followed = (line: string) =>
  line
    .slice(line.lastIndexOf("] ") + 1)
    .split("; ")
    .every((change) =>
      /^ ?(\S+ )?(x|y|w|h|top|bottom|left|right|width|height|(block|inline)-size|inset-\S+|(perspective|transform)-origin): /.test(
        change,
      ),
    )

const off = process.argv.includes("--off")
const surfaces = off ? today : signature
const [dev, build, ...only] = process.argv.slice(2).filter((word) => word !== "--off")
if (!dev || !build) throw new Error("usage: build-compare.ts [--off] <dev url> <build url> [surface ...]")
if (process.env.PICTURES) mkdirSync(process.env.PICTURES, { recursive: true })
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true })
const results: boolean[] = []
/** With PICTURES set, each surface is also drawn, and the two pictures are compared. */
const pictures = (title: string) =>
  process.env.PICTURES
    ? ["first", "second"].map((side) => join(process.env.PICTURES!, `${title.replace(/\W+/g, "-")}-${side}.png`))
    : undefined
for (const [title, surface] of Object.entries(surfaces).filter(([name]) => !only.length || only.includes(name))) {
  const found = await Promise.all(
    [dev, build].map(async (url, index) => {
      const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, reducedMotion: "reduce" })
      const page = await context.newPage()
      const elements = await shoot(page, url.replace(/\/$/, ""), surface, pictures(title)?.[index]).catch(
        (error: Error) => error.message,
      )
      await context.close()
      return elements
    }),
  )
  const [one, two] = found
  if (!Array.isArray(one) || !Array.isArray(two)) {
    console.log(`FAIL ${title}: not opened (${found.map((page) => (Array.isArray(page) ? "ok" : page)).join(" | ")})`)
    results.push(false)
    continue
  }
  const other = new Map(two.map((element) => [element.path + element.name, element]))
  const missing = one.filter((element) => !other.has(element.path + element.name))
  const differences = one.flatMap((element) =>
    element.styles.flatMap((styles, index) => {
      const against = other.get(element.path + element.name)?.styles[index]
      if (!against) return []
      const changed = Object.keys({ ...styles, ...against }).filter((name) => styles[name] !== against[name])
      return changed.length
        ? [
            `${element.name}${["", "::before", "::after"][index]} ${changed.map((name) => `${name}: ${styles[name]} | ${against[name]}`).join("; ")}`,
          ]
        : []
    }),
  )
  const names = new Set(one.map((element) => element.path + element.name))
  const extra = two.filter((element) => !names.has(element.path + element.name))
  const same = one.length === two.length && !missing.length && !extra.length && !differences.length
  results.push(same)
  console.log(
    `${same ? "ok  " : "FAIL"} ${title}: ${one.length} elements, ${two.length} in the build, ${differences.length} differ`,
  )
  const [drawn, against] = pictures(title) ?? []
  if (drawn && against) {
    const picture = await compareImages(drawn, against, {}, browser)
    console.log(`     picture: ${picture.different} pixels differ`, JSON.stringify(picture.clusters.slice(0, 3)))
  }
  missing.slice(0, 5).forEach((element) => console.log(`     only on the first: ${element.path} ${element.name}`))
  extra.slice(0, 5).forEach((element) => console.log(`     only on the second: ${element.path} ${element.name}`))
  differences.sort((a, b) => Number(followed(a)) - Number(followed(b)))
  // The same change on many elements is one line.
  const lines = Map.groupBy(differences, (line) => line)
  ;[...lines].slice(0, 12).forEach(([line, all]) => console.log(`     ${all.length} x ${line.slice(0, 400)}`))
  // Said, so that nobody takes the start of a list for the whole of it.
  const cut = Math.max(0, missing.length - 5) + Math.max(0, extra.length - 5) + Math.max(0, lines.size - 12)
  if (cut) console.log(`     … and ${cut} more kinds of difference`)
}
await browser.close()
process.exit(results.every(Boolean) ? 0 : 1)
