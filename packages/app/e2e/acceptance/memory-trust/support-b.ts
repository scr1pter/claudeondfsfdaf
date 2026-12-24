import { execFile, execFileSync } from "node:child_process"
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { Locator, Page } from "@playwright/test"
import { closeSettings } from "../../utils/app"
import { expect, harness, openProject, openSettings } from "../helpers"

// Steps the memory specs of this folder share: Settings > Memory, the engine's memory routes, `vector memory` with a
// data folder of its own, and what the disk still holds.

export { closeSettings }

const engineDir = fileURLToPath(new URL("../../../../engine/", import.meta.url))

export type Kind = "preference" | "decision" | "lesson" | "fact" | "term"
export type Scope = "personal" | "repository"

export type Entry = {
  id: string
  scope: Scope
  kind: string
  status: "active" | "proposed" | "quarantined" | "archived" | "superseded"
  text: string
  hold?: string
  facet?: string
  paths: string[]
  pinned: boolean
  origin: string
  private?: boolean
}

/** The run's own data and config folders, where the acceptance engine keeps its memory. */
export const dataDir = () => path.join(harness().root, "xdg/data/vector")
export const configDir = () => path.join(harness().root, "xdg/config/vector")

/** Opens `directory` and then Settings > Memory, at `tab` when given. Both designs show the same Memory page. */
export async function openMemory(page: Page, directory?: string, tab?: string) {
  await openProject(page, directory)
  return memoryPage(page, tab)
}

/** Settings > Memory from a page that has its repository open. */
export async function memoryPage(page: Page, tab?: string) {
  const settings = await openSettings(page, "Memory")
  const panel = settings.locator(".settings-memory")
  await expect(panel.getByRole("heading", { name: "What Vector remembers" })).toBeVisible()
  if (tab) await panel.getByRole("tab", { name: tab, exact: true }).click()
  return panel
}

/** The card of the Memory page with this title. */
export function card(panel: Locator, title: string) {
  return panel
    .locator(".settings-v2-card")
    .filter({ has: panel.page().getByRole("heading", { name: title, exact: true }) })
}

/** Remembers something in the Memory page's own form, for this repository or for every one. */
export async function remember(panel: Locator, text: string, scope: Scope, kind: Kind = "decision") {
  await panel
    .getByRole("tablist", { name: "Whose memory" })
    .getByRole("tab", { name: scope === "repository" ? "This repository" : "Every repository" })
    .click()
  if (scope === "repository") await panel.getByRole("combobox", { name: "Kind of memory" }).selectOption(kind)
  await panel.getByRole("textbox", { name: "New memory" }).fill(text)
  await panel.getByRole("button", { name: "Remember", exact: true }).click()
  await expect(panel.locator(".settings-memory-list").getByText(text, { exact: true })).toBeVisible()
}

/** A call to one of the engine's memory routes for `directory`, as any client of the owner's makes it. */
export async function memory(directory: string, route = "", init: { method?: string; body?: unknown } = {}) {
  const query = `${route.includes("?") ? "&" : "?"}directory=${encodeURIComponent(directory)}`
  const response = await fetch(`${harness().engine}/memory${route}${query}`, {
    method: init.method ?? "GET",
    ...(init.body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(init.body) }),
  })
  const text = await response.text()
  return { status: response.status, text, json: () => JSON.parse(text) }
}

/** Every entry the engine lists for `directory`: this repository's and the user's own. */
export async function entries(directory: string): Promise<Entry[]> {
  return (await memory(directory, "?filter=all")).json().entries
}

/** The files under `dir` that hold `text`, as UTF-8, by their path from it. */
export async function holding(dir: string, text: string) {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
  const found = await Promise.all(
    files.map(async (entry) => {
      const file = path.join(entry.parentPath, entry.name)
      // A file can go while the engine works: its scratch files, a lock.
      const bytes = await readFile(file).catch(() => undefined)
      return bytes?.includes(text) ? path.relative(dir, file) : undefined
    }),
  )
  return found.filter((file) => file !== undefined).toSorted()
}

/**
 * Runs `vector <args>` in `project`: the engine's own entry point under Bun, as the harness starts the engine, with a
 * home of its own under `cli/<name>` in the run's temporary folder, so two names are two computers that share nothing.
 */
export async function vector(
  project: string,
  name: string,
  args: string[],
  options: { env?: Record<string, string> } = {},
) {
  const root = harness().root
  const own = path.join(root, "cli", name)
  const dirs = {
    XDG_CONFIG_HOME: path.join(own, "config"),
    XDG_DATA_HOME: path.join(own, "data"),
    XDG_STATE_HOME: path.join(own, "state"),
    XDG_CACHE_HOME: path.join(own, "cache"),
    TMPDIR: path.join(own, "tmp"),
  }
  await Promise.all(Object.values(dirs).map((dir) => mkdir(dir, { recursive: true })))
  const dead = "http://127.0.0.1:9"
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: path.join(root, "home"),
    LANG: "C.UTF-8",
    NO_COLOR: "1",
    ...dirs,
    HTTP_PROXY: dead,
    HTTPS_PROXY: dead,
    ALL_PROXY: dead,
    http_proxy: dead,
    https_proxy: dead,
    all_proxy: dead,
    NO_PROXY: "127.0.0.1,localhost",
    no_proxy: "127.0.0.1,localhost",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CEILING_DIRECTORIES: root,
    VECTOR_DISABLE_MODELS_FETCH: "true",
    VECTOR_MODELS_PATH: path.join(root, "models-api.json"),
    VECTOR_DISABLE_AUTOUPDATE: "true",
    VECTOR_DISABLE_LSP_DOWNLOAD: "true",
    VECTOR_BRAIN_EMBED: "off",
    ...options.env,
  }
  const command = [
    "--no-install",
    ...preloads(env).map((file) => `--preload=${file}`),
    "run",
    "--conditions=browser",
    path.join(engineDir, "src/index.ts"),
    ...args,
  ]
  // A command that had to be killed reports -1, never an exit code a test expects.
  return new Promise<{ code: number; stdout: string; stderr: string; data: string }>((resolve) => {
    execFile(
      "bun",
      command,
      { cwd: project, env, timeout: 90_000, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error ? (error as { code?: unknown }).code : 0
        resolve({
          code: typeof code === "number" ? code : -1,
          stdout,
          stderr,
          data: path.join(dirs.XDG_DATA_HOME, "vector"),
        })
      },
    )
  })
}

/** What `vector memory list --all --json` says a computer remembers. */
export async function remembered(project: string, name: string): Promise<Entry[]> {
  const listed = await vector(project, name, ["memory", "list", "--all", "--json"])
  expect(listed.code, listed.stderr).toBe(0)
  const value = JSON.parse(listed.stdout)
  return Array.isArray(value) ? value : value.entries
}

/** A file of `text` in the run's temporary folder, for an import or an upload. */
export async function scratch(name: string, text: string | Uint8Array) {
  const dir = path.join(harness().root, "tmp", "memory-trust")
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, name)
  await writeFile(file, text)
  return file
}

/** The engine's bunfig.toml preloads by absolute path, resolved from the engine's folder as the harness does. */
function preloads(env: Record<string, string>) {
  const script = `
    const dir = process.argv.at(-1)
    const config = Bun.TOML.parse(await Bun.file(dir + "/bunfig.toml").text())
    console.log([config.preload ?? []].flat().map((name) => Bun.resolveSync(name, dir)).join("\\n"))
  `
  return execFileSync("bun", ["--no-install", "-e", script, engineDir], { cwd: env.HOME, env, encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
}
