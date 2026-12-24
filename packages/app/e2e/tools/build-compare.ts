// Compares the packed app with the dev server, surface by surface. The packer puts the style files in another order than
// the dev server does, so a rule that wins only by its place can win in one and lose in the other. Every element that is
// on screen must have the same computed styles (stacking, place, size, colour) in both.
//
//   VITE_VECTOR_SERVER_HOST=127.0.0.1 VITE_VECTOR_SERVER_PORT=4096 bunx vite --host 127.0.0.1 --port 3220 --strictPort
//   bunx vite build --outDir /tmp/app && bunx vite preview --outDir /tmp/app --host 127.0.0.1 --port 3221 --strictPort
//   bun e2e/tools/build-compare.ts http://127.0.0.1:3220 http://127.0.0.1:3221 [surface ...]
//
// It exits 1 when a surface differs or cannot be opened. No sample data: a packed app ignores it.

import { chromium, type Page } from "@playwright/test"
import { seedSignature } from "../signature/flag"
import scenario from "./signature-scenarios/account"
import { installScenario } from "./signature-scenarios/base"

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
const surfaces: Record<
  string,
  { path?: string; open: (page: Page) => Promise<unknown>; shown: string; hold?: boolean }
> = {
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
  toast: { path: "/place/settings", open: launch, shown: '[data-vxs="toast-region"] [role="status"]', hold: true },
  launcher: { open: launch, shown: "[data-vector-agent-launcher-overlay]" },
  settings: { path: "/place/settings", open: async () => {}, shown: '[data-place="settings"], [data-vxs-settings]' },
}

/** One line per element: where it is in the page, what it is, and its styles with those of its two pseudo-elements. */
function read() {
  // Without margins: Chrome gives an "auto" one as 0 or as its size from one reading to the next, and the place of the
  // box says the same.
  // The packer writes some values shorter: a gradient without its first and last place, 0 for 0%.
  const plain = (value: string) =>
    value.includes("gradient(") ? value.replace(/ (0|100)%(?=[,)])/g, "") : value.replace(/^0% 0%/, "0px 0px")
  const drawn = (element: Element) =>
    !["SCRIPT", "STYLE", "LINK", "HEAD", "NOSCRIPT"].includes(element.tagName) && element.checkVisibility()
  const styles = (element: Element, pseudo?: string) => {
    const computed = getComputedStyle(element, pseudo)
    if (pseudo && computed.content === "none") return {}
    return Object.fromEntries(
      [...computed]
        .filter((name) => !name.startsWith("--") && !name.startsWith("margin"))
        .map((name) => [name, plain(computed.getPropertyValue(name))]),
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
  return walk(document.body, "")
}

async function shoot(page: Page, url: string, surface: (typeof surfaces)[string]) {
  const setup = scenario()
  await page.clock.setFixedTime(new Date("2026-11-20T12:00:00"))
  await installScenario(page, setup, url)
  await page.route(/\/experimental\/session\/usage/, (route) =>
    route.fulfill({ json: { currentStreak: 5, lifetimeTokens: 0, codiumResponses: 40, favoriteModels: [], days: [] } }),
  )
  const { "vector.signature.sample.v1": _, ...storage } = setup.storage ?? {}
  await seedSignature(page, { storage })
  await page.goto(url + (surface.path ?? setup.paths.session))
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 60_000 })
  await page.locator("[data-vxs-sidebar]").first().waitFor()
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
    const next = await page.evaluate(read)
    const text = JSON.stringify(next)
    if (text === last || left === 0) return next
    return settle(text, left - 1)
  }
  const elements = await settle("", 15)
  if (!(await shown.isVisible())) throw new Error("it went away before it was read")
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

const [dev, build, ...only] = process.argv.slice(2)
if (!dev || !build) throw new Error("usage: build-compare.ts <dev url> <build url> [surface ...]")
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true })
const results: boolean[] = []
for (const [title, surface] of Object.entries(surfaces).filter(([name]) => !only.length || only.includes(name))) {
  const found = await Promise.all(
    [dev, build].map(async (url) => {
      const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, reducedMotion: "reduce" })
      const page = await context.newPage()
      const elements = await shoot(page, url.replace(/\/$/, ""), surface).catch((error: Error) => error.message)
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
  const same = one.length === two.length && !missing.length && !differences.length
  results.push(same)
  console.log(
    `${same ? "ok  " : "FAIL"} ${title}: ${one.length} elements, ${two.length} in the build, ${differences.length} differ`,
  )
  missing.slice(0, 5).forEach((element) => console.log(`     only on the dev server: ${element.path} ${element.name}`))
  differences.sort((a, b) => Number(followed(a)) - Number(followed(b)))
  differences.slice(0, 8).forEach((line) => console.log(`     ${line.slice(0, 400)}`))
}
await browser.close()
process.exit(results.every(Boolean) ? 0 : 1)
