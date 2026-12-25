// The sidebar's list of sessions on a server that keeps its own (audit 1: 4, 33, 34, 35, 42 and 47): it comes from
// every folder of a repository, reaches every session the server has, follows what happens to them elsewhere, and
// says so when a read fails.
import { expect, test, type Locator, type Page, type Route } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { installScenario, minutes, projects, type Scenario } from "../tools/signature-scenarios/base"
import treeScenario from "../tools/signature-scenarios/sidebar"
import { seedSignature } from "./flag"

type Info = {
  id: string
  slug: string
  projectID: string
  directory: string
  title: string
  version: string
  time: { created: number; updated: number; archived?: number }
}

const codium = projects[1]!
const hands = projects[2]!
const WORKTREE = "/Users/you/.vector/worktrees/quiet-river"
const SECOND = "/Users/you/.vector/worktrees/tall-pine"

const session = (id: string, title: string, ago: number, rest: Partial<Info> = {}): Info => ({
  id,
  slug: id,
  projectID: codium.id,
  directory: codium.directory,
  title,
  version: "dev",
  time: { created: minutes(ago), updated: minutes(ago) },
  ...rest,
})
/** `count` sessions, the newest first, an hour apart. */
const many = (count: number, prefix: string, title: string, from: number, rest: Partial<Info> = {}) =>
  Array.from({ length: count }, (_, index) =>
    session(`${prefix}${String(index).padStart(3, "0")}`, `${title} ${index + 1}`, from + index * 60, rest),
  )
const archived = (row: Info): Info => ({ ...row, time: { ...row.time, archived: row.time.updated } })

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })

/**
 * What waits and what runs in the sample, without its sessions of this repository: its list is served without them. In a
 * list that an engine sent whole, a session that is not archived is there also when it asks, and "Show N more" counts on
 * that.
 */
function withoutOwn(setup: Scenario, directory: string) {
  const own = new Set(setup.mock.sessions.flatMap((row) => (row.directory === directory ? [row.id] : [])))
  return {
    permissions: (setup.mock.permissions as { sessionID: string }[]).filter((ask) => !own.has(ask.sessionID)),
    sessionStatus: Object.fromEntries(
      Object.entries(setup.mock.sessionStatus as Record<string, unknown>).filter(([id]) => !own.has(id)),
    ),
  }
}

/**
 * One repository's sessions as an engine keeps them. It lists a folder's own ones, the last changed first, at most
 * `limit` of them (100 when the app names no limit), and tells the page once about each change.
 */
function serve(
  rows: Info[],
  options: {
    project?: (typeof projects)[number]
    sandboxes?: string[]
    /** An engine from before the list could leave archived sessions out: it ignores the option. */
    old?: boolean
    /** What waits for an answer, by the folder it is asked in. */
    permissions?: Record<string, { sessionID: string; command: string }[]>
    /** What runs, by folder. */
    running?: Record<string, string[]>
    storage?: Record<string, string>
  } = {},
) {
  const project = options.project ?? codium
  const events: unknown[] = []
  const state = { down: false, broken: undefined as string | undefined, sandboxes: options.sandboxes ?? [] }
  const folders = () => [project.directory, ...state.sandboxes]
  const publish = (type: string, info: Info) =>
    events.push({ directory: info.directory, payload: { type, properties: { info: structuredClone(info) } } })
  const find = (id: string) => rows.find((row) => row.id === id)
  const update = (id: string, change: { title?: string; time?: { archived?: number } }, tell = true) => {
    const row = find(id)!
    row.title = change.title ?? row.title
    row.time = { ...row.time, ...change.time }
    if (tell) publish("session.updated", row)
    return row
  }
  const record = () => ({
    id: project.id,
    worktree: project.directory,
    vcs: "git",
    name: project.name,
    time: { created: minutes(10_000), updated: minutes(10_000) },
    sandboxes: state.sandboxes,
  })
  const asked = (route: Route, method = "GET") => {
    const request = route.request()
    if (request.method() !== method || !["fetch", "xhr"].includes(request.resourceType())) return
    return new URL(request.url())
  }

  return {
    state,
    change: (setup: Scenario): Scenario => ({
      ...setup,
      storage: { ...setup.storage, ...options.storage },
      mock: {
        ...setup.mock,
        ...withoutOwn(setup, project.directory),
        events: () => [...(setup.mock.events?.() ?? []), ...events.splice(0)],
      },
      setup: async (page, baseURL) => {
        await setup.setup?.(page, baseURL)
        await page.route(/\/session(?:\?|$)/, (route) => {
          const url = asked(route)
          const directory = url?.searchParams.get("directory") ?? ""
          if (!url || !folders().includes(directory)) return route.fallback()
          if (state.down || state.broken === directory)
            return json(route, { name: "UnknownError", data: { message: "The server is busy" } }, 500)
          const open = url.searchParams.get("archived") === "false" && !options.old
          // "Show more" reads the list page by page, each from where the last one ended.
          const cursor = Number(url.searchParams.get("cursor") ?? Infinity)
          return json(
            route,
            rows
              .filter((row) => row.directory === directory && !(open && row.time.archived))
              .filter((row) => row.time.updated < cursor)
              .sort((a, b) => b.time.updated - a.time.updated)
              .slice(0, Number(url.searchParams.get("limit") ?? 100)),
          )
        })
        await page.route(/\/session\/ses_[^/?]+(?:\?|$)/, (route) => {
          const id = new URL(route.request().url()).pathname.split("/").at(-1)!
          if (!id.startsWith("ses_x_")) return route.fallback()
          if (asked(route, "PATCH")) return json(route, update(id, route.request().postDataJSON()))
          if (!asked(route)) return route.fallback()
          const row = find(id)
          return row
            ? json(route, row)
            : json(route, { name: "NotFoundError", data: { message: "Session not found" } }, 404)
        })
        await page.route(/\/project(?:\?|$)/, async (route) => {
          if (!asked(route)) return route.fallback()
          return json(
            route,
            projects.map((item) => ({
              id: item.id,
              worktree: item.directory,
              vcs: "git",
              name: item.name,
              time: { created: minutes(10_000), updated: minutes(10_000) },
              sandboxes: item === project ? state.sandboxes : [],
            })),
          )
        })
        // What waits and what runs is each folder's own.
        const folder = (route: Route) => {
          const directory = asked(route)?.searchParams.get("directory")
          return directory && folders().includes(directory) ? directory : undefined
        }
        await page.route(/\/permission(?:\?|$)/, (route) => {
          const directory = folder(route)
          if (!directory) return route.fallback()
          return json(
            route,
            (options.permissions?.[directory] ?? []).map((ask) => ({
              id: `per_${ask.sessionID}`,
              sessionID: ask.sessionID,
              permission: "bash",
              patterns: [ask.command],
              always: [],
              metadata: {},
            })),
          )
        })
        await page.route(/\/session\/status(?:\?|$)/, (route) => {
          const directory = folder(route)
          if (!directory) return route.fallback()
          return json(
            route,
            Object.fromEntries((options.running?.[directory] ?? []).map((id) => [id, { type: "busy" }])),
          )
        })
      },
    }),
    /** Somebody else does it: another window, a phone, the command line. */
    rename: (id: string, title: string) => update(id, { title }),
    archive: (id: string) => update(id, { time: { archived: minutes(0) } }),
    remove: (id: string) => publish("session.deleted", rows.splice(rows.indexOf(find(id)!), 1)[0]!),
    /** The same while the page has no connection, so nothing tells it. */
    unheard: { rename: (id: string, title: string) => update(id, { title }, false) },
    connected: () => events.push({ directory: "global", payload: { type: "server.connected", properties: {} } }),
    /** Sessions that start in a repository of their own; the page hears of each. */
    start: (others: Info[]) => others.forEach((info) => publish("session.created", info)),
    addFolder: (directory: string) => {
      state.sandboxes = [...state.sandboxes, directory]
      events.push({ directory: "global", payload: { type: "project.updated", properties: record() } })
    },
  }
}

/** Every repository's rows are drawn. */
const expanded = {
  "vector.global.dat:server": JSON.stringify({
    projects: { local: projects.map((item) => ({ worktree: item.directory, expanded: true })) },
    lastProject: { local: projects[0]!.directory },
  }),
}

async function open(page: Page, server: ReturnType<typeof serve>, path?: string) {
  const setup = server.change(treeScenario())
  await page.clock.setFixedTime(new Date(minutes(0)))
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: true, storage: setup.storage })
  await page.goto(path ?? setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const names = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((list) => list.map((item) => item.getAttribute("aria-label")))
/** This repository's own rows: its sessions' ids start with ses_x_. */
const listed = (page: Page) =>
  names(page, '[data-vxs-part="tree-host"] [data-vxs-key^="ses_x_"] [data-component="vxs-tree-row"]')
const inLive = (page: Page) =>
  names(page, '[data-vxs-part="live"] [data-vxs-key^="ses_x_"] [data-component="vxs-tree-row"]')
const pinned = (page: Page) => names(page, '[data-vxs-part="tree-pinned"] [data-component="vxs-tree-row"]')
const row = (page: Page, id: string) => page.locator(`[data-vxs-part="tree-host"] [data-vxs-key="${id}"]`)
/** The line under a repository's rows that opens the rest. */
const more = (page: Page, directory = codium.directory) =>
  page.locator(`[data-vxs-key="${directory}"] ~ [data-vxs-part="tree-more"]`).first()

test("a repository lists the sessions of its worktrees too, and Live what waits or runs in them", async ({ page }) => {
  const server = serve(
    [
      session("ses_x_root", "Port the hover cards", 50),
      session("ses_x_tree", "Fix the scroll step", 40, { directory: WORKTREE }),
      session("ses_x_asks", "Push the scroll step", 30, { directory: WORKTREE }),
      session("ses_x_runs", "Test the scroll step", 20, { directory: WORKTREE }),
      session("ses_x_second", "Try another scroll step", 10, { directory: SECOND }),
    ],
    {
      sandboxes: [WORKTREE],
      permissions: { [WORKTREE]: [{ sessionID: "ses_x_asks", command: "git push" }] },
      running: { [WORKTREE]: ["ses_x_runs"] },
    },
  )
  await open(page, server)
  await expect.poll(() => listed(page)).toEqual(["Fix the scroll step, Done", "Port the hover cards, Done"])
  await expect
    .poll(() => inLive(page))
    .toEqual(["Push the scroll step, Needs you: Wants to run git push", "Test the scroll step, Running"])
  // A worktree that is made while the app is open brings its sessions along.
  server.addFolder(SECOND)
  await expect
    .poll(() => listed(page))
    .toEqual(["Try another scroll step, Done", "Fix the scroll step, Done", "Port the hover cards, Done"])
})

test("Show more reads every folder of the repository", async ({ page }) => {
  const server = serve(
    [
      session("ses_x_new", "Port the hover cards", 30),
      ...many(7, "ses_x_root_", "Root", 3000),
      ...many(9, "ses_x_tree_", "Worktree", 5000, { directory: WORKTREE }),
    ],
    { sandboxes: [WORKTREE] },
  )
  await open(page, server)
  await expect(more(page)).toHaveText("Show 16 more")
  await more(page).getByRole("button").click()
  await expect.poll(() => listed(page)).toHaveLength(17)
  await expect(page.getByRole("button", { name: /^Show \d+ (more|sessions)$/ }).filter({ hasText: "16" })).toHaveCount(
    0,
  )
})

test("Show more hands the keyboard to the first row it brought", async ({ page }) => {
  const server = serve([
    ...many(3, "ses_x_new_", "New", 30),
    ...many(8, "ses_x_old_", "Older", 3000),
    ...many(2, "ses_x_tree_", "Worktree", 5000, { directory: WORKTREE }),
  ])
  await open(page, server)
  await expect.poll(() => listed(page)).not.toHaveLength(0)
  const before = await listed(page)
  await more(page).getByRole("button").focus()
  await page.keyboard.press("Enter")
  await expect.poll(async () => (await listed(page)).length).toBeGreaterThan(before.length)
  const first = (await listed(page)).find((name) => !before.includes(name))!
  await expect(page.locator('[data-vxs-part="tree-host"]').getByRole("button", { name: first })).toBeFocused()
  // The next Tab goes on from there, not from the top of the window.
  await page.keyboard.press("Tab")
  await expect(page.locator('[data-vxs-part="tree-host"] :focus')).toHaveCount(1)
})

test("a row that Show more brought can be renamed and archived", async ({ page }) => {
  const server = serve([session("ses_x_new", "Port the hover cards", 30), ...many(8, "ses_x_old_", "Older", 3000)])
  await open(page, server)
  await more(page).getByRole("button", { name: "Show 8 more" }).click()
  await expect.poll(() => listed(page)).toHaveLength(9)
  const last = row(page, "ses_x_old_007")
  await last.hover()
  await last.getByRole("button", { name: "More for Older 8" }).click()
  await page.getByRole("menuitem", { name: "Rename" }).click()
  const field = page.getByRole("dialog").getByRole("textbox")
  await expect(field).toHaveValue("Older 8")
  await field.fill("Older 8, renamed")
  await page.keyboard.press("Enter")
  await expect(last.locator('[data-component="vxs-tree-row"]')).toHaveAccessibleName("Older 8, renamed, Done")
  const before = row(page, "ses_x_old_006")
  await before.hover()
  await before.getByRole("button", { name: "Archive Older 7" }).click()
  await expect(before).toHaveCount(0)
  await expect.poll(() => listed(page)).toHaveLength(8)
})

test("a row that Show more brought follows what happens to its session elsewhere", async ({ page }) => {
  const server = serve([session("ses_x_new", "Port the hover cards", 30), ...many(8, "ses_x_old_", "Older", 3000)])
  await open(page, server)
  await more(page).getByRole("button", { name: "Show 8 more" }).click()
  await expect.poll(() => listed(page)).toHaveLength(9)
  server.rename("ses_x_old_005", "Renamed on the phone")
  await expect(row(page, "ses_x_old_005").locator('[data-component="vxs-tree-row"]')).toHaveAccessibleName(
    "Renamed on the phone, Done",
  )
  server.archive("ses_x_old_006")
  await expect(row(page, "ses_x_old_006")).toHaveCount(0)
  server.remove("ses_x_old_007")
  await expect(row(page, "ses_x_old_007")).toHaveCount(0)
  await expect.poll(() => listed(page)).toHaveLength(7)
})

test("a row whose session the app has let go of can still be renamed and archived", async ({ page }) => {
  const server = serve([session("ses_x_new", "Port the hover cards", 30), session("ses_x_next", "Trim the copy", 40)], {
    storage: expanded,
  })
  await open(page, server)
  await expect.poll(() => listed(page)).toHaveLength(2)
  // The app keeps what it knows of 2,048 sessions: these push out the first ones it saw.
  const site = projects[3]!
  server.start(many(2100, "ses_y_", "Another", 60, { projectID: site.id, directory: site.directory }))
  await expect(more(page, site.directory)).toHaveText(/^Show 2\d{3} /)
  const next = row(page, "ses_x_next")
  await next.hover()
  await next.getByRole("button", { name: "More for Trim the copy" }).click()
  await page.getByRole("menuitem", { name: "Rename" }).click()
  await expect(page.getByRole("dialog").getByRole("textbox")).toHaveValue("Trim the copy")
  await page.keyboard.press("Escape")
  const first = row(page, "ses_x_new")
  await first.hover()
  await first.getByRole("button", { name: "Archive Port the hover cards" }).click()
  await expect(first).toHaveCount(0)
})

test("Show more says so when the server does not answer, stays, and works once it does", async ({ page }) => {
  const server = serve([session("ses_x_new", "Port the hover cards", 30), ...many(8, "ses_x_old_", "Older", 3000)])
  await open(page, server)
  const button = more(page).getByRole("button", { name: "Show 8 more" })
  const toast = page.getByText("Failed to load sessions for vector-codium")
  await expect(button).toBeVisible()
  server.state.down = true
  await button.click()
  await expect(toast).toBeVisible()
  await expect(button).toBeVisible()
  expect(await listed(page)).toEqual(["Port the hover cards, Done"])
  server.state.down = false
  await button.click()
  await expect.poll(() => listed(page)).toHaveLength(9)
})

test("a worktree that cannot be read keeps none of the other rows folded", async ({ page }) => {
  const server = serve(
    [
      session("ses_x_new", "Port the hover cards", 30),
      ...many(8, "ses_x_old_", "Older", 3000),
      session("ses_x_tree", "Fix the scroll step", 9000, { directory: WORKTREE }),
    ],
    { sandboxes: [WORKTREE] },
  )
  server.state.broken = WORKTREE
  await open(page, server)
  await expect(page.getByText("Failed to load sessions for quiet-river").first()).toBeVisible()
  await expect(more(page)).toHaveText("Show more")
  await more(page).getByRole("button").click()
  await expect.poll(() => listed(page)).toHaveLength(9)
  // The line stays for the worktree.
  await expect(more(page)).toHaveText("Show more")
  await more(page).getByRole("button").click()
  await expect.poll(() => listed(page)).toHaveLength(9)
  server.state.broken = undefined
  await more(page).getByRole("button").click()
  await expect.poll(() => listed(page)).toHaveLength(10)
  await expect(page.getByRole("button", { name: "Show more", exact: true })).toHaveCount(0)
})

test("a repository whose first read failed keeps a way to read it again", async ({ page }) => {
  const server = serve([session("ses_x_new", "Port the hover cards", 30), session("ses_x_old", "Older", 3000)])
  server.state.down = true
  await open(page, server)
  await expect(page.getByText("Failed to load sessions for vector-codium")).toBeVisible()
  const button = more(page).getByRole("button", { name: "Show sessions" })
  await expect(button).toBeVisible()
  server.state.down = false
  await button.click()
  await expect.poll(() => listed(page)).toEqual(["Port the hover cards, Done", "Older, Done"])
  await expect(button).toHaveCount(0)
})

test("Show more reaches every one of 250 sessions and gives no number it does not know", async ({ page }) => {
  const server = serve([session("ses_x_new", "Port the hover cards", 30), ...many(249, "ses_x_old_", "Older", 3000)])
  await open(page, server)
  // The app has read the newest only: more than that is all it knows.
  await expect(more(page)).toHaveText("Show more")
  await more(page).getByRole("button").click()
  await expect.poll(() => listed(page)).toHaveLength(250)
  await expect(row(page, "ses_x_old_248")).toHaveCount(1)
  await expect(page.getByRole("button", { name: "Show more", exact: true })).toHaveCount(0)
})

for (const old of [false, true])
  test(`archived sessions hide no older one${old ? ", also on a server that cannot leave them out" : ""}`, async ({
    page,
  }) => {
    const server = serve(
      [...many(80, "ses_x_gone_", "Archived", 30).map(archived), ...many(8, "ses_x_old_", "Older", 9000)],
      { old },
    )
    await open(page, server)
    await expect(more(page)).toHaveText(old ? "Show sessions" : "Show 8 sessions")
    await more(page).getByRole("button").click()
    await expect.poll(() => listed(page)).toEqual(Array.from({ length: 8 }, (_, index) => `Older ${index + 1}, Done`))
  })

test("a repository whose only session is an older one offers to show 1 session", async ({ page }) => {
  await open(page, serve([session("ses_x_old", "Older", 9000)]))
  await expect(more(page)).toHaveText("Show 1 session")
  await more(page).getByRole("button").click()
  await expect.poll(() => listed(page)).toEqual(["Older, Done"])
})

test("Pinned leaves out an archived session and follows one that changes elsewhere", async ({ page }) => {
  const server = serve(
    [
      ...many(6, "ses_x_new_", "New", 2000),
      session("ses_x_pin", "Release checklist", 9000),
      archived(session("ses_x_done", "Old release checklist", 9100)),
    ],
    {
      storage: {
        "vector.global.dat:shell.pinned": JSON.stringify({ keys: ["local::ses_x_done", "local::ses_x_pin"] }),
      },
    },
  )
  await open(page, server)
  await expect.poll(() => pinned(page)).toEqual(["Release checklist, Done"])
  server.rename("ses_x_pin", "Release 2 checklist")
  await expect.poll(() => pinned(page)).toEqual(["Release 2 checklist, Done"])
  server.archive("ses_x_pin")
  await expect.poll(() => pinned(page)).toEqual([])
})

for (const name of ["the folder's route", "the server's route"] as const)
  test(`Pin in the header of a session opened by ${name}, and in its row, are one pin`, async ({ page }) => {
    const server = serve([session("ses_x_pin", "Release checklist", 90), session("ses_x_other", "Hover cards", 95)], {
      storage: { "vector.global.dat:shell.pinned": JSON.stringify({ keys: [] }) },
    })
    const byServer = `/server/${base64Encode("http://127.0.0.1:4096")}/session/`
    const byFolder = `/${base64Encode(codium.directory)}/session/`
    const [here, there] = name === "the folder's route" ? [byFolder, byServer] : [byServer, byFolder]
    await open(page, server, `${here}ses_x_pin`)
    await expect(row(page, "ses_x_pin")).toBeVisible()
    const header = page.getByRole("button", { name: "More options", exact: true })
    const dots = row(page, "ses_x_pin").locator('[data-vxs-part="tree-actions"] button').last()
    const says = async (trigger: Locator, item: "Pin" | "Unpin") => {
      // A row draws its buttons once it has the focus.
      if (trigger === dots) await row(page, "ses_x_pin").locator('[data-component="vxs-tree-row"]').focus()
      await trigger.focus()
      await page.keyboard.press("Enter")
      await expect(page.getByRole("menuitem", { name: item, exact: true })).toBeVisible()
      await expect(page.getByRole("menuitem", { name: item === "Pin" ? "Unpin" : "Pin", exact: true })).toHaveCount(0)
    }
    const choose = async (trigger: Locator, item: "Pin" | "Unpin") => {
      await says(trigger, item)
      await page.getByRole("menuitem", { name: item, exact: true }).focus()
      await page.keyboard.press("Enter")
      await expect(page.getByRole("menu")).toHaveCount(0)
    }

    // By keyboard, in the header: the row says so too.
    await choose(header, "Pin")
    await expect.poll(() => pinned(page)).toEqual(["Release checklist, Done"])
    await expect(header).toBeFocused()
    await says(dots, "Unpin")
    await page.keyboard.press("Escape")

    // The other kind of route shows the same pin and takes it away.
    await page.evaluate((path) => {
      history.pushState(null, "", path)
      dispatchEvent(new PopStateEvent("popstate"))
    }, `${there}ses_x_pin`)
    await expect(row(page, "ses_x_pin").locator('[aria-current="page"]')).toBeVisible()
    await expect.poll(() => pinned(page)).toEqual(["Release checklist, Done"])
    await choose(header, "Unpin")
    await expect.poll(() => pinned(page)).toEqual([])

    // By keyboard in the row, then by mouse in the header.
    await choose(dots, "Pin")
    await expect.poll(() => pinned(page)).toEqual(["Release checklist, Done"])
    await header.click()
    await page.getByRole("menuitem", { name: "Unpin", exact: true }).click()
    await expect.poll(() => pinned(page)).toEqual([])
  })

test("a pinned session that is gone is not asked for again with every change", async ({ page }) => {
  const server = serve([session("ses_x_new", "Port the hover cards", 30)], {
    storage: { "vector.global.dat:shell.pinned": JSON.stringify({ keys: ["local::ses_x_gone"] }) },
  })
  const asked: string[] = []
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/session/ses_x_gone")) asked.push(request.url())
  })
  await open(page, server)
  const renamed = async (title: string) => {
    server.rename("ses_x_new", title)
    await expect.poll(() => listed(page)).toEqual([`${title}, Done`])
  }
  await renamed("Port the hover cards again")
  const before = asked.length
  expect(before).toBeGreaterThan(0)
  await renamed("One")
  await renamed("Two")
  await renamed("Three")
  expect(asked).toHaveLength(before)
})

test("what changed while the connection was down shows once it is back", async ({ page }) => {
  const server = serve([session("ses_x_new", "Port the hover cards", 30)])
  await open(page, server)
  server.connected()
  await expect.poll(() => listed(page)).toEqual(["Port the hover cards, Done"])
  server.unheard.rename("ses_x_new", "Renamed on the phone")
  server.connected()
  await expect.poll(() => listed(page)).toEqual(["Renamed on the phone, Done"])
})

test("next and previous repository go on from the one whose worktree is open", async ({ page }) => {
  const server = serve([session("ses_x_tree", "Trim the copy", 30, { projectID: hands.id, directory: WORKTREE })], {
    project: hands,
    sandboxes: [WORKTREE],
    storage: expanded,
  })
  await open(page, server, `/${base64Encode(WORKTREE)}/session/ses_x_tree`)
  await expect(row(page, "ses_x_tree").locator('[aria-current="page"]')).toHaveCount(1)
  const repository = page.locator('[data-vxs-part="new-dock"] [data-component="vxs-chip"][data-chip="project"]')
  await page.keyboard.press("Alt+Shift+ArrowDown")
  await expect(repository).toHaveText("vectordev.ai")
  await page.keyboard.press("Alt+Shift+ArrowUp")
  await expect(repository).toHaveText("vector-hands")
})
