// A server's password that is added, changed or taken away in Settings counts from the next request on: no reload, the
// open chat stays as it is, and the other servers notice nothing. The servers are small fakes on this computer that
// really ask for the password.
// Run: bunx playwright test e2e/signature/server-password.spec.ts (CI only).
import http from "node:http"
import type { AddressInfo } from "node:net"
import { expect, test as base, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import scenario, { installScenario } from "../tools/signature-scenarios/base"
import { signatureStorage } from "./flag"

const directory = "/srv/packaging"
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*, authorization, x-vector-directory",
  "access-control-allow-methods": "*",
  "access-control-allow-private-network": "true",
}

async function fakeServer(id: string, title: string) {
  const streams = new Set<http.ServerResponse>()
  const time = { created: Date.now() - 60_000, updated: Date.now() - 60_000 }
  const session = { id, slug: id, projectID: "proj_box", directory, title, version: "dev", time }
  const state = {
    /** What it asks for, for the user name "vector"; nothing when empty. */
    password: "",
    /** Each request: its path and the password that came with it. */
    asked: [] as { path: string; password: string | undefined }[],
  }
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fake")
    if (request.method === "OPTIONS") return void response.writeHead(204, cors).end()
    const json = (body: unknown, status = 200) =>
      void response.writeHead(status, { ...cors, "content-type": "application/json" }).end(JSON.stringify(body))
    const sent = request.headers.authorization?.replace("Basic ", "")
    const password = sent && Buffer.from(sent, "base64").toString().replace("vector:", "")
    state.asked.push({ path: url.pathname, password })
    if (state.password && password !== state.password) return json({ error: "Unauthorized" }, 401)
    if (url.pathname === "/global/event") {
      response.writeHead(200, { ...cors, "content-type": "text/event-stream" })
      streams.add(response)
      response.on("close", () => streams.delete(response))
      return void response.write(
        `data: ${JSON.stringify({ payload: { id: "evt", type: "server.connected", properties: {} } })}\n\n`,
      )
    }
    if (url.pathname === "/global/health") return json({ healthy: true, version: "2.0.0" })
    if (url.pathname === "/session") return json([session])
    if (url.pathname === `/session/${id}`) return json(session)
    if (url.pathname === "/provider") return json({ all: [], connected: [], default: {} })
    if (["/global/config", "/config", "/provider/auth", "/mcp", "/session/status"].includes(url.pathname))
      return json({})
    return json([])
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const port = (server.address() as AddressInfo).port
  return Object.assign(state, {
    id,
    title,
    session,
    url: `http://127.0.0.1:${port}`,
    name: `127.0.0.1:${port}`,
    streams: () => state.asked.filter((item) => item.path === "/global/event").length,
    emit: (type: string, properties: unknown) =>
      streams.forEach((stream) =>
        stream.write(`data: ${JSON.stringify({ directory, payload: { id: "evt", type, properties } })}\n\n`),
      ),
    stop: () =>
      new Promise<void>((done) => {
        server.close(() => done())
        server.closeAllConnections()
      }),
  })
}
type Fake = Awaited<ReturnType<typeof fakeServer>>

const test = base.extend<{ box: Fake; other: Fake }>({
  box: async ({}, use) => {
    const fake = await fakeServer("ses_box", "Sign the nightly build")
    await use(fake)
    await fake.stop()
  },
  other: async ({}, use) => {
    const fake = await fakeServer("ses_other", "Pack the installer")
    await use(fake)
    await fake.stop()
  },
})

/** Opens the box's session, on its own server's address, with both servers in the list. */
async function open(page: Page, servers: Fake[], saved: string) {
  const setup = scenario()
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  for (const server of servers) await page.route(`${server.url}/**`, (route) => route.continue())
  const stored = JSON.parse(setup.storage["vector.global.dat:server"]!) as { projects: Record<string, unknown> }
  await page.addInitScript(
    (entries) => Object.entries(entries).forEach((entry) => localStorage.setItem(entry[0], entry[1])),
    signatureStorage({
      on: true,
      storage: {
        ...setup.storage,
        "vector.global.dat:server": JSON.stringify({
          ...stored,
          list: servers.map((server, index) =>
            index === 0 && saved
              ? { type: "http", http: { url: server.url, username: "vector", password: saved } }
              : server.url,
          ),
          projects: {
            ...stored.projects,
            ...Object.fromEntries(servers.map((server) => [server.url, [{ worktree: directory, expanded: true }]])),
          },
        }),
      },
    }),
  )
  await page.goto(`/server/${base64Encode(servers[0]!.url)}/session/${servers[0]!.id}`)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(title(page)).toHaveText(servers[0]!.title)
}

const title = (page: Page) => page.locator("[data-vector-session-title]").first()
const composer = (page: Page) => page.locator('[data-component="prompt-input"]').first()

async function edit(page: Page, server: Fake, change: (dialog: ReturnType<Page["getByRole"]>) => Promise<unknown>) {
  await page.getByRole("button", { name: "Settings", exact: true }).last().click()
  await page.getByRole("button", { name: "Environment & servers", exact: true }).click()
  const content = page.locator('[data-vxs-settings="content"]')
  await content.getByRole("button", { name: `Options for ${server.name}`, exact: true }).click()
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Edit server", exact: true })
  await change(dialog)
  await dialog.getByRole("button", { name: "Save", exact: true }).click()
  await expect(dialog).toHaveCount(0)
}

const cases = [
  { name: "added", before: "", after: "first-Pa55" },
  { name: "changed", before: "first-Pa55", after: "second-Pa55" },
  { name: "taken away", before: "first-Pa55", after: "" },
]

for (const item of cases)
  test(`a password ${item.name} counts at once, and nothing else notices`, async ({ page, box, other }) => {
    const seen: string[] = []
    page.on("console", (message) => seen.push(message.text()))
    page.on("request", (request) => seen.push(request.url()))
    box.password = item.before
    await open(page, [box, other], item.before)
    await expect(composer(page)).toBeVisible()
    await expect.poll(box.streams).toBeGreaterThan(0)
    // The sidebar has read the other server's lists for the first time.
    for (const path of ["/session", "/session/status", "/permission", "/question"])
      await expect.poll(() => other.asked.some((ask) => ask.path === path), { timeout: 20_000 }).toBe(true)
    await expect.poll(other.streams).toBe(1)
    await composer(page).fill("Also sign the beta")

    // The server's owner changes it first; from now on the old one is refused.
    box.password = item.after
    const quiet = other.asked.length
    const streams = other.streams()
    await edit(page, box, async (dialog) => {
      if (!item.after) return dialog.getByRole("button", { name: "No password", exact: true }).click()
      if (!item.before) await dialog.getByRole("button", { name: "Password set", exact: true }).click()
      await dialog.getByLabel("Password (optional)", { exact: true }).fill(item.after)
    })
    const from = box.asked.length

    // Its events arrive again, over a stream opened with the new password.
    await page.keyboard.press("Escape")
    await expect
      .poll(() => box.asked.slice(from - 1).some((ask) => ask.path === "/global/event"), { timeout: 10_000 })
      .toBe(true)
    await expect(async () => {
      box.emit("session.updated", { info: { ...box.session, title: "Signed and shipped" } })
      await expect(title(page)).toHaveText("Signed and shipped", { timeout: 500 })
    }).toPass({ timeout: 10_000 })
    expect(new Set(box.asked.slice(from).map((ask) => ask.password))).toEqual(new Set([item.after || undefined]))

    // The other server keeps its stream, gets no password and is not read again (its health is, every ten seconds).
    expect(other.streams()).toBe(streams)
    expect(other.asked.slice(quiet).filter((ask) => ask.path !== "/global/health")).toEqual([])
    expect(other.asked.filter((ask) => ask.password)).toEqual([])

    // What was being written is still there.
    await expect(composer(page)).toHaveText("Also sign the beta")
    const shown = await page.content()
    for (const password of [item.before, item.after].filter(Boolean))
      expect([...seen, shown].filter((text) => text.includes(password))).toEqual([])
  })
