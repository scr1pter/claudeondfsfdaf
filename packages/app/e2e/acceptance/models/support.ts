import { existsSync, readFileSync } from "node:fs"
import { readFile, rm, writeFile } from "node:fs/promises"
import http from "node:http"
import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import { composer, expect, flip, harness, openSettings, settingsPanel } from "../helpers"
import { modelPicker, modelSearch, signature } from "../../utils/app"

// Steps and stand-ins the models specs share. Playwright's workers run under Node, so every server here is node:http.

/** One request a provider stand-in received, as the engine sent it. */
export type Received = {
  method: string
  /** The path the engine asked for, without the scheme and host a proxied request carries. */
  path: string
  /** The host the engine meant: the Host header, or the host of a proxied request's absolute URL. */
  host: string
  headers: http.IncomingHttpHeaders
  body: Record<string, unknown>
}

/**
 * A loopback provider of the spec's own, in front of the scripted model server: it records each request with its
 * headers (the API key the engine sends, a provider's custom headers) and passes it on unchanged, so the model fixture
 * still answers it from its queue and stops its sessions after the test. It also serves as a plain HTTP proxy: a
 * request for an absolute http:// URL (an engine whose HTTP_PROXY names this server) goes the same way, with the host
 * it was meant for recorded.
 */
export async function providerStandIn() {
  const target = new URL(harness().model)
  const received: Received[] = []
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on("data", (chunk: Buffer) => chunks.push(chunk))
    request.on("end", () => {
      const body = Buffer.concat(chunks)
      const absolute = /^https?:\/\//.test(request.url ?? "") ? new URL(request.url!) : undefined
      const route = absolute ? `${absolute.pathname}${absolute.search}` : (request.url ?? "/")
      received.push({
        method: request.method ?? "GET",
        path: route,
        host: absolute?.host ?? request.headers.host ?? "",
        headers: request.headers,
        body: parse(body),
      })
      const upstream = http.request(
        {
          host: target.hostname,
          port: target.port,
          path: route,
          method: request.method,
          headers: { ...request.headers, host: target.host },
        },
        (reply) => {
          response.writeHead(reply.statusCode ?? 500, reply.headers)
          reply.pipe(response)
        },
      )
      // A stopped run closes its request; the scripted server's stream ends with it.
      response.on("close", () => upstream.destroy())
      upstream.on("error", () => response.destroy())
      upstream.end(body)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const port = (server.address() as { port: number }).port
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    /** Chat requests only: the stand-in also answers the model list a probe reads. */
    chats: () => received.filter((item) => item.method === "POST" && item.path.endsWith("/chat/completions")),
    received: () => [...received],
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

export type StandIn = Awaited<ReturnType<typeof providerStandIn>>

function parse(body: Buffer): Record<string, unknown> {
  try {
    const value = JSON.parse(body.toString())
    return value && typeof value === "object" ? value : {}
  } catch {
    return {}
  }
}

/** The engine's folders in the run's temporary HOME (Global.Path in packages/core/src/global.ts). */
export function paths() {
  const root = harness().root
  return {
    home: path.join(root, "home"),
    config: path.join(root, "xdg/config/vector"),
    data: path.join(root, "xdg/data/vector"),
    cache: path.join(root, "xdg/cache/vector"),
    auth: path.join(root, "xdg/data/vector/auth.json"),
    trainingConsent: path.join(root, "home/.local/state/vector/free-model-training-consent.json"),
    freeCatalog: path.join(root, "xdg/cache/vector/free-models-v2.json"),
  }
}

/** auth.json as the engine keeps it: saved keys by provider ID. */
export function savedKeys(): Record<string, { type: string; key?: string }> {
  const file = paths().auth
  if (!existsSync(file)) return {}
  return JSON.parse(readFileSync(file, "utf8"))
}

/** The global config files the app's Settings write (vector.json, vector.jsonc or config.json), merged. */
export function globalConfigFile(): Record<string, unknown> {
  return ["config.json", "vector.json", "vector.jsonc"]
    .map((name) => path.join(paths().config, name))
    .filter((file) => existsSync(file))
    .reduce(
      (all, file) => ({ ...all, ...JSON.parse(readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, "")) }),
      {} as Record<string, unknown>,
    )
}

/**
 * auth.json is in the data folder, which lasts the whole run: a spec that saves a key puts the file back as it found
 * it, so no later spec meets a provider it never connected.
 */
export async function keepSavedKeys() {
  const file = paths().auth
  const before = existsSync(file) ? await readFile(file) : undefined
  return async () => {
    if (before === undefined) return rm(file, { force: true })
    await writeFile(file, before)
  }
}

/** GET from the engine, parsed. */
export async function engine<T = unknown>(route: string): Promise<T> {
  const response = await fetch(`${harness().engine}${route}`)
  expect(response.ok, `GET ${route}: ${response.status}`).toBe(true)
  return response.json() as Promise<T>
}

export type ProviderList = {
  all: { id: string; name: string; source?: string; models: Record<string, { id: string; name: string }> }[]
  connected: string[]
  default: Record<string, string>
  unavailable?: { id: string; reason: string; message: string }[]
}

/** The engine's provider list as the app reads it (GET /provider). */
export function providerList(directory?: string) {
  return engine<ProviderList>(`/provider${directory ? `?directory=${encodeURIComponent(directory)}` : ""}`)
}

/**
 * The harness's model catalog (a copy of the engine's test fixture) with `change` applied to some providers, written
 * as a file of the spec's own for VECTOR_MODELS_PATH. The catalog is where a built-in provider's endpoint comes from.
 */
export async function catalogWith(
  name: string,
  change: Record<string, (provider: CatalogProvider) => CatalogProvider>,
) {
  const catalog = JSON.parse(await readFile(path.join(harness().root, "models-api.json"), "utf8")) as Record<
    string,
    CatalogProvider
  >
  const next = Object.fromEntries(
    Object.entries(catalog).map(([id, provider]) => [id, change[id] ? change[id](provider) : provider]),
  )
  const file = path.join(harness().root, "tmp", `${name}-models-api.json`)
  await writeFile(file, JSON.stringify(next))
  return file
}

export type CatalogProvider = {
  id: string
  name: string
  npm: string
  api?: string
  env: string[]
  models: Record<string, Record<string, unknown>>
}

/** A model entry for the scripted provider's config, as global-setup.ts writes test-model. */
export function scriptedModel(id: string, name: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    name,
    attachment: false,
    reasoning: false,
    temperature: false,
    tool_call: true,
    release_date: "2025-01-01",
    limit: { context: 100_000, output: 10_000 },
    cost: { input: 0, output: 0 },
    options: {},
    ...extra,
  }
}

/** The session the page has open, from its URL: /<dir>/session/<id>. */
export async function openSessionID(page: Page) {
  await expect(page).toHaveURL(/\/session\/ses_[^/?#]+/)
  return new URL(page.url()).pathname.match(/\/session\/(ses_[^/?#]+)/)![1]
}

/** The composer's model button: the model the next prompt goes to. */
export function modelButton(page: Page) {
  return page.locator('[data-action="prompt-model"]').filter({ visible: true }).first()
}

/** A row of the open picker: a menu item in the old design; a radio of the short menu or a row of the list in the new. */
export const ROW = '[data-component="menu-v2-item"], [role="menuitemradio"], [data-slot="row"][data-place]'

/** Opens the model picker from the composer's model button. */
export async function openModelPicker(page: Page) {
  await modelButton(page).click()
  const picker = modelPicker(page)
  await expect(picker).toBeVisible()
  return picker
}

/** Picks a model by typing in the picker's search and clicking its row. */
export async function pickModel(page: Page, search: string, name: string | RegExp) {
  const picker = await openModelPicker(page)
  await modelSearch(page).fill(search)
  await picker.locator(ROW).filter({ hasText: name }).first().click()
  await expect(picker).toBeHidden()
}

/** The rows the picker lists for `search`, by their model names. */
export async function pickerRows(page: Page, search: string) {
  const picker = await openModelPicker(page)
  await modelSearch(page).fill(search)
  // The list filters as the search changes; settle on what it shows.
  await page.waitForTimeout(300)
  // The footer's "Connect provider" is a row too; only the models count.
  const names = await picker
    .locator(
      '[data-component="menu-v2-item"]:not([data-slot="model-picker-footer"] *) [data-slot="model-row-name"], [role="menuitemradio"] [data-slot="name"], [data-slot="row"][data-place] [data-slot="name"]',
    )
    .allInnerTexts()
  await page.keyboard.press("Escape")
  await expect(picker).toBeHidden()
  return names.map((name) => name.trim())
}

/** Opens Settings on a tab, from the page's Settings button. */
export async function settingsTab(page: Page, tab: string): Promise<Locator> {
  const settings = await openSettings(page, tab)
  return settingsPanel(settings, tab)
}

/** Closes Settings with Escape from a search with words in it, which the new design clears first. */
export async function leaveSearch(page: Page, settings: Locator) {
  await page.keyboard.press("Escape")
  if (await signature(page)) {
    await expect(settings.getByPlaceholder("Search models")).toHaveValue("")
    await page.keyboard.press("Escape")
  }
  await expect(settings).toBeHidden()
}

/** Opens the Help panel from the menu of the sidebar's Help button. */
export async function openHelp(page: Page) {
  await page.getByRole("button", { name: "Help", exact: true }).click()
  // In a browser this row opens the Help panel; the desktop's saves its log instead.
  await page
    .getByRole("button", { name: "Diagnostics" })
    .or(page.getByRole("menuitem", { name: "Diagnostics", exact: true }))
    .click()
  const help = page.getByRole("complementary", { name: /^(Vector Help AI Assistant|Help)$/ })
  await expect(help).toBeVisible()
  return help
}

/** Types a prompt into the composer and sends it with Enter. Unlike sendPrompt it does not wait for the transcript. */
export async function typeAndSend(page: Page, text: string) {
  await composer(page).click()
  await page.keyboard.type(text)
  await page.keyboard.press("Enter")
}

/** What a model's switch on Settings > Default models is called. */
export async function modelSwitchName(page: Page, name: string) {
  return (await signature(page)) ? `Show ${name} in the model picker` : name
}

/**
 * Settings > Default models: searches for the model, switches it on or off and closes Settings. The page lists every
 * connected model with a switch of its own.
 */
export async function setModelShown(page: Page, search: string, name: string, on: boolean) {
  const settings = await openSettings(page, "Default models")
  const panel = settingsPanel(settings, "Default models")
  await panel.getByPlaceholder("Search models").fill(search)
  const own = await modelSwitchName(page, name)
  const input = panel.getByRole("switch", { name: own, exact: true })
  await expect(input).toHaveCount(1)
  if ((await input.isChecked()) !== on) await flip(panel, own, on)
  await page.keyboard.press("Escape")
  await expect(settings).toBeHidden()
  return panel
}
