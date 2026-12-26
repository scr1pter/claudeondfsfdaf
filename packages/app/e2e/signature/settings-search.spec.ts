// Settings search finds every setting by the words on its row, and by the plain words people use for it.
// The rows are read from the pages' own source, so one that only the desktop app or a plan shows is asked for as well.
// The answer comes from the running app.
// Run: bunx playwright test e2e/signature/settings-search.spec.ts
import { readFileSync, readdirSync, existsSync } from "node:fs"
import path from "node:path"
import { expect, test, type Page } from "@playwright/test"
import ts from "typescript"
import { dict } from "../../src/i18n/en"
import { signature } from "../../src/signature/i18n"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, { settingsSample } from "../tools/signature-scenarios/settings"
import { seedSignature } from "./flag"

const words: Record<string, string> = { ...dict, ...signature }
const signatureRoot = path.join(import.meta.dirname, "../../src/signature")
const pagesRoot = path.join(signatureRoot, "settings/pages")
/** A page that sits in another one's row. */
const within: Record<string, string> = { playbooks: "subagents", review: "models" }

/** The files a page is made of: its own, and those it imports from the settings pages and the screens. */
function sources(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen
  seen.add(file)
  // An organization's section stands on Providers only where there is no Account page.
  if (file.endsWith("organization.tsx") && [...seen][0]!.endsWith("providers.page.tsx")) seen.delete(file)
  for (const [, from] of readFileSync(file, "utf8").matchAll(/(?:from|import\()\s*"(\.[^"]+)"/g)) {
    const at = path.resolve(path.dirname(file), from!)
    const next = [".tsx", "/index.tsx"].map((end) => at + end).find(existsSync)
    if (!next || next.endsWith(".page.tsx")) continue
    if (next.startsWith(pagesRoot) || /screens\/(brain|browser)\//.test(next)) sources(next, seen)
  }
  return seen
}

/** The titles of a file's rows and sections: the words of a copy key, or the words themselves. */
function titles(file: string) {
  const found: string[] = []
  const read = (node: ts.Node): string | undefined => {
    if (ts.isJsxExpression(node)) return node.expression && read(node.expression)
    if (ts.isCallExpression(node) && node.arguments.length === 1) return read(node.arguments[0]!)
    if (!ts.isStringLiteral(node)) return undefined
    const text = words[node.text]?.replaceAll("{{name}}", "Vector Hands")
    return text ?? (/^[a-z.-]+\.[a-zA-Z.-]+$/.test(node.text) ? undefined : node.text)
  }
  const walk = (node: ts.Node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      /^Settings(Row|Section|CardRow)$/.test(node.tagName.getText())
    ) {
      for (const item of node.attributes.properties)
        if (ts.isJsxAttribute(item) && item.name.getText() === "title" && item.initializer) {
          const text = read(item.initializer)
          if (text) found.push(text)
        }
    }
    ts.forEachChild(node, walk)
  }
  walk(ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX))
  return found
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Settings pages" })
const shown = (page: Page) =>
  nav(page)
    .locator("[data-settings-page]")
    .evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.settingsPage!))

async function open(page: Page) {
  const setup = scenario({ settings: "general", board: "more" })
  const sample = settingsSample("more").storage!
  const [[key, value]] = Object.entries(sample) as [[string, string]]
  const every = JSON.parse(value)
  const parts = ["codiumModels", "connectedTools", "githubAgents", "phoneAlerts", "reviewMemory", "reviewSettings"]
  for (const id of ["everywhere", "zdr", "permissions", ...parts]) every.settings.pages[id] = true
  await page.setViewportSize({ width: 1360, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL!)
  await seedSignature(page, { on: true, storage: { ...setup.storage, ...sample, [key]: JSON.stringify(every) } })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
  await expect(nav(page)).toBeVisible()
}

/** What the search leaves for these words. */
async function ask(page: Page, query: string) {
  await nav(page).getByRole("searchbox", { name: "Search settings" }).fill(query)
  // The list is drawn with the words: a turn of the page's own clock is enough.
  await page.evaluate(() => new Promise(requestAnimationFrame))
  return shown(page)
}

// Rows that say how things stand instead of naming a setting. Whole sentences, which end with a full stop, are too.
const states = [
  "Codium is unavailable for this binding",
  "Suggestions from models are off",
  "Update this engine",
  "No streak yet",
]
const names = (title: string) => !title.endsWith(".") && !states.includes(title)

test("the search finds every row and section of every page by its own words", async ({ page }) => {
  await open(page)
  const rows = await shown(page)
  const missing: string[] = []
  const asked = new Set<string>()
  for (const file of readdirSync(pagesRoot).filter((name) => name.endsWith(".page.tsx"))) {
    const id = file.replace(".page.tsx", "")
    expect(rows, `${id} has a row`).toContain(within[id] ?? id)
    for (const title of new Set([...sources(path.join(pagesRoot, file))].flatMap(titles).filter(names))) {
      asked.add(title)
      if (!(await ask(page, title)).includes(within[id] ?? id)) missing.push(`${id}: ${title}`)
    }
  }
  expect(missing).toEqual([])
  // The walk reads the source: this many is what it found when it was written, so it cannot go quiet unseen.
  expect(asked.size).toBeGreaterThan(140)
})

test("the search finds every row on screen, also those whose words come from a list", async ({ page }) => {
  await open(page)
  const missing: string[] = []
  const asked = new Set<string>()
  for (const id of await shown(page)) {
    await nav(page).locator(`[data-settings-page="${id}"]`).click()
    await expect(page).toHaveURL(new RegExp(`/place/settings/${id}$`))
    const content = page.locator('[data-vxs-settings="content"]')
    await expect(content.getByRole("heading", { level: 1 })).toBeVisible()
    const titles = await content
      .locator('[data-vxs-settings="row"] [data-part="title"], [data-vxs-settings="section"] h2[data-part="title"]')
      .allInnerTexts()
    for (const title of new Set(titles.map((text) => text.trim()).filter(names))) {
      asked.add(title)
      if (!(await ask(page, title)).includes(id)) missing.push(`${id}: ${title}`)
    }
    await ask(page, "")
  }
  expect(missing).toEqual([])
  expect(asked.size).toBeGreaterThan(50)
})

test("the search finds the page by the plain words people use", async ({ page }) => {
  await open(page)
  const expected: Record<string, string[]> = {
    theme: ["appearance", "accessibility"],
    dark: ["appearance", "accessibility"],
    "dark mode": ["appearance"],
    light: ["appearance", "accessibility"],
    colour: ["appearance", "accessibility"],
    color: ["appearance", "accessibility"],
    font: ["accessibility"],
    "text size": ["accessibility"],
    zoom: ["accessibility"],
    sound: ["notifications"],
    key: ["providers", "shortcuts"],
    "API key": ["providers"],
    provider: ["providers"],
    openai: ["providers"],
    "main agent": ["models"],
    "sign out": ["account"],
    logout: ["account"],
    "log in": ["account"],
    update: ["about"],
    version: ["about"],
    changelog: ["about"],
    delete: ["account", "memory"],
    export: ["memory", "local"],
    backup: ["memory"],
    microphone: ["local"],
    reset: ["general"],
    cookies: ["browser"],
  }
  const missing: string[] = []
  for (const [query, pages] of Object.entries(expected)) {
    const found = await ask(page, query)
    missing.push(...pages.filter((id) => !found.includes(id)).map((id) => `${id}: ${query}`))
  }
  expect(missing).toEqual([])
})
