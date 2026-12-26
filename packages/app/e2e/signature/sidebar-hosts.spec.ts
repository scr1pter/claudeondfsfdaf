// The app's own servers as hosts of the sidebar tree (audit finding 15): their repositories and sessions, what already
// runs there, the Hosts menu with three of them, and a row that opens on its own server. The other servers are small
// fakes on this computer, with a real event stream.
// Run: bunx playwright test e2e/signature/sidebar-hosts.spec.ts (CI only).
import http from "node:http"
import type { AddressInfo } from "node:net"
import { expect, test as base, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import scenario, { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

const directory = "/srv/packaging"
const WORKTREE = "/srv/worktrees/quiet-river"
const MINUTE = 60_000
const DAY = 1440 * MINUTE
const TREE = "vector.global.dat:shell.tree"

const session = (id: string, title: string, ago = 9 * MINUTE, folder = directory) => ({
  id,
  slug: id,
  projectID: "proj_box",
  directory: folder,
  title,
  version: "dev",
  time: { created: Date.now() - ago, updated: Date.now() - ago },
})
const shelve = (item: ReturnType<typeof session>) => ({ ...item, time: { ...item.time, archived: Date.now() } })
const nightly = () => session("ses_box", "Sign the nightly build")
/** Sessions from weeks ago, more than the first read brings. */
const old = () =>
  Array.from({ length: 120 }, (_, index) => session(`ses_old_${index}`, `Old build ${index}`, (40 + index) * DAY))
const ask = {
  id: "per_box",
  sessionID: "ses_ask",
  permission: "bash",
  // The marker the engine puts before a command after computer use is not for the reader.
  patterns: ["#after-screen make sign"],
  always: [],
  metadata: {},
}

async function fakeServer() {
  const streams = new Set<http.ServerResponse>()
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*, authorization, x-vector-directory",
    "access-control-allow-methods": "*",
    "access-control-allow-private-network": "true",
  }
  const state = {
    sessions: [nightly()] as ReturnType<typeof session>[],
    status: {} as Record<string, unknown>,
    permissions: [] as unknown[],
    /** How often reading one session is refused. */
    refuse: 0,
    /** The repository's worktrees. */
    sandboxes: [] as string[],
    /** The session list answers with an error: always, or for this folder. */
    broken: false as boolean | string,
    /** Holds back the answers to the lists, statuses, requests and changes until it resolves. */
    held: undefined as Promise<void> | undefined,
    read: [] as string[],
  }
  const send = (stream: http.ServerResponse, event: unknown) => stream.write(`data: ${JSON.stringify(event)}\n\n`)
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://fake")
    if (request.method === "OPTIONS") return void response.writeHead(204, cors).end()
    const json = (body: unknown, status = 200) =>
      void response.writeHead(status, { ...cors, "content-type": "application/json" }).end(JSON.stringify(body))
    state.read.push(url.pathname + url.search)
    if (url.pathname === "/global/event") {
      response.writeHead(200, { ...cors, "content-type": "text/event-stream" })
      streams.add(response)
      response.on("close", () => streams.delete(response))
      return void send(response, { payload: { id: "evt", type: "server.connected", properties: {} } })
    }
    if (url.pathname === "/global/health") return json({ healthy: true, version: "2.0.0" })
    if (url.pathname === "/session") {
      const folder = url.searchParams.get("directory") ?? directory
      if (state.broken === true || state.broken === folder) return json({ name: "UnknownError" }, 500)
      const list = state.sessions
        .filter((item) => item.directory === folder)
        .slice(0, Number(url.searchParams.get("limit") ?? 100))
      await state.held
      return json(list)
    }
    if (url.pathname === "/session/status" || url.pathname === "/permission") {
      const answer = url.pathname === "/permission" ? state.permissions : state.status
      await state.held
      return json(answer)
    }
    if (url.pathname === "/project" && state.sandboxes.length)
      return json([
        {
          id: "proj_box",
          worktree: directory,
          vcs: "git",
          time: { created: 0, updated: 0 },
          sandboxes: state.sandboxes,
        },
      ])
    const found = state.sessions.find((item) => url.pathname === `/session/${item.id}`)
    if (found && request.method === "PATCH") await state.held
    if (found && request.method === "GET" && state.refuse) {
      state.refuse--
      return json({ name: "UnknownError" }, 500)
    }
    if (found) return json(found)
    if (url.pathname === "/path") return json({ home: "/srv", directory: "/srv" })
    if (url.pathname === "/file" && url.searchParams.get("directory") === "/srv")
      return json([
        { name: "installer", path: "installer", absolute: "/srv/installer", type: "directory", ignored: false },
      ])
    if (url.pathname === "/provider") return json({ all: [], connected: [], default: {} })
    if (["/global/config", "/config", "/provider/auth", "/mcp"].includes(url.pathname)) return json({})
    return json([])
  })
  const listen = (port: number) => new Promise<void>((done) => server.listen(port, "127.0.0.1", done))
  await listen(0)
  const port = (server.address() as AddressInfo).port
  return Object.assign(state, {
    url: `http://127.0.0.1:${port}`,
    name: `127.0.0.1:${port}`,
    /** The reads of the session list: the recent ones, or all. */
    lists: (whole: boolean) =>
      state.read.filter((url) => url.startsWith("/session?") && /limit=50(&|$)/.test(url) !== whole).length,
    emit: (type: string, properties: unknown) =>
      streams.forEach((stream) => send(stream, { directory, payload: { id: "evt", type, properties } })),
    back: () => listen(port),
    stop: () =>
      new Promise<void>((done) => {
        server.close(() => done())
        server.closeAllConnections()
      }),
  })
}
type Fake = Awaited<ReturnType<typeof fakeServer>>

const test = base.extend<{ box: Fake; second: Fake }>({
  box: async ({}, use) => {
    const fake = await fakeServer()
    await use(fake)
    await fake.stop()
  },
  second: async ({}, use) => {
    const fake = await fakeServer()
    await use(fake)
    await fake.stop()
  },
})

/** A server that has been taken off the list. */
const GONE = "http://127.0.0.1:9"

async function open(page: Page, servers: Fake[], storage: Record<string, string> = {}, permissions?: unknown[]) {
  const setup = scenario()
  if (permissions) setup.mock.permissions = permissions
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  for (const server of servers) await page.route(`${server.url}/**`, (route) => route.continue())
  const saved = JSON.parse(setup.storage["vector.global.dat:server"]!) as { projects: Record<string, unknown> }
  await seedSignature(page, {
    on: true,
    storage: {
      ...setup.storage,
      "vector.global.dat:server": JSON.stringify({
        ...saved,
        list: servers.map((server) => server.url),
        projects: {
          ...saved.projects,
          [GONE]: saved.projects.local,
          ...Object.fromEntries(servers.map((server) => [server.url, [{ worktree: directory, expanded: true }]])),
        },
      }),
      ...storage,
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const host = (page: Page, name: string) =>
  page
    .locator('[data-vxs-part="tree-host"]')
    .filter({ has: page.locator('[data-vxs-part="tree-host-head"]', { hasText: name }) })
const row = (page: Page, name: string, label: string | RegExp) =>
  host(page, name).locator('[data-vxs-part="tree-row"]').getByRole("button", { name: label })
const hostsMenu = (page: Page) => page.locator('[data-component="vxs-tree-host"][aria-haspopup]').first()

test("a second server is a host, with what already runs and waits there", async ({ page, box }) => {
  box.sessions = [nightly(), session("ses_run", "Build the installer"), session("ses_ask", "Sign the disk image")]
  box.status = { ses_run: { type: "busy" }, ses_ask: { type: "busy" } }
  box.permissions = [ask]
  await open(page, [box])
  await expect(host(page, box.name).getByRole("button", { name: "packaging" })).toBeVisible()
  await expect(row(page, box.name, "Sign the nightly build, Done")).toBeVisible()
  await expect(row(page, box.name, "Build the installer, Running")).toBeVisible()
  await expect(row(page, box.name, /^Sign the disk image, Needs you: Wants to run make sign/)).toBeVisible()
  // Two hosts collapse on their own; the Hosts menu starts at three.
  await expect(hostsMenu(page)).toHaveCount(0)
})

test("its rows follow its events", async ({ page, box }) => {
  await open(page, [box])
  await expect(row(page, box.name, "Sign the nightly build, Done")).toBeVisible()
  box.emit("session.status", { sessionID: "ses_box", status: { type: "busy" } })
  await expect(row(page, box.name, "Sign the nightly build, Running")).toBeVisible()
  const made = session("ses_new", "Notarize", 0)
  box.sessions = [...box.sessions, made]
  box.emit("session.created", { sessionID: made.id, info: made })
  await expect(row(page, box.name, "Notarize, Done")).toBeVisible()
  box.emit("session.error", {
    sessionID: made.id,
    error: { name: "UnknownError", data: { message: "No certificate" } },
  })
  await expect(row(page, box.name, /^Notarize, Failed: No certificate/)).toBeVisible()
  box.emit("session.updated", { sessionID: made.id, info: { ...made, time: { ...made.time, archived: Date.now() } } })
  await expect(row(page, box.name, /^Notarize/)).toHaveCount(0)
  box.emit("session.deleted", { sessionID: "ses_box", info: nightly() })
  await expect(row(page, box.name, /^Sign the nightly build/)).toHaveCount(0)
})

test("a session there that failed after a Deny reads as failed, and one that was only denied does not", async ({
  page,
  box,
}) => {
  const denied = "The user rejected permission to use this specific tool call."
  const failure = (id: string, message: string) => ({
    directory,
    session: id,
    time: Date.now(),
    viewed: false,
    type: "error",
    error: { name: "UnknownError", data: { message } },
  })
  box.sessions = [nightly(), session("ses_denied", "Notarize")]
  await open(page, [box], {
    [`vector.global.dat:${box.url}\u0000notification`]: JSON.stringify({
      list: [failure("ses_box", denied), failure("ses_box", "No certificate"), failure("ses_denied", denied)],
    }),
  })
  await expect(row(page, box.name, /^Sign the nightly build, Failed: No certificate/)).toBeVisible()
  await expect(row(page, box.name, "Notarize, Done")).toBeVisible()
})

test("an archived session is listed there while it works or waits, and its helpers leave with it", async ({
  page,
  box,
}) => {
  const works = shelve(session("ses_run", "Build the installer"))
  box.sessions = [
    nightly(),
    works,
    shelve(session("ses_ask", "Sign the disk image")),
    shelve(session("ses_idle", "Idle")),
  ]
  box.status = { ses_run: { type: "busy" } }
  box.permissions = [ask]
  await open(page, [box])
  await expect(row(page, box.name, "Build the installer, Running, Archived")).toBeVisible()
  await expect(row(page, box.name, /^Sign the disk image, Needs you.*, Archived$/)).toBeVisible()
  await expect(row(page, box.name, /^Idle/)).toHaveCount(0)
  const helper = { ...session("ses_help", "Check the icons", 0), parentID: "ses_run" }
  const tell = (status: "busy" | "idle", sessionID: string) =>
    box.emit("session.status", { sessionID, status: { type: status } })
  tell("busy", helper.id)
  box.emit("session.created", { sessionID: helper.id, info: helper })
  await expect(row(page, box.name, "Check the icons, Running")).toBeVisible()
  tell("idle", helper.id)
  await expect(row(page, box.name, /^Check the icons/)).toHaveCount(0)
  tell("idle", works.id)
  await expect(row(page, box.name, /^Build the installer/)).toHaveCount(0)
  tell("busy", works.id)
  await expect(row(page, box.name, "Build the installer, Running, Archived")).toBeVisible()
  await expect(row(page, box.name, "Sign the nightly build, Done")).toBeVisible()
})

test("a helper is no row there when its archived session is too old to be in the list", async ({ page, box }) => {
  const parent = shelve(session("ses_far", "Far back", 300 * DAY))
  box.sessions = [nightly(), ...old(), parent]
  await open(page, [box])
  await expect(row(page, box.name, "Sign the nightly build, Done")).toBeVisible()
  const helper = { ...session("ses_help", "Check the icons", 0), parentID: parent.id }
  box.emit("session.created", { sessionID: helper.id, info: helper })
  await expect.poll(() => box.read.filter((url) => url.startsWith(`/session/${parent.id}`)).length).toBe(1)
  await expect(row(page, box.name, /^Check the icons/)).toHaveCount(0)
  box.emit("session.status", { sessionID: helper.id, status: { type: "busy" } })
  await expect(row(page, box.name, "Check the icons, Running")).toBeVisible()
})

test("the header's Live list on another server's session has that server's sessions only", async ({ page, box }) => {
  box.sessions = [nightly(), session("ses_run", "Build the installer"), session("ses_ask", "Sign the disk image")]
  box.status = { ses_run: { type: "busy" }, ses_ask: { type: "busy" } }
  box.permissions = [ask]
  await open(page, [box])
  await row(page, box.name, "Build the installer, Running").click()
  await expect(page).toHaveURL(new RegExp(`/server/${base64Encode(box.url)}/session/ses_run$`))
  await page.locator('[data-vxs-part="sidebar-chrome"] button').first().click()
  await page.locator('[data-vxs-part="live-pill"]').click()
  await expect(page.locator('[data-vxs-part="live-row-title"]')).toHaveText([
    "Sign the disk image",
    "Build the installer",
  ])
  const asked = box.read.map((url) => new URL(url, box.url).searchParams.get("directory"))
  expect(asked.filter((folder) => folder && folder !== directory)).toEqual([])
})

test("what happens while a server is read is not undone by its older answers", async ({ page, box }) => {
  box.sessions = [nightly(), session("ses_ask", "Sign the disk image")]
  box.status = { ses_box: { type: "busy" }, ses_ask: { type: "busy" } }
  box.permissions = [ask]
  const gate = Promise.withResolvers<void>()
  box.held = gate.promise
  await open(page, [box])
  // Both are on their way: what is asked for only after the events would rightly have the last word.
  for (const path of ["/permission", "/session/status"])
    await expect.poll(() => box.read.some((url) => url.startsWith(path))).toBe(true)
  const made = session("ses_new", "Notarize", 0)
  box.emit("session.status", { sessionID: "ses_box", status: { type: "idle" } })
  box.emit("permission.replied", { sessionID: "ses_ask", requestID: ask.id, reply: "once" })
  box.emit("session.created", { sessionID: made.id, info: made })
  // The app applies events in frames.
  await page.waitForTimeout(500)
  gate.resolve()
  await expect(row(page, box.name, "Sign the nightly build, Done")).toBeVisible()
  await expect(row(page, box.name, "Sign the disk image, Running")).toBeVisible()
  await expect(row(page, box.name, "Notarize, Done")).toBeVisible()
})

test("a repository whose first read failed is read again", async ({ page, box }) => {
  box.broken = true
  await open(page, [box])
  await expect.poll(() => box.lists(false)).toBeGreaterThan(0)
  box.broken = false
  await expect(row(page, box.name, "Sign the nightly build, Done")).toBeVisible({ timeout: 30_000 })
})

test("a server that comes back shows what changed meanwhile", async ({ page, box }) => {
  test.setTimeout(90_000)
  box.status = { ses_box: { type: "busy" } }
  await open(page, [box])
  await expect(row(page, box.name, "Sign the nightly build, Running")).toBeVisible()
  await box.stop()
  await expect(host(page, box.name).getByText(/^Offline\./)).toBeVisible({ timeout: 30_000 })
  box.status = {}
  box.sessions = [nightly(), session("ses_new", "Made while away", 0)]
  await box.back()
  await expect(row(page, box.name, "Made while away, Done")).toBeVisible({ timeout: 30_000 })
  await expect(row(page, box.name, "Sign the nightly build, Done")).toBeVisible()
})

test("Review goes to this computer's session while another server's session of the same id is open", async ({
  page,
  box,
}) => {
  const both = { ...ask, sessionID: "ses_warn" }
  box.sessions = [nightly(), session("ses_warn", "Warn, on the box")]
  box.permissions = [both]
  await open(page, [box], {}, [{ ...both, id: "per_mine", patterns: ["make here"] }])
  const mine = page.url()
  await row(page, box.name, /^Warn, on the box/).click()
  await expect(page).toHaveURL(new RegExp(`/server/${base64Encode(box.url)}/session/ses_warn$`))
  await expect(page.locator('[data-vxs-ask="permission"]')).toContainText("make sign")
  await page.getByRole("button", { name: "Review Warn on review model evidence" }).click()
  await expect(page).toHaveURL(mine)
  await expect(page.locator('[data-vxs-ask="permission"]')).toContainText("make here")
})

test("a row opens on its own server, and this computer's rows keep their marks, pins and links", async ({
  page,
  box,
}) => {
  const marks = [
    {
      type: "turn-complete",
      directory: "/Users/you/vector",
      session: "ses_installer",
      time: Date.now(),
      viewed: false,
    },
  ]
  // The same session on both servers: only the one on screen is the current row.
  box.sessions = [nightly(), session("ses_warn", "Warn, on the box")]
  await open(page, [box], { "vector.global.dat:notification": JSON.stringify({ list: marks }) })
  const mine = page.locator('[data-vxs-key="ses_installer"]')
  await expect(mine.getByRole("button", { name: /unread$/ })).toBeVisible()
  await expect(row(page, box.name, /^Warn, on the box/)).not.toHaveAttribute("aria-current", "page")
  await row(page, box.name, /^Warn, on the box/).click()
  await expect(page).toHaveURL(new RegExp(`/server/${base64Encode(box.url)}/session/ses_warn$`))
  await expect(row(page, box.name, /^Warn, on the box/)).toHaveAttribute("aria-current", "page")
  await expect(page.locator('[data-component="vxs-tree-row"][aria-current="page"]')).toHaveCount(1)
  await expect(mine.getByRole("button", { name: /unread$/ })).toBeVisible()

  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => void document.body.setAttribute("data-copied", text)
  })
  const choose = async (item: string) => {
    await mine.hover()
    await mine.locator('[data-vxs-part="tree-actions"] button').last().click()
    await page.getByRole("menuitem", { name: item, exact: true }).click()
  }
  await choose("Copy session link")
  await expect(page.locator("body")).toHaveAttribute("data-copied", /\/session\/ses_installer$/)
  expect(await page.locator("body").getAttribute("data-copied")).not.toContain(base64Encode(box.url))
  await expect(page.getByText("Session link copied", { exact: true })).toBeVisible()
  await choose("Pin")
  await expect(page.locator('[data-vxs-part="tree-pinned"]').getByText(/installer/)).toBeVisible()
})

test("a session of another server that is pinned stands in Pinned, says where it is and opens there", async ({
  page,
  box,
}) => {
  // The older one is in none of its server's lists; the last one is gone from that server.
  box.sessions = [nightly(), ...old(), session("ses_far", "Far back", 300 * DAY)]
  // A server that is busy for a moment: it is asked again.
  box.refuse = 1
  const pin = (server: string, id: string) => `${server}::${id}`
  const pinned = page.locator('[data-vxs-part="tree-pinned"] [data-component="vxs-tree-row"]')
  const names = () => pinned.evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-label")))
  await open(page, [box], {
    "vector.global.dat:shell.pinned": JSON.stringify({
      keys: [pin(box.url, "ses_far"), pin("local", "ses_installer"), pin(box.url, "ses_gone")],
    }),
  })
  await expect.poll(names).toEqual([`Far back, Done, ${box.name}`, expect.stringMatching(/installer.*, Done/)])

  await row(page, box.name, "Sign the nightly build, Done").click()
  await expect(page).toHaveURL(/ses_box$/)
  await page.locator('[data-vxs-part="session-menu-trigger"]').click()
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click()
  const own = pinned.filter({ hasText: "Sign the nightly build" })
  await expect(own).toHaveAttribute("aria-label", `Sign the nightly build, Done, ${box.name}`)
  await expect(own).toHaveAttribute("title", new RegExp(`^Sign the nightly build · Done · .* · ${box.name}$`))
  await expect(own).toHaveAttribute("aria-current", "page")
  await expect(pinned).toHaveCount(3)

  // It follows its session, and opens it on its own server.
  box.emit("session.status", { sessionID: "ses_box", status: { type: "busy" } })
  await expect(own).toHaveAttribute("aria-label", `Sign the nightly build, Running, ${box.name}`)
  await pinned.filter({ hasText: "Far back" }).click()
  await expect(page).toHaveURL(new RegExp(`/server/${base64Encode(box.url)}/session/ses_far$`))

  await own.click()
  await page.locator('[data-vxs-part="session-menu-trigger"]').click()
  await page.getByRole("menuitem", { name: "Unpin", exact: true }).click()
  await expect(own).toHaveCount(0)
  await expect(pinned).toHaveCount(2)
})

const pinHere = async (page: Page, box: Fake, storage?: Record<string, string>) => {
  await open(page, [box], storage)
  // A page whose address names no server.
  await page.goto("/")
  const pinned = page.locator('[data-vxs-part="tree-pinned"] [data-component="vxs-tree-row"]')
  const mine = page.locator('[data-vxs-part="tree-host"] [data-vxs-key="ses_warn"]')
  await page.getByRole("button", { name: /^Show \d+ more$/ }).click()
  await mine.hover()
  await mine.locator("[aria-haspopup]").click()
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click()
  await expect(pinned).toHaveText([/^Warn on review model evidence/])
  await page.addInitScript((url) => localStorage.setItem("vector.settings.dat:defaultServerUrl", url), box.url)
  await page.reload()
  // The box is "This computer" now, as a server on this machine that is selected.
  await expect(host(page, "This computer").getByRole("button", { name: "packaging" })).toBeVisible()
  await expect(pinned).toHaveText([/^Warn on review model evidence/])
  await pinned.click()
  await expect(page).toHaveURL(/\/server\/[^/]+\/session\/ses_warn$/)
  await expect(page).not.toHaveURL(new RegExp(base64Encode(box.url)))
}

test("a session pinned in the sidebar keeps its pin when another server is selected", ({ page, box }) =>
  pinHere(page, box))

test("it does too when the server selected last was no longer in the list", ({ page, box }) =>
  // The app uses the first one of the list then.
  pinHere(page, box, { "vector.settings.dat:defaultServerUrl": GONE }))

/** The open tabs, as "server session". */
const tabs = (page: Page) =>
  page.evaluate(() =>
    Object.entries(localStorage)
      .filter(([key]) => key.endsWith("tabs"))
      .flatMap(([, value]) => JSON.parse(value) as { server: string; sessionId?: string }[])
      .flatMap((tab) => (tab.sessionId ? [`${tab.server} ${tab.sessionId}`] : [])),
  )

test("Archive in the header of another server's session closes its tab, not this computer's", async ({ page, box }) => {
  // The same session is open on both servers.
  box.sessions = [nightly(), session("ses_warn", "Warn, on the box")]
  await open(page, [box])
  await expect.poll(async () => (await tabs(page)).filter((tab) => tab.endsWith("ses_warn"))).toHaveLength(1)
  const mine = await tabs(page)
  await row(page, box.name, /^Warn, on the box/).click()
  await expect.poll(() => tabs(page)).toContain(`${box.url} ses_warn`)
  await page.locator('[data-vxs-part="session-menu-trigger"]').click()
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click()
  await expect.poll(() => tabs(page)).not.toContain(`${box.url} ses_warn`)
  expect(await tabs(page)).toEqual(expect.arrayContaining(mine))
})

test("a server switched before Archive is answered: still the other server's tab, and nobody is moved", async ({
  page,
  box,
}) => {
  box.sessions = [nightly(), session("ses_warn", "Warn, on the box")]
  await open(page, [box])
  await expect.poll(async () => (await tabs(page)).filter((tab) => tab.endsWith("ses_warn"))).toHaveLength(1)
  const mine = await tabs(page)
  const home = new URL(page.url()).pathname
  await row(page, box.name, /^Warn, on the box/).click()
  await expect.poll(() => tabs(page)).toContain(`${box.url} ses_warn`)
  let answer = () => {}
  box.held = new Promise((done) => (answer = done))
  const asked = page.waitForRequest((request) => request.method() === "PATCH" && request.url().startsWith(box.url))
  await page.locator('[data-vxs-part="session-menu-trigger"]').click()
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click()
  await asked

  // Back to the same session on this computer, and only then the answer.
  await page.goBack()
  await expect.poll(() => new URL(page.url()).pathname).toBe(home)
  await expect(page.locator("[data-vector-session-title]").first()).not.toHaveText("Warn, on the box")
  answer()
  await expect.poll(() => tabs(page)).not.toContain(`${box.url} ses_warn`)
  expect(await tabs(page)).toEqual(expect.arrayContaining(mine))
  expect(new URL(page.url()).pathname).toBe(home)
})

test("another server's rows have no menus, which would act on the current one", async ({ page, box }) => {
  await open(page, [box])
  const session = host(page, box.name).locator('[data-vxs-part="tree-row"]')
  await expect(session).toHaveCount(1)
  await session.hover()
  await expect(session.locator('[data-vxs-part="tree-actions"]')).toHaveCount(0)
  const repository = host(page, box.name).locator('[data-vxs-part="tree-project"]')
  await repository.hover()
  await expect(repository.locator('[data-vxs-part="tree-actions"]')).toHaveCount(0)
  await repository.getByRole("button").click()
  await expect(session).toHaveCount(0)
})

test("three servers bring the Hosts menu, and it says which one is offline", async ({ page, box, second }) => {
  await second.stop()
  await open(page, [box, second])
  await hostsMenu(page).click()
  const menu = page.getByRole("menu", { name: "Hosts" })
  await expect(menu.getByRole("menuitemradio", { name: new RegExp(`${second.name}.*offline`, "i") })).toBeVisible({
    timeout: 15_000,
  })
  await menu.getByRole("menuitemradio", { name: new RegExp(box.name) }).click()
  await expect(row(page, box.name, "Sign the nightly build, Done")).toBeVisible()
  await second.back()
})

test("older sessions are read when Show more is pressed, not before, and a failed read can be tried again", async ({
  page,
  box,
}) => {
  box.sessions = [nightly(), ...old()]
  await open(page, [box])
  // That server says that there are older ones, not how many.
  const more = host(page, box.name).getByRole("button", { name: "Show more", exact: true })
  await expect(more).toBeVisible()
  expect(box.lists(true)).toBe(0)
  box.broken = true
  await more.click()
  await expect.poll(() => box.lists(true)).toBe(1)
  await expect(more).toBeVisible()
  box.broken = false
  await more.click()
  await expect(host(page, box.name).getByText("Old build 119")).toBeVisible()
  expect(box.lists(true)).toBe(2)
  await expect(more).toHaveCount(0)
})

test("a worktree that cannot be read there folds no other rows, and its line stays", async ({ page, box }) => {
  const tree = Array.from({ length: 60 }, (_, index) =>
    session(`ses_tree_${index}`, `Tree build ${index}`, (40 + index) * DAY, WORKTREE),
  )
  box.sandboxes = [WORKTREE]
  box.sessions = [nightly(), ...old(), session("ses_tree", "Trim the installer", MINUTE, WORKTREE), ...tree]
  await open(page, [box])
  const more = host(page, box.name).getByRole("button", { name: "Show more", exact: true })
  await expect(row(page, box.name, "Sign the nightly build, Done")).toBeVisible()
  await expect(row(page, box.name, "Trim the installer, Done")).toBeVisible()
  await expect(more).toBeVisible()
  box.broken = WORKTREE
  await more.click()
  await expect(host(page, box.name).getByText("Old build 119", { exact: true })).toBeVisible()
  await expect(more).toBeVisible()
  box.broken = false
  await more.click()
  await expect(host(page, box.name).getByText("Tree build 59", { exact: true })).toBeVisible()
  await expect(host(page, box.name).getByText("Old build 119", { exact: true })).toBeVisible()
  await expect(more).toHaveCount(0)
})

test("Add server and Pair a phone open where servers and phones are set up", async ({ page, box, second }) => {
  // The desktop app, on an account that may use Remote.
  await open(page, [box, second], {
    "vector.signature.sample.v1": JSON.stringify({ settings: { pages: { remote: true } } }),
  })
  const settings = page.locator('[data-vxs-settings="root"]')
  await hostsMenu(page).click()
  await page.getByRole("menuitem", { name: "Add server" }).click()
  await expect(settings.getByRole("heading", { level: 1, name: "Servers", exact: true })).toBeVisible()
  await expect(settings.getByText(box.name).first()).toBeVisible()
  // Settings takes the whole window.
  await settings.getByRole("button", { name: "Back to Vector" }).click()
  await expect(settings).toHaveCount(0)
  await hostsMenu(page).focus()
  await page.keyboard.press("Enter")
  await page.getByRole("menuitem", { name: "Pair a phone" }).focus()
  await page.keyboard.press("Enter")
  await expect(settings.getByRole("heading", { level: 1, name: "Remote", exact: true })).toBeVisible()
})

test("a right click inside the Hosts menu opens no second menu", async ({ page, box, second }) => {
  await open(page, [box, second])
  const menu = page.getByRole("menu", { name: "Hosts" })
  await page.locator('[data-component="vxs-tree-host"]').first().click()
  await menu.getByRole("menuitemradio").first().click({ button: "right" })
  // Time enough for the second one to come.
  await page.waitForTimeout(300)
  await expect(page.getByRole("menu", { name: "View options" })).toHaveCount(0)
  await expect(menu).toBeVisible()
})

test("without the Remote page the Hosts menu has no Pair a phone", async ({ page, box, second }) => {
  await open(page, [box, second])
  await hostsMenu(page).click()
  await expect(page.getByRole("menuitem", { name: "Add server" })).toBeVisible()
  await expect(page.getByRole("menuitem", { name: "Pair a phone" })).toHaveCount(0)
})

test("Mark all read in a server's View menu reads that server's sessions and no others", async ({ page, box }) => {
  const mark = (id: string, folder: string) => ({
    type: "turn-complete",
    directory: folder,
    session: id,
    time: Date.now(),
    viewed: false,
  })
  await open(page, [box], {
    "vector.global.dat:notification": JSON.stringify({ list: [mark("ses_installer", "/Users/you/vector")] }),
    [`vector.global.dat:${box.url}\u0000notification`]: JSON.stringify({ list: [mark("ses_box", directory)] }),
  })
  const here = page.getByRole("button", { name: /^Shorten Windows installer progress copy.*unread$/ })
  const there = page.getByRole("button", { name: /^Sign the nightly build.*unread$/ })
  await expect(here).toHaveCount(1)
  await expect(there).toHaveCount(1)
  const head = host(page, box.name).locator('[data-vxs-part="tree-host-head"]')
  await head.hover()
  await head.locator('[data-component="vxs-tree-view"]').click()
  await page.getByRole("menuitem", { name: "Mark all read" }).click()
  // The rows behind an open menu are hidden from a look by role: wait until it is gone, then see both rows.
  await expect(page.locator('[role="menu"]')).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Sign the nightly build, Done", exact: true })).toBeVisible()
  await expect(here).toHaveCount(1)
})

test("Mark all read on one server keeps what was marked as unread on another", async ({ page, box }) => {
  await open(page, [box], { [TREE]: JSON.stringify({ unread: ["ses_installer", "ses_box"] }) })
  const here = page.getByRole("button", { name: /^Shorten Windows installer progress copy.*unread$/ })
  await expect(here).toHaveCount(1)
  const head = page.locator('[data-vxs-part="tree-host-head"]').first()
  await head.hover()
  await head.locator('[data-component="vxs-tree-view"]').click()
  await page.getByRole("menuitem", { name: "Mark all read" }).click()
  await expect(page.locator('[role="menu"]')).toHaveCount(0)
  await expect(here).toHaveCount(0)
  await expect
    .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}").unread, TREE))
    .toEqual(["ses_box"])
})

test("a host picked by keyboard leaves the focus on the Hosts button that is then drawn", async ({
  page,
  box,
  second,
}) => {
  await open(page, [box, second])
  await hostsMenu(page).press("Enter")
  const item = page.getByRole("menuitemradio", { name: new RegExp(`^${box.name}`) })
  await expect(item).toBeVisible()
  await item.press("Enter")
  await expect(page.locator('[role="menu"]')).toHaveCount(0)
  await expect(hostsMenu(page)).toContainText(box.name)
  await expect(hostsMenu(page)).toBeFocused()
  await page.keyboard.press("Enter")
  await page.getByRole("menuitemradio", { name: "All hosts" }).press("Enter")
  await expect(page.locator('[role="menu"]')).toHaveCount(0)
  await expect(page.locator('[data-vxs-part="tree-host"]')).toHaveCount(3)
  await expect(page.locator('[data-component="vxs-tree-host"]:focus')).toHaveCount(1)
})

/** The drafts there are, as "server folder". */
const drafts = (page: Page) =>
  page.evaluate(() =>
    Object.entries(localStorage)
      .filter(([key]) => key.endsWith("tabs"))
      .flatMap(([, value]) => JSON.parse(value) as { type: string; server: string; directory?: string }[])
      .flatMap((tab) => (tab.type === "draft" ? [`${tab.server} ${tab.directory}`] : [])),
  )
/** The "+" menu of a host, opened. The first host is this computer. */
async function add(page: Page, name: string | RegExp) {
  const head = page.locator('[data-vxs-part="tree-host-head"]').filter({ hasText: name })
  await head.hover()
  await head.getByRole("button", { name: /^New session on / }).click()
  const menu = page.locator('[data-vxs-sidebar-menu="host-add"]')
  await expect(menu).toBeVisible()
  return menu
}
const HERE = /This (Mac|computer)/
const own = "http://127.0.0.1:4096 /Users/you/vector"

test("New session in a host's + is made on that host, whichever one is on screen", async ({ page, box }) => {
  await open(page, [box])
  const theirs = `${box.url} ${directory}`
  const session = (menu: Awaited<ReturnType<typeof add>>) => menu.getByRole("menuitem", { name: /^New session on / })
  // This computer's session is open. The key stays where that one is, so only this host's row names it.
  const there = await add(page, box.name)
  await expect(session(there)).toHaveText(`New session on ${box.name}`)
  await session(there).click()
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  await expect.poll(() => drafts(page)).toEqual([theirs])

  // The other way round, with a session of that server on screen.
  await row(page, box.name, "Sign the nightly build, Done").click()
  await expect(page).toHaveURL(/ses_box$/)
  await session(await add(page, HERE)).click()
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  await expect.poll(() => drafts(page)).toEqual([theirs, own])
})

test("Open a folder in a host's + looks on that host, and opens it there", async ({ page, box }) => {
  await open(page, [box])
  await (await add(page, box.name)).getByRole("menuitem", { name: "Open a folder…" }).click()
  const dialog = page.getByRole("dialog", { name: "Open a folder" })
  await dialog.getByRole("radio", { name: "installer" }).click()
  await dialog.getByRole("button", { name: "Open", exact: true }).click()
  await expect.poll(() => drafts(page)).toEqual([`${box.url} /srv/installer`])
  await expect(host(page, box.name).getByRole("button", { name: "installer" })).toBeVisible()
})

test("New workspace is only in the + of the computer the agents run on, and starts from a repository there", async ({
  page,
  box,
}) => {
  await open(page, [box])
  const workspace = (menu: Awaited<ReturnType<typeof add>>) => menu.getByRole("menuitem", { name: "New workspace…" })
  await expect(workspace(await add(page, box.name))).toHaveCount(0)
  await page.keyboard.press("Escape")
  await row(page, box.name, "Sign the nightly build, Done").click()
  await expect(page).toHaveURL(/ses_box$/)
  await workspace(await add(page, HERE)).click()
  await expect.poll(() => drafts(page)).toEqual([own])
  await expect(page.getByRole("dialog", { name: "New isolated agent" })).toBeVisible()
})
