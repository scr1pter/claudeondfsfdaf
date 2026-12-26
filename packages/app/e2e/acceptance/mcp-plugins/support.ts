import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import http from "node:http"
import https from "node:https"
import net, { type AddressInfo } from "node:net"
import path from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"
import type { Locator, Page } from "@playwright/test"
import { composer, expect, harness, messagesOf, newSession, openSettings, test, textOf, type Hit } from "../helpers"
import { closeSettings, signature } from "../../utils/app"
import { answer, type Rpc } from "./mcp-protocol"

// Group support for the mcp-plugins specs (features 49 to 53): the MCP servers the specs connect (a stdio server run
// from a copy in the run's temporary folder, and a loopback HTTP server with an OAuth issuer of its own), the engine's
// HTTP API and integration store, the app's MCP and Plugins dialogs, and the vector CLI (`vector acp` included) run
// against the run's temporary HOME as a user's terminal or editor would run it next to the app.

const here = path.dirname(fileURLToPath(import.meta.url))
const engineDir = fileURLToPath(new URL("../../../../engine", import.meta.url))

/** A unique word for one test, so a request or a file is found by it alone. */
export function token(name: string) {
  return `${name}-${randomBytes(4).toString("hex")}`
}

/**
 * The stdio MCP server, copied into the run's temporary folder: the engine starts what a user typed there, never a
 * file of the checkout. `command(label, log)` is the command line a user types into the MCP dialog.
 */
export function stdioServer() {
  const dir = path.join(harness().root, "tmp", "mcp-plugins")
  mkdirSync(dir, { recursive: true })
  for (const name of ["mcp-protocol.ts", "mcp-stdio.ts"]) copyFileSync(path.join(here, name), path.join(dir, name))
  const script = path.join(dir, "mcp-stdio.ts")
  return {
    dir,
    script,
    log: (name: string) => path.join(dir, `${token(name)}.log`),
    command: (label: string, log: string) => `bun ${script} --log ${log} --label ${label}`,
  }
}

export type LogEntry = {
  at: number
  pid: number
  event: "start" | "message" | "exit"
  method?: string
  params?: Record<string, unknown>
  argv?: string[]
  cwd?: string
  env?: Record<string, string | null>
}

/** What a stdio server recorded, oldest first; empty before it started. */
export function readLog(file: string): LogEntry[] {
  if (!existsSync(file)) return []
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as LogEntry)
}

export function starts(file: string) {
  return readLog(file).filter((entry) => entry.event === "start")
}

/** Whether a process is still running. */
export function alive(pid: number) {
  const result = spawnSync("kill", ["-0", String(pid)])
  return result.status === 0
}

/** GETs an engine route and returns its JSON. A route of one folder names it with `directory`. */
export async function engineJSON<T = unknown>(route: string, directory?: string): Promise<T> {
  const url = new URL(route, harness().engine)
  if (directory) url.searchParams.set("directory", directory)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`engine GET ${route}: ${response.status} ${await response.text()}`)
  return response.json() as Promise<T>
}

/** A GET of the engine as it answered: status and body text, error or not. */
export async function engineGet(route: string, directory?: string) {
  const url = new URL(route, harness().engine)
  if (directory) url.searchParams.set("directory", directory)
  const response = await fetch(url)
  return { status: response.status, text: await response.text() }
}

export type McpStatus = { status: string; error?: string }

/** The engine's MCP status map for a project. */
export function mcpStatus(project: string) {
  return engineJSON<Record<string, McpStatus>>("/mcp", project)
}

/** Removes a server through the engine's API, as cleanup after a test that ends before its own Remove. */
export async function removeServer(project: string, name: string) {
  const url = new URL(`/mcp/${encodeURIComponent(name)}`, harness().engine)
  url.searchParams.set("directory", project)
  await fetch(url, { method: "DELETE" })
}

/**
 * The integrations the app added to a project, as the engine keeps them: a file of the state folder named by the
 * project's path (config.ts integrationStore), never a file in the repository.
 */
export function integrationStore(project: string): { mcp?: Record<string, Record<string, unknown>> } | undefined {
  const folder = path.join(harness().root, "xdg/state/vector/integrations")
  const file = [project, realpathSync(project)]
    .map((root) =>
      path.join(folder, `${createHash("sha256").update(path.resolve(root)).digest("hex").slice(0, 32)}.json`),
    )
    .find((candidate) => existsSync(candidate))
  if (!file) return undefined
  return JSON.parse(readFileSync(file, "utf8"))
}

export function integrationText(project: string) {
  return JSON.stringify(integrationStore(project) ?? {})
}

/** The engine's MCP credential store (mcp-auth.json in its data folder), as text, or "" before anything is kept. */
export function credentialText() {
  const file = path.join(harness().root, "xdg/data/vector/mcp-auth.json")
  return existsSync(file) ? readFileSync(file, "utf8") : ""
}

/** The session the page shows, from its route: /<directory>/session/<id>. */
export async function openSessionID(page: Page) {
  await expect(page).toHaveURL(/\/session\/ses_[A-Za-z0-9]+/)
  return new URL(page.url()).pathname.match(/\/session\/(ses_[A-Za-z0-9]+)/)![1]
}

export type EnginePart = {
  type: string
  text?: string
  synthetic?: boolean
  tool?: string
  state?: { status: string; input?: Record<string, unknown>; output?: string; error?: string }
}
export type EngineMessage = { info: { id: string; role: string }; parts: EnginePart[] }

export function sessionMessages(sessionID: string) {
  return engineJSON<EngineMessage[]>(`/session/${sessionID}/message`)
}

/** The tools a chat request offered the model. */
export function toolNames(hit: Hit) {
  const tools = Array.isArray(hit.body.tools) ? hit.body.tools : []
  return tools.flatMap((tool: { function?: { name?: unknown } }) =>
    typeof tool?.function?.name === "string" ? [tool.function.name] : [],
  )
}

/** Every message text of a request joined, the system prompt and tool results included. */
export function allText(hit: Hit) {
  return messagesOf(hit.body)
    .map((message) => textOf(message))
    .join("\n")
}

/**
 * From an opened project's Home, a new session, as helpers' newSession, then waits until the session is steady: the sidebar (which shows inside a session, not on a
 * project's Home) offers its MCP item, and a second later the composer is still there. A new session sometimes falls
 * back to the project's Home a moment after its composer showed (reported as a product bug); the user then clicks New
 * session again, and so does this, at most twice, printing each fall-back with the page's navigations for the report.
 * A session whose sidebar is only slow to show, while the engine starts its folder, has not fallen back.
 */
export async function enterSession(page: Page) {
  // The new design has the message box on the page of the repository itself.
  if (await signature(page)) return newSession(page)
  const urls: string[] = []
  const record = (frame: { url(): string }) => {
    if (frame === page.mainFrame()) urls.push(frame.url().replace(/^https?:\/\/[^/]+/, ""))
  }
  page.on("framenavigated", record)
  const nav = page
    .locator("button[data-vector-nav-item]")
    .filter({ hasText: /^\s*MCP\s*$/, visible: true })
    .first()
  const home = page.getByRole("region", { name: "Recent sessions" })
  for (const attempt of [1, 2, 3]) {
    // helpers' newSession, with the button's exact name: a project that already has a session titled "New session"
    // (one an editor made over ACP) lists it in the same region, and the helper's locator then matches both.
    await home.getByRole("button", { name: "New session", exact: true }).click()
    await expect(composer(page)).toBeVisible()
    await expect(nav.or(home).first()).toBeVisible()
    await page.waitForTimeout(1_000)
    if (!(await home.isVisible())) break
    console.log(
      `[mcp-plugins] session fell back to Home (${test.info().title}, attempt ${attempt}): ${urls.join(" -> ")}`,
    )
  }
  page.off("framenavigated", record)
  await expect(composer(page)).toBeVisible()
  await expect(nav).toBeVisible()
}

/** Clicks an entry of the sidebar; the new design has it in the More menu, and opens it over Connected tools. */
async function openEntry(page: Page, name: "MCP" | "Plugins") {
  if (await signature(page)) {
    await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "More", exact: true }).click()
    return page.getByRole("menuitem", { name, exact: true }).click()
  }
  // The workspace layout and its navigation both carry the item; the user clicks the one on screen.
  await page
    .locator("button[data-vector-nav-item]")
    .filter({ hasText: new RegExp(`^\\s*${name}\\s*$`), visible: true })
    .first()
    .click()
}

/** Opens the MCP dialog from the sidebar's MCP item; returns it. */
export async function openMcpDialog(page: Page) {
  await openEntry(page, "MCP")
  const dialog = page.getByRole("dialog", { name: "MCPs" })
  await expect(dialog).toBeVisible()
  return dialog
}

/** Opens the Plugins dialog from the sidebar's Plugins item; returns it. */
export async function openPluginsDialog(page: Page) {
  await openEntry(page, "Plugins")
  const dialog = page.getByRole("dialog", { name: "Plugins" })
  await expect(dialog).toBeVisible()
  return dialog
}

/**
 * Opens the session header's Status popover on one of its tabs (MCP, LSP or Plugins). The new layout hides its button
 * until Settings > General > Server status is on, so this turns that on first, as a user who wants it does.
 */
export async function openStatus(page: Page, tab: RegExp) {
  if (await signature(page)) {
    await page.locator('[data-vxs-part="header-status"]').click()
    await page.getByRole("tab", { name: tab }).click()
    return page.getByRole("tabpanel").filter({ visible: true }).first()
  }
  const settings = await openSettings(page, "General")
  const toggle = settings.locator('[data-action="settings-show-status"] [data-component="switch"]')
  await expect(toggle, "Settings > General has a Server status switch").toBeVisible()
  if ((await toggle.getAttribute("data-checked")) === null) await toggle.locator('[data-slot="switch-control"]').click()
  await expect(toggle).toHaveAttribute("data-checked")
  await closeSettings(page)
  await page.getByRole("button", { name: "Status", exact: true }).first().click()
  await page.getByRole("tab", { name: tab }).click()
  return page.getByRole("tabpanel").filter({ visible: true }).first()
}

/**
 * Closes the MCP or the Plugins dialog with its close button, as a user does, and waits until it is gone. The new
 * design has Connected tools behind it, which closes too: then the session is there again.
 */
export async function closeDialog(dialog: Locator) {
  const screen = dialog.page().locator('[data-vxs-connections="screen"]')
  if (await dialog.isVisible())
    await dialog
      .locator('[data-slot="dialog-close-button"]')
      .or(dialog.getByRole("button", { name: /^Close (MCPs|Plugins)$/ }))
      .first()
      .click()
  await expect(dialog).toBeHidden()
  if (await screen.isVisible()) await screen.getByRole("button", { name: "Close Connected tools" }).click()
  await expect(screen).toHaveCount(0)
}

/** A field of the MCP dialog's forms: by its example in the old design, by its label in the new one. */
export function mcpField(dialog: Locator, form: "local" | "remote", field: "Name" | "Command" | "URL" | "Token") {
  const example = {
    Name: form === "local" ? "Name, e.g. filesystem" : "Name, e.g. github",
    Command: /^Command, e\.g\./,
    URL: "https://your-mcp-server.example/mcp",
    Token: "Bearer token environment variable, optional",
  }[field]
  return dialog
    .getByPlaceholder(example)
    .or(
      dialog
        .getByRole("form", { name: form === "local" ? "Local MCP command" : "Remote MCP URL" })
        .getByRole("textbox", { name: field === "Token" ? /^Bearer token/ : field, exact: field !== "Token" }),
    )
}

/** Opens the "Connect an MCP server" panel of the MCP dialog when it is closed. */
export async function openConnectPanel(dialog: Locator) {
  const toggle = dialog.getByRole("button", { name: "Connect an MCP server" })
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click()
  await expect(mcpField(dialog, "local", "Name")).toBeVisible()
}

/** Adds a local server from the MCP dialog's form, as a user types it. */
export async function addLocal(dialog: Locator, name: string, command: string) {
  await openConnectPanel(dialog)
  await mcpField(dialog, "local", "Name").fill(name)
  await mcpField(dialog, "local", "Command").fill(command)
  await dialog.getByRole("button", { name: "Add local server" }).click()
}

/** Adds a remote server from the MCP dialog's form. */
export async function addRemote(dialog: Locator, name: string, url: string, variable = "") {
  await openConnectPanel(dialog)
  await mcpField(dialog, "remote", "Name").fill(name)
  await mcpField(dialog, "remote", "URL").fill(url)
  await mcpField(dialog, "remote", "Token").fill(variable)
  await dialog.getByRole("button", { name: "Add remote server" }).click()
}

/** A configured server's row in the MCP dialog. */
export function mcpRow(dialog: Locator, name: string) {
  return dialog.locator(`[data-slot="list-item"][data-key="${name}"], [data-server="${name}"]`)
}

/** Removes a server with its row's button, which asks once more. */
export async function removeRow(row: Locator) {
  await row.getByRole("button", { name: /^Remove(?! server)/ }).click()
  await row.getByRole("button", { name: "Remove server?", exact: true }).click()
}

/**
 * Starts the sign-in of a server that waits for one: its row's switch, or, in the new design, where such a server is on
 * and its switch stops it, Authorize on its row of Connected tools behind the dialog. Returns the row to watch.
 */
export async function signIn(dialog: Locator, name: string) {
  const page = dialog.page()
  if (!(await signature(page))) {
    await flip(mcpRow(dialog, name))
    return mcpRow(dialog, name)
  }
  await dialog.getByRole("button", { name: "Close MCPs", exact: true }).click()
  await expect(dialog).toBeHidden()
  const row = page.locator(`[data-vxs-connections="screen"] [data-tool="mcp:${name}"]`)
  await row.getByRole("button", { name: `Authorize ${name}`, exact: true }).click()
  return row
}

/** Flips a row's or card's switch as a user clicks it. */
export async function flip(container: Locator) {
  await container
    .locator(
      '[data-component="switch"] [data-slot="switch-control"], [data-component="vxs-switch"] [data-slot="control"]',
    )
    .click()
}

/** The toast with this title, the newest when several show. */
export function toast(page: Page, title: string) {
  return page.getByText(title, { exact: true }).last()
}

/** Answers the repository trust dialog whenever the app shows it. */
export async function answerTrustWhenAsked(page: Page, answer: "trust" | "not now") {
  const dialog = page.getByRole("dialog", { name: "Trust this repository?" })
  const seen = { count: 0 }
  await page.addLocatorHandler(dialog, async () => {
    await dialog
      .getByRole("button", { name: answer === "trust" ? "Trust this repository" : "Not now", exact: true })
      .click()
    seen.count += 1
  })
  return {
    async answered() {
      await expect.poll(async () => seen.count > 0 || (await dialog.isVisible())).toBe(true)
      await expect(composer(page)).toBeVisible()
      expect(seen.count).toBe(1)
    },
  }
}

/** Writes files under a folder, creating their folders. */
export async function writeFiles(root: string, files: Record<string, string>) {
  await Promise.all(
    Object.entries(files).map(async ([name, content]) => {
      const file = path.join(root, name)
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, content)
    }),
  )
}

/**
 * A fake browser for the engine's OAuth sign-in: the xdg-open the engine runs reads $BROWSER on a computer without a
 * desktop, and this script fetches the authorization link with curl, following the issuer's redirect to the engine's
 * own callback, as a browser that signs straight in would. A file named browser-off beside it makes it fail as a
 * computer without a browser does. Every link it was given is in browser.log.
 */
export function fakeBrowser() {
  const dir = path.join(harness().root, "tmp", "mcp-plugins-browser")
  mkdirSync(dir, { recursive: true })
  const script = path.join(dir, "browser.sh")
  writeFileSync(
    script,
    [
      "#!/bin/sh",
      'dir="$(dirname "$0")"',
      'echo "$1" >> "$dir/browser.log"',
      '[ -e "$dir/browser-off" ] && exit 3',
      "exec curl -s -L --noproxy '*' --max-time 20 -o /dev/null \"$1\"",
      "",
    ].join("\n"),
  )
  chmodSync(script, 0o755)
  return {
    script,
    off: path.join(dir, "browser-off"),
    links: () => {
      const file = path.join(dir, "browser.log")
      return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : []
    },
  }
}

/**
 * A fake `npx` for catalog plugins: the engine runs `npx -y <package>` from its PATH, and this one starts the stdio
 * server instead, recording the package it was asked for and the key the plugin's form gave it. Put `bin` first on the
 * engine's PATH.
 */
export function fakeNpx() {
  const server = stdioServer()
  const bin = path.join(harness().root, "tmp", "mcp-plugins-bin")
  mkdirSync(bin, { recursive: true })
  const log = path.join(server.dir, "npx.log")
  writeFileSync(
    path.join(bin, "npx"),
    [
      "#!/bin/sh",
      `exec bun ${server.script} --log ${log} --label npx --env-name FIRECRAWL_API_KEY --npx "$@"`,
      "",
    ].join("\n"),
  )
  chmodSync(path.join(bin, "npx"), 0o755)
  return { bin, log }
}

export type RemoteRequest = { method: string; path: string; authorization?: string; rpc?: string; body?: string }

/**
 * An MCP server over HTTP on 127.0.0.1, answering as mcp-protocol.ts does. With `bearer`, a request without that token
 * gets 401. With `oauth`, it is its own OAuth issuer (protected resource metadata, authorization server metadata,
 * dynamic client registration, an authorize endpoint that signs straight in, and a token endpoint that checks PKCE) and
 * takes only the tokens it issued. `requests` is everything it received.
 */
export async function remoteMcp(options: { label: string; bearer?: string; oauth?: boolean }) {
  const requests: RemoteRequest[] = []
  const codes = new Map<string, { challenge: string; redirect: string }>()
  const issued = new Set<string>()
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on("data", (chunk: Buffer) => chunks.push(chunk))
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString()
      const url = new URL(request.url ?? "/", base.url)
      const seen: RemoteRequest = {
        method: request.method ?? "",
        path: url.pathname,
        authorization: request.headers.authorization,
        body,
      }
      requests.push(seen)
      const json = (status: number, value: unknown, headers: Record<string, string> = {}) =>
        response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(value))

      if (url.pathname.startsWith("/.well-known/oauth-protected-resource") && options.oauth)
        return json(200, { resource: `${base.url}/mcp`, authorization_servers: [base.url] })
      if (
        (url.pathname === "/.well-known/oauth-authorization-server" ||
          url.pathname === "/.well-known/openid-configuration") &&
        options.oauth
      )
        return json(200, {
          issuer: base.url,
          authorization_endpoint: `${base.url}/authorize`,
          token_endpoint: `${base.url}/token`,
          registration_endpoint: `${base.url}/register`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
        })
      if (url.pathname === "/register" && request.method === "POST" && options.oauth)
        return json(201, {
          ...(JSON.parse(body || "{}") as Record<string, unknown>),
          client_id: "acceptance-client",
          client_id_issued_at: Math.floor(Date.now() / 1000),
        })
      if (url.pathname === "/authorize" && options.oauth) {
        const redirect = url.searchParams.get("redirect_uri") ?? ""
        const challenge = url.searchParams.get("code_challenge") ?? ""
        if (url.searchParams.get("code_challenge_method") !== "S256" || !challenge || !redirect)
          return json(400, { error: "invalid_request" })
        const code = randomBytes(12).toString("hex")
        codes.set(code, { challenge, redirect })
        const target = new URL(redirect)
        target.searchParams.set("code", code)
        target.searchParams.set("state", url.searchParams.get("state") ?? "")
        return response.writeHead(302, { location: target.toString() }).end()
      }
      if (url.pathname === "/token" && request.method === "POST" && options.oauth) {
        const form = new URLSearchParams(body)
        const grant = codes.get(form.get("code") ?? "")
        const verifier = form.get("code_verifier") ?? ""
        const challenge = createHash("sha256").update(verifier).digest("base64url")
        if (form.get("grant_type") !== "authorization_code" || !grant || grant.challenge !== challenge)
          return json(400, { error: "invalid_grant" })
        codes.delete(form.get("code") ?? "")
        const access = `acceptance-access-${randomBytes(8).toString("hex")}`
        issued.add(access)
        return json(200, { access_token: access, token_type: "Bearer", expires_in: 3600 })
      }
      if (url.pathname !== "/mcp") return json(404, { error: "not found" })
      if (request.method !== "POST") return response.writeHead(405).end()

      const presented = request.headers.authorization?.replace(/^Bearer\s+/i, "")
      if (options.bearer && presented !== options.bearer) return json(401, { error: "invalid_token" })
      if (options.oauth && (!presented || !issued.has(presented)))
        return json(
          401,
          { error: "invalid_token" },
          {
            "www-authenticate": `Bearer resource_metadata="${base.url}/.well-known/oauth-protected-resource/mcp"`,
          },
        )
      const message = JSON.parse(body) as Rpc
      seen.rpc = message.method
      const reply = answer(message, options.label)
      if (!reply) return response.writeHead(202).end()
      return json(200, reply)
    })
  })
  const base = { url: "" }
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  base.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    base: base.url,
    url: `${base.url}/mcp`,
    requests,
    issued,
    calls: () => requests.filter((item) => item.rpc === "tools/call"),
    close: () =>
      new Promise<void>((resolve) => {
        if (!server.listening) return resolve()
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

// The engine's config as the harness gives it (global-setup.ts engineConfig), so the CLI sees the same provider.
function cliConfig(extra: Record<string, unknown>) {
  return {
    model: "scripted/test-model",
    small_model: "scripted/test-model",
    provider: {
      scripted: {
        name: "Scripted",
        id: "scripted",
        env: [],
        npm: "@ai-sdk/openai-compatible",
        models: {
          "test-model": {
            id: "test-model",
            name: "Test Model",
            attachment: false,
            reasoning: false,
            temperature: false,
            tool_call: true,
            release_date: "2025-01-01",
            limit: { context: 100_000, output: 10_000 },
            cost: { input: 0, output: 0 },
            options: {},
          },
        },
        options: { apiKey: "acceptance", baseURL: `${harness().model}/v1` },
      },
    },
    ...extra,
  }
}

// The run's own isolated environment, as global-setup.ts gives the engine: no key or token from the shell, the
// temporary HOME and XDG folders, and a dead proxy for anything not on loopback. The mark lets the harness stop it.
function cliEnv(extra: Record<string, unknown> = {}): Record<string, string> {
  const root = harness().root
  const dead = "http://127.0.0.1:9"
  return {
    PATH: process.env.PATH ?? "",
    LANG: "C.UTF-8",
    NO_COLOR: "1",
    HOME: path.join(root, "home"),
    XDG_CONFIG_HOME: path.join(root, "xdg/config"),
    XDG_DATA_HOME: path.join(root, "xdg/data"),
    XDG_STATE_HOME: path.join(root, "xdg/state"),
    XDG_CACHE_HOME: path.join(root, "xdg/cache"),
    TMPDIR: path.join(root, "tmp"),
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
    VECTOR_CONFIG_CONTENT: JSON.stringify(cliConfig(extra)),
    VECTOR_DISABLE_MODELS_FETCH: "true",
    VECTOR_MODELS_PATH: path.join(root, "models-api.json"),
    VECTOR_DISABLE_AUTOUPDATE: "true",
    VECTOR_DISABLE_LSP_DOWNLOAD: "true",
    VECTOR_BRAIN_EMBED: "off",
    VECTOR_ACCEPTANCE_PROCESS: `${root}#cli`,
  }
}

// The engine's bunfig.toml preloads, resolved from its folder, as global-setup.ts passes them to the engine.
function preloads(env: Record<string, string>) {
  const script = `
    const dir = process.argv.at(-1)
    const config = Bun.TOML.parse(await Bun.file(dir + "/bunfig.toml").text())
    console.log([config.preload ?? []].flat().map((name) => Bun.resolveSync(name, dir)).join("\\n"))
  `
  const result = spawnSync("bun", ["--no-install", "-e", script, engineDir], {
    cwd: env.HOME,
    env,
    encoding: "utf8",
  })
  if (result.status !== 0) throw new Error(`Could not resolve the engine's preloads: ${result.stderr}`)
  return result.stdout.split("\n").filter(Boolean)
}

function spawnVector(args: string[], cwd: string, config: Record<string, unknown>, extra: Record<string, string> = {}) {
  const env = { ...cliEnv(config), ...extra }
  return spawn(
    "bun",
    [
      "--no-install",
      ...preloads(env).map((file) => `--preload=${file}`),
      "run",
      "--conditions=browser",
      path.join(engineDir, "src/index.ts"),
      ...args,
    ],
    { cwd, env, stdio: ["pipe", "pipe", "pipe"] },
  )
}

/**
 * vectordev.ai's Playbooks on loopback, for the account whose token is `account`: the listing, and the files it links
 * to on the download host. It is an https server with a certificate made for the run, behind a proxy that tunnels those
 * two hosts to it and refuses every other. `env` sends the engine or the CLI there, signed in to that account; the
 * install itself is the product's own.
 */
export async function playbookSite(account: string, playbooks: { name: string; version: string; body: string }[]) {
  const hosts = ["vectordev.ai", "files.vectordev.ai"]
  const dir = path.join(harness().root, "tmp", token("playbook-site"))
  mkdirSync(dir, { recursive: true })
  const cert = path.join(dir, "site.pem")
  const key = path.join(dir, "site-key.pem")
  const made = spawnSync(
    "openssl",
    [
      ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=Vector acceptance site"],
      ...["-keyout", key, "-out", cert, "-addext", `subjectAltName=${hosts.map((host) => `DNS:${host}`).join(",")}`],
    ],
    { encoding: "utf8" },
  )
  if (made.status !== 0) throw new Error(`Could not make the site's certificate: ${made.stderr}`)
  const downloads: { path: string; authorization?: string }[] = []
  const site = https.createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (request, response) => {
    const at = request.url ?? "/"
    if (request.headers.host === hosts[0] && at === "/api/account/playbooks") {
      if (request.headers.authorization !== `Bearer ${account}`) return void response.writeHead(401).end()
      response.writeHead(200, { "content-type": "application/json" })
      return void response.end(
        JSON.stringify(
          playbooks.map((item) => ({
            name: item.name,
            version: item.version,
            sha256: createHash("sha256").update(item.body).digest("hex"),
            url: `https://${hosts[1]}/${item.name}.json`,
          })),
        ),
      )
    }
    const file = playbooks.find((item) => request.headers.host === hosts[1] && at === `/${item.name}.json`)
    if (!file) return void response.writeHead(404).end()
    downloads.push({ path: at, authorization: request.headers.authorization })
    response.writeHead(200, { "content-type": "application/json" }).end(file.body)
  })
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve))
  const sockets = new Set<net.Socket>()
  const proxy = http.createServer((_request, response) => void response.writeHead(502).end())
  proxy.on("connect", (request, client: net.Socket, head: Buffer) => {
    client.on("error", () => client.destroy())
    if (!hosts.some((host) => request.url === `${host}:443`)) return client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n")
    const upstream = net.connect((site.address() as AddressInfo).port, "127.0.0.1", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n")
      upstream.write(head)
      upstream.pipe(client)
      client.pipe(upstream)
    })
    for (const socket of [client, upstream]) sockets.add(socket.on("close", () => sockets.delete(socket)))
    upstream.on("error", () => client.destroy())
    client.on("close", () => upstream.destroy())
  })
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve))
  const url = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
  return {
    env: { VECTOR_CLI_TOKEN: account, HTTPS_PROXY: url, https_proxy: url, NODE_EXTRA_CA_CERTS: cert },
    /** The files fetched so far, and any sign-in sent with them. */
    downloads: () => [...downloads],
    close: async () => {
      for (const socket of sockets) socket.destroy()
      site.closeAllConnections()
      proxy.closeAllConnections()
      await Promise.all([site, proxy].map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
    },
  }
}

/**
 * Runs `vector <args>` (the engine's CLI, from packages/engine/src/index.ts) in `cwd` with the run's isolated HOME and
 * data folder, and `env` on top. Bun directly: the run already holds the agents' serial lock.
 */
export async function vectorCli(args: string[], cwd: string, timeout = 90_000, env: Record<string, string> = {}) {
  const child = spawnVector(args, cwd, {}, env)
  child.stdin.end()
  const out = { stdout: "", stderr: "" }
  child.stdout.on("data", (chunk: Buffer) => (out.stdout += chunk.toString()))
  child.stderr.on("data", (chunk: Buffer) => (out.stderr += chunk.toString()))
  const timer = setTimeout(() => child.kill("SIGKILL"), timeout)
  const code = await new Promise<number | null>((resolve) => child.once("close", resolve)).finally(() =>
    clearTimeout(timer),
  )
  // The CLI prints its messages to stderr (cli/ui.ts println); `output` is what the user reads in the terminal.
  return { code, ...out, output: out.stdout + out.stderr }
}

export type AcpUpdate = { sessionId: string; update: Record<string, unknown> & { sessionUpdate: string } }
export type Acp = Awaited<ReturnType<typeof startAcp>>

/**
 * `vector acp --cwd <cwd>` as an editor runs it: newline-delimited JSON-RPC over its stdin and stdout. `request` sends a
 * method and waits for its answer; `updates` holds every session/update the agent sent; `answer` sets how the editor
 * answers a request the agent sends (session/request_permission and the like), and `asked` holds those requests.
 * `config` is merged into the CLI's own config, never the app engine's.
 */
export async function startAcp(cwd: string, config: Record<string, unknown> = {}) {
  const child: ChildProcessWithoutNullStreams = spawnVector(["acp", "--cwd", cwd], cwd, config)
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  const updates: AcpUpdate[] = []
  const asked: { method: string; params: Record<string, unknown> }[] = []
  const answers: Record<string, (params: Record<string, unknown>) => unknown> = {}
  const output = { stderr: "", exited: false }
  const counter = { next: 1 }
  const write = (value: unknown) => child.stdin.write(JSON.stringify(value) + "\n")
  child.stderr.on("data", (chunk: Buffer) => (output.stderr += chunk.toString()))
  child.once("exit", () => {
    output.exited = true
    for (const waiting of pending.values())
      waiting.reject(new Error(`vector acp exited:\n${output.stderr.slice(-2000)}`))
    pending.clear()
  })
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (!line.trim().startsWith("{")) return
    const message = JSON.parse(line) as {
      id?: number
      method?: string
      params?: Record<string, unknown>
      result?: unknown
      error?: { message: string; data?: unknown }
    }
    if (message.method && message.id !== undefined) {
      asked.push({ method: message.method, params: message.params ?? {} })
      const handler = answers[message.method]
      if (!handler) return write({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "not supported" } })
      return write({ jsonrpc: "2.0", id: message.id, result: handler(message.params ?? {}) })
    }
    if (message.method === "session/update") return void updates.push(message.params as AcpUpdate)
    if (message.method) return
    const waiting = pending.get(Number(message.id))
    if (!waiting) return
    pending.delete(Number(message.id))
    if (message.error) waiting.reject(new Error(`${message.error.message} ${JSON.stringify(message.error.data ?? "")}`))
    else waiting.resolve(message.result)
  })
  return {
    updates,
    asked,
    output,
    answer: (method: string, handler: (params: Record<string, unknown>) => unknown) => {
      answers[method] = handler
    },
    request: <T = Record<string, unknown>>(method: string, params: Record<string, unknown>, timeout = 90_000) => {
      const id = counter.next++
      const result = new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new Error(`vector acp did not answer ${method} in ${timeout} ms:\n${output.stderr.slice(-2000)}`))
        }, timeout)
        pending.set(id, {
          resolve: (value) => {
            clearTimeout(timer)
            resolve(value as T)
          },
          reject: (error) => {
            clearTimeout(timer)
            reject(error)
          },
        })
      })
      write({ jsonrpc: "2.0", id, method, params })
      return result
    },
    notify: (method: string, params: Record<string, unknown>) => write({ jsonrpc: "2.0", method, params }),
    /** Closes its stdin, as an editor does when it quits, and waits for it to exit; kills it after 15 seconds. */
    stop: async () => {
      if (output.exited) return
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()))
      child.stdin.end()
      const timer = setTimeout(() => child.kill("SIGKILL"), 15_000)
      await exited.finally(() => clearTimeout(timer))
    },
  }
}

/** The text of every agent_message_chunk of a session, joined. */
export function agentText(updates: AcpUpdate[], sessionId: string) {
  return updates
    .filter((item) => item.sessionId === sessionId && item.update.sessionUpdate === "agent_message_chunk")
    .map((item) => String((item.update.content as { text?: string } | undefined)?.text ?? ""))
    .join("")
}
