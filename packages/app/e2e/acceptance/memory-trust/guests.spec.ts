import { existsSync, readdirSync, readFileSync } from "node:fs"
import { symlink } from "node:fs/promises"
import path from "node:path"
import type { Browser, Page } from "@playwright/test"
import { signature } from "../../utils/app"
import { openIn, type Design } from "../../utils/test"
import { openSessionID } from "../chat-core/support"
import {
  answerPermission,
  answers,
  composer,
  engineRequests,
  expect,
  harness,
  newSession,
  questionTakesAnswer,
  sendPrompt,
  test,
  transcript,
  waitForReply,
} from "../helpers"
import {
  ask,
  git,
  listen,
  loginOf,
  newComputer,
  newRepository,
  runVector,
  startInvite,
  stopVector,
  writeFiles,
  type Connection,
} from "./support-d"

// Feature 63: `vector invite` as two people use it. The owner starts it in a repository and sends the link; a guest
// opens the link in a browser of their own. Each test starts its own engine from the command line, on a computer of its
// own, and stops it. An invitation has no end date and no number of uses: its link works until the owner stops it.

/**
 * Somebody's own browser, for the links they open. The app under test comes from the run's web server, which knows the
 * run's engine by its address, so its requests go to the engine of the link opened last instead, otherwise unchanged.
 */
async function newBrowser(browser: Browser, design: Design | undefined) {
  const context = await browser.newContext({ baseURL: harness().app, viewport: { width: 1440, height: 900 } })
  await openIn(context, design)
  const seen = { engine: "", statuses: [] as number[], errors: [] as string[] }
  context.on("response", (response) => {
    if (response.url().startsWith(seen.engine)) seen.statuses.push(response.status())
  })
  context.on("weberror", (error) => seen.errors.push(error.error().stack ?? error.error().message))
  await context.route(`${harness().engine}/**`, (route) =>
    route.continue({ url: route.request().url().replace(harness().engine, seen.engine) }),
  )
  return {
    context,
    seen,
    /** Opens a link in a new tab. */
    open: async (link: string) => {
      seen.engine = new URL(link).origin
      const page = await context.newPage()
      // A first start opens the checklist of its design, and a person closes it.
      await page.addLocatorHandler(page.getByRole("heading", { name: /first steps/i }), () =>
        page.getByRole("button", { name: "Keep building" }).click(),
      )
      const started = page.getByRole("dialog", { name: "Getting started" })
      await page.addLocatorHandler(started, () => started.getByRole("button", { name: /^Close/ }).click())
      await page.goto(`/${new URL(link).hash}`)
      return page
    },
  }
}

/** The repositories the first page lists: cards in the old design, the sidebar's rows in the new one. */
function listed(page: Page) {
  return page.locator('.vector-home-project-card__main strong, [data-component="vxs-tree-project"] [data-slot="name"]')
}

/** Opens a listed repository. The new design has a new session of the one last used on its first page. */
async function openRepository(page: Page, name: string) {
  await expect(listed(page).filter({ hasText: name })).toBeVisible()
  if (await signature(page)) {
    await expect(page.getByRole("button", { name: `Repository: ${name}`, exact: true })).toBeVisible()
    return
  }
  await listed(page).filter({ hasText: name }).click()
  await expect(page.getByRole("heading", { name: "Give Vector one concrete outcome." })).toBeVisible()
}

async function closeRepository(page: Page, name: string) {
  if (await signature(page)) {
    await listed(page).filter({ hasText: name }).hover()
    await page.getByRole("button", { name: `More for ${name}`, exact: true }).click()
  }
  if (!(await signature(page)))
    await page
      .locator(".vector-home-project-card")
      .filter({ hasText: name })
      .getByRole("button", { name: "Repository actions" })
      .click()
  await page.getByRole("menuitem", { name: "Close repository" }).click()
}

/** Opens a conversation from the list of the open repository. */
async function openListed(page: Page, id: string, title: string) {
  const row = (await signature(page))
    ? page.locator(`[data-vxs-part="tree-row"][data-vxs-key="${id}"] button`)
    : page.getByRole("region", { name: "Recent sessions" }).getByText(title, { exact: true })
  await row.first().click()
  await expect(page).toHaveURL(new RegExp(`/session/${id}`))
}

const withLogin = (connection: Connection, username: string, password: string) => ({
  ...connection,
  login: { username, password },
})

const linkWith = (link: string, token: string) => {
  const url = new URL(link)
  url.hash = `auth_token=${token}`
  return url.toString()
}

test("the link lets a guest in to chat, and the owner answers in the same conversation", async ({
  browser,
  design,
  model,
}) => {
  test.setTimeout(240_000)
  const computer = await newComputer("guests")
  const directory = await newRepository(computer, "shared")
  const invite = await startInvite(computer, directory)
  try {
    const guest = await newBrowser(browser, design)
    const guestPage = await guest.open(invite.links.guest)
    // The link's password leaves the address bar at once, so it is not in a copied address or the history.
    await expect(guestPage).toHaveURL(/^[^#]*$/)
    await openRepository(guestPage, "shared")
    await newSession(guestPage)
    await model.text("The answer to the guest.")
    await sendPrompt(guestPage, "A question from the guest")
    await waitForReply(guestPage, "The answer to the guest.")
    const id = await openSessionID(guestPage)
    const login = invite.guest.login!
    const token = Buffer.from(`${login.username}:${login.password}`).toString("base64")
    const kept = await guestPage.evaluate(() =>
      JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]),
    )
    expect(kept).toContain("shared")
    expect(kept).not.toContain(login.password)
    expect(kept).not.toContain(token)
    expect(guestPage.url()).not.toContain(token)
    expect(guest.seen.statuses).not.toContain(401)

    const owner = await newBrowser(browser, design)
    const ownerPage = await owner.open(invite.links.owner)
    await openRepository(ownerPage, "shared")
    await openListed(ownerPage, id, "A question from the guest")
    await expect(answers(ownerPage).getByText("The answer to the guest.").first()).toBeVisible()
    await model.text("The answer to the owner.")
    await sendPrompt(ownerPage, "A question from the owner")
    await waitForReply(ownerPage, "The answer to the owner.")
    // The guest's page, left alone, shows both.
    await expect(
      transcript(guestPage).locator('[data-component="user-message"]').filter({ hasText: "A question from the owner" }),
    ).toBeVisible()
    await waitForReply(guestPage, "The answer to the owner.")
    const chats = await model.chats()
    expect(chats.map((hit) => hit.session)).toEqual([id, id])
    expect([...guest.seen.errors, ...owner.seen.errors]).toEqual([])
    await guest.context.close()
    await owner.context.close()
  } finally {
    await stopVector(invite.child)
  }
})

test("an invitation's link lists the shared repository", async ({ browser, design }) => {
  test.setTimeout(240_000)
  const computers = [await newComputer("guests"), await newComputer("guests")]
  const first = await startInvite(computers[0], await newRepository(computers[0], "first"))
  const second = await startInvite(computers[1], await newRepository(computers[1], "second"))
  // Shown by both designs while nothing is listed.
  const adding = (page: Page) =>
    page
      .getByRole("button", { name: "Add repository" })
      .or(page.getByRole("button", { name: "Open a folder…", exact: true }))
      .first()
  try {
    // A browser without repositories: the link's is there, for its guest and for its owner, and opens on request.
    for (const link of [first.links.guest, first.links.owner]) {
      const someone = await newBrowser(browser, design)
      const page = await someone.open(link)
      await expect(listed(page)).toHaveText(["first"])
      await openRepository(page, "first")
      expect(someone.seen.errors).toEqual([])
      await someone.context.close()
    }

    // The link of another invitation adds its own to a browser that has some, whose order stays.
    const guest = await newBrowser(browser, design)
    for (const [link, names] of [
      [first.links.guest, ["first"]],
      [second.links.guest, ["second", "first"]],
    ] as const) {
      const tab = await guest.open(link)
      await expect(listed(tab)).toHaveText([...names])
      await tab.close()
    }
    const answered = guest.context.waitForEvent("response", (response) => new URL(response.url()).pathname === "/path")
    const page = await guest.open(first.links.guest)
    await answered
    await expect(listed(page)).toHaveText(["second", "first"])
    // Once for each link opened: a repository the guest closes stays closed.
    const engine = engineRequests(page)
    await closeRepository(page, "first")
    await engine.settled()
    await expect(listed(page)).toHaveText(["second"])
    expect(guest.seen.errors).toEqual([])
    await guest.context.close()

    // Without the engine's answer the page comes up without a repository, as it does without an invitation.
    const unanswered = await newBrowser(browser, design)
    await unanswered.context.route(
      (url) => url.origin === harness().engine && url.pathname === "/path",
      (route) => route.fulfill({ status: 500, json: { message: "No folder" } }),
    )
    const bare = await unanswered.open(first.links.guest)
    await expect(adding(bare)).toBeVisible()
    await expect(listed(bare)).toHaveCount(0)
    expect(unanswered.seen.errors).toEqual([])
    await unanswered.context.close()
    const uninvited = await newBrowser(browser, design)
    const told = uninvited.context.waitForEvent("response", (response) => new URL(response.url()).pathname === "/path")
    const plain = await uninvited.open(harness().engine)
    expect((await told).status()).toBe(200)
    await expect(adding(plain)).toBeVisible()
    await expect(listed(plain)).toHaveCount(0)
    await uninvited.context.close()
  } finally {
    await Promise.all([first, second].map((invite) => stopVector(invite.child)))
  }
})

test("a shell command in a guest's conversation waits for the owner, whose answer the guest cannot give", async ({
  browser,
  design,
  model,
}) => {
  test.setTimeout(240_000)
  const computer = await newComputer("guests")
  const directory = await newRepository(computer, "shared")
  const invite = await startInvite(computer, directory, { config: { permission: { bash: "ask" } } })
  try {
    const guest = await newBrowser(browser, design)
    const guestPage = await guest.open(invite.links.guest)
    await openRepository(guestPage, "shared")
    await newSession(guestPage)
    const file = path.join(directory, "asked.txt")
    await model.tool("bash", { command: "echo ran > asked.txt", description: "Write asked.txt" }, "Wrote it.")
    await sendPrompt(guestPage, "Write asked.txt")
    const id = await openSessionID(guestPage)
    const waiting = async () =>
      (await ask(invite.owner, "GET", "/permission")).json<{ id: string; sessionID: string }[]>()
    await expect.poll(async () => (await waiting()).map((item) => item.sessionID)).toEqual([id])

    // The guest presses Allow once, and then asks the engine directly, by every route that answers.
    const dock = guestPage.locator(
      '[data-component="dock-prompt"][data-kind="permission"], [data-vxs-composer="permission"]',
    )
    const pressed = guestPage.waitForResponse(
      (response) => response.request().method() === "POST" && response.url().includes("/permission"),
    )
    await questionTakesAnswer(guestPage)
    await dock.getByRole("button", { name: "Allow once", exact: true }).click()
    expect((await pressed).status()).toBe(403)
    const request = (await waiting())[0].id
    const refused = [
      await ask(invite.guest, "POST", `/permission/${request}/reply`, { body: { reply: "once" } }),
      await ask(invite.guest, "POST", `/session/${id}/permissions/${request}`, { body: { response: "always" } }),
      await ask(invite.guest, "PATCH", `/session/${id}`, {
        body: { permission: [{ permission: "*", pattern: "*", action: "allow" }] },
      }),
    ]
    expect(refused.map((answer) => answer.status)).toEqual([403, 403, 403])
    expect((await waiting()).map((item) => item.id)).toEqual([request])
    expect(existsSync(file)).toBe(false)
    await expect(dock).toBeVisible()

    const owner = await newBrowser(browser, design)
    const ownerPage = await owner.open(invite.links.owner)
    await openRepository(ownerPage, "shared")
    await openListed(ownerPage, id, "Write asked.txt")
    await answerPermission(ownerPage, "once")
    await waitForReply(guestPage, "Wrote it.")
    await expect(dock).toBeHidden()
    expect(readFileSync(file, "utf8")).toBe("ran\n")
    expect([...guest.seen.errors, ...owner.seen.errors]).toEqual([])
    await guest.context.close()
    await owner.context.close()
  } finally {
    await stopVector(invite.child)
  }
})

test("a wrong, cut, changed or malformed link opens nothing", async ({ browser, design, model }) => {
  test.setTimeout(240_000)
  const computer = await newComputer("guests")
  const directory = await newRepository(computer, "shared")
  const invite = await startInvite(computer, directory)
  const { password } = invite.guest.login!
  try {
    // Two route groups check a login each with code of its own: those under /api and the rest.
    const refused = {
      "no login": { ...invite.guest, login: undefined },
      "no password": withLogin(invite.guest, "guest", ""),
      "a wrong password": withLogin(invite.guest, "guest", "wrong"),
      "a cut password": withLogin(invite.guest, "guest", password.slice(0, -1)),
      "a longer password": withLogin(invite.guest, "guest", `${password}x`),
      "a password with its case changed": withLogin(invite.guest, "guest", password.toUpperCase()),
      "a password with a line end": withLogin(invite.guest, "guest", `${password}\n`),
      "another name": withLogin(invite.guest, "Guest", password),
      "the owner's name with the guest's password": withLogin(invite.guest, invite.owner.login!.username, password),
      "the guest's name with the owner's password": withLogin(invite.guest, "guest", invite.owner.login!.password),
    }
    for (const [name, connection] of Object.entries(refused)) {
      for (const route of [
        "/session",
        "/project",
        "/config",
        "/file/content?path=README.md",
        "/global/event",
        "/event",
        "/api/session",
        "/api/event",
      ]) {
        const answer = await ask(connection, "GET", route)
        expect(answer.status, `${name}: GET ${route}`).toBe(401)
        expect(answer.text, `${name}: GET ${route}`).not.toContain("shared")
      }
      expect((await ask(connection, "POST", "/session", { body: {} })).status, `${name}: POST /session`).toBe(401)
    }
    // The login is a header's, never an address's, where a server or a proxy would log it.
    const token = Buffer.from(`guest:${password}`).toString("base64")
    expect(
      (await ask({ ...invite.guest, login: undefined }, "GET", `/session?auth_token=${encodeURIComponent(token)}`))
        .status,
    ).toBe(401)
    for (const authorization of [
      "Basic ???",
      `Basic ${btoa("guest")}`,
      `Bearer ${password}`,
      `Basic ${token.slice(0, 12)}`,
    ])
      expect(
        (await ask({ ...invite.guest, login: undefined }, "GET", "/session", { headers: { authorization } })).status,
        authorization.split(" ")[0],
      ).toBe(401)
    expect((await ask(invite.owner, "GET", "/session")).json()).toEqual([])

    for (const [name, link] of Object.entries({
      "a wrong password": linkWith(invite.links.guest, btoa("guest:wrong")),
      "a cut link": linkWith(invite.links.guest, token.slice(0, -6)),
      "not base64": linkWith(invite.links.guest, "%E2%98%83"),
      "an empty token": linkWith(invite.links.guest, ""),
    })) {
      const guest = await newBrowser(browser, design)
      const guestPage = await guest.open(link)
      await expect(guestPage, name).toHaveURL(/^[^#]*$/)
      await expect.poll(() => guest.seen.statuses.length, name).toBeGreaterThan(3)
      if (await signature(guestPage)) await expect(guestPage.getByText("Vector runtime is offline")).toBeVisible()
      expect([...new Set(guest.seen.statuses)], name).toEqual([401])
      expect(await guestPage.locator("body").innerText(), name).not.toContain("projects/shared")
      expect(guest.seen.errors, name).toEqual([])
      await guest.context.close()
    }
    expect(await model.hits()).toEqual([])
  } finally {
    await stopVector(invite.child)
  }
})

test("one link lets several guests in at once, each in a browser of their own", async ({ browser, design, model }) => {
  test.setTimeout(240_000)
  const computer = await newComputer("guests")
  const directory = await newRepository(computer, "shared")
  const invite = await startInvite(computer, directory)
  try {
    const guests = [await newBrowser(browser, design), await newBrowser(browser, design)]
    await model.queue(
      { text: "Answer for the first.", match: "Question of the first" },
      { text: "Answer for the second.", match: "Question of the second" },
    )
    const [one, two] = await Promise.all(guests.map((guest) => guest.open(invite.links.guest)))
    await Promise.all([one, two].map((page) => openRepository(page, "shared").then(() => newSession(page))))
    await sendPrompt(one, "Question of the first")
    await sendPrompt(two, "Question of the second")
    await waitForReply(one, "Answer for the first.")
    await waitForReply(two, "Answer for the second.")
    expect(await openSessionID(one)).not.toBe(await openSessionID(two))
    await expect(transcript(one)).not.toContainText("the second")
    await expect(transcript(two)).not.toContainText("the first")
    // The first of the same link leaves; the second goes on.
    await guests[0].context.close()
    await model.text("One more answer.")
    await sendPrompt(two, "Question after the other left")
    await waitForReply(two, "One more answer.")
    expect(guests.flatMap((guest) => guest.seen.errors)).toEqual([])
    expect(guests.flatMap((guest) => guest.seen.statuses)).not.toContain(401)
    await guests[1].context.close()
  } finally {
    await stopVector(invite.child)
  }
})

test("stopping the invitation ends it for everyone, and its link opens nothing of the next one", async ({
  browser,
  design,
  model,
}) => {
  test.setTimeout(300_000)
  const computer = await newComputer("guests")
  const directory = await newRepository(computer, "shared")
  const first = await startInvite(computer, directory)
  const started = [first]
  try {
    const guest = await newBrowser(browser, design)
    const guestPage = await guest.open(first.links.guest)
    await openRepository(guestPage, "shared")
    await newSession(guestPage)
    await model.queue({ text: "A reply that is still being written", hold: 60_000 })
    await sendPrompt(guestPage, "A long question")
    await expect(answers(guestPage).getByText("A reply that is still being written").first()).toBeVisible()
    const id = await openSessionID(guestPage)
    const streams = await Promise.all([listen(first.guest, "/event"), listen(first.guest, "/global/event")])
    expect(streams.map((stream) => stream.status)).toEqual([200, 200])

    // The owner presses Ctrl+C: open streams and the running reply end, and nothing listens any more.
    await stopVector(first.child)
    await Promise.all(streams.map((stream) => stream.closed))
    expect(first.child.signalCode).toBe("SIGINT")
    await expect(ask(first.guest, "GET", "/session")).rejects.toThrow()

    const second = await startInvite(computer, directory)
    started.push(second)
    expect(loginOf(second.links.guest).password).not.toBe(loginOf(first.links.guest).password)
    expect(loginOf(second.links.owner).password).not.toBe(loginOf(first.links.owner).password)
    for (const login of [first.guest.login, first.owner.login])
      for (const route of ["/session", "/file/content?path=README.md", "/global/event", "/event"])
        expect((await ask({ ...second.guest, login }, "GET", route)).status, `${login?.username} ${route}`).toBe(401)

    // The page the guest left open, once the next invitation answers at its address, is refused too.
    const before = guest.seen.statuses.length
    guest.seen.engine = second.url
    await expect.poll(() => guest.seen.statuses.slice(before).includes(401), { timeout: 60_000 }).toBe(true)
    expect(guest.seen.statuses.slice(before).filter((status) => status < 400)).toEqual([])
    await guest.context.close()
    const late = await newBrowser(browser, design)
    await late.open(linkWith(second.url, new URL(first.links.guest).hash.split("=")[1]))
    await expect.poll(() => late.seen.statuses.length).toBeGreaterThan(3)
    expect([...new Set(late.seen.statuses)]).toEqual([401])
    await late.context.close()

    // The next link opens the repository, and the owner still has what the first guest wrote.
    const next = await newBrowser(browser, design)
    const nextPage = await next.open(second.links.guest)
    await openRepository(nextPage, "shared")
    await newSession(nextPage)
    await expect(composer(nextPage)).toBeVisible()
    expect(next.seen.statuses).not.toContain(401)
    await next.context.close()
    const kept = await ask(second.owner, "GET", `/session/${id}/message`)
    expect(kept.status).toBe(200)
    expect(kept.text).toContain("A long question")
  } finally {
    await Promise.all(started.map((invite) => stopVector(invite.child)))
  }
})

test("a password the owner chose stays the owner's in every invitation, and the guest's is new each time", async () => {
  const computer = await newComputer("guests")
  const directory = await newRepository(computer, "shared")
  const chosen = { env: { VECTOR_SERVER_PASSWORD: "chosen by the owner: ä+/=" } }
  const first = await startInvite(computer, directory, chosen)
  await stopVector(first.child)
  const second = await startInvite(computer, directory, chosen)
  try {
    expect(loginOf(second.links.owner)).toEqual({ username: "vector", password: "chosen by the owner: ä+/=" })
    expect(second.links.guest).not.toContain(encodeURIComponent(btoa("chosen").slice(0, 8)))
    expect((await ask({ ...second.owner, login: first.owner.login }, "GET", "/session")).status).toBe(200)
    expect((await ask({ ...second.guest, login: first.guest.login }, "GET", "/session")).status).toBe(401)
    expect((await ask(second.guest, "GET", "/session")).status).toBe(200)
  } finally {
    await stopVector(second.child)
  }
})

test("a guest is refused what only the owner may do, and nothing of it happens", async () => {
  const computer = await newComputer("guests")
  const directory = await newRepository(computer, "shared")
  const other = await newRepository(computer, "other", { "private.txt": "of another repository\n" })
  const invite = await startInvite(computer, directory)
  try {
    const id = (await ask(invite.guest, "POST", "/session", { body: {} })).json<{ id: string }>().id
    const before = {
      config: readdirSync(computer.config, { recursive: true }).toSorted(),
      status: git(computer, directory, "status", "--porcelain"),
      head: git(computer, directory, "rev-parse", "HEAD"),
    }
    const refused: [method: string, route: string, body?: unknown][] = [
      ["POST", `/session/${id}/shell`, { agent: "build", command: "echo ran > by-guest.txt" }],
      ["POST", "/pty", { command: "touch", args: ["by-guest.txt"] }],
      ["PATCH", "/config", { username: "guest" }],
      ["PATCH", "/global/config", { username: "guest" }],
      ["PUT", "/auth/scripted", { type: "api", key: "of-the-guest" }],
      ["DELETE", "/auth/scripted"],
      ["POST", "/vcs/commit", { message: "By the guest" }],
      ["POST", "/instance/dispose"],
      ["POST", "/global/dispose"],
      ["GET", "/memory"],
      ["GET", "/zdr"],
      ["GET", "/local"],
    ]
    for (const [method, route, body] of refused)
      expect((await ask(invite.guest, method, route, { body })).status, `${method} ${route}`).toBe(403)
    expect(existsSync(path.join(directory, "by-guest.txt"))).toBe(false)
    expect(readdirSync(computer.config, { recursive: true }).toSorted()).toEqual(before.config)
    expect(git(computer, directory, "status", "--porcelain")).toBe(before.status)
    expect(git(computer, directory, "rev-parse", "HEAD")).toBe(before.head)
    expect((await ask(invite.owner, "GET", "/global/health")).status).toBe(200)

    // Whichever folder a guest names, it gets the shared repository, and no path leads out of it.
    for (const folder of [other, computer.home, path.join(directory, "../other"), "/"]) {
      const named = { ...invite.guest, directory: folder }
      expect((await ask(named, "GET", "/project/current")).json<{ worktree: string }>().worktree, folder).toBe(
        directory,
      )
      expect((await ask(named, "GET", "/file?path=")).text, folder).not.toContain("private.txt")
      expect((await ask(named, "GET", "/find/file?query=private")).json(), folder).toEqual([])
      expect((await ask(named, "POST", "/session", { body: {} })).json<{ directory: string }>().directory).toBe(
        directory,
      )
    }
    for (const file of ["../other/private.txt", path.join(other, "private.txt")]) {
      const answer = await ask(invite.guest, "GET", `/file/content?path=${encodeURIComponent(file)}`)
      expect(answer.status, file).toBeGreaterThanOrEqual(400)
      expect(answer.text, file).not.toContain("of another repository")
    }
  } finally {
    await stopVector(invite.child)
  }
})

test("an invitation from a folder inside a repository, or through a link to one, opens that folder", async () => {
  const computer = await newComputer("guests")
  const directory = await newRepository(computer, "shared", { "packages/app/inside.txt": "inside\n" })
  const plain = path.join(computer.home, "plain folder")
  const linked = path.join(computer.home, "linked")
  await writeFiles(plain, { "note.txt": "a note\n" })
  await symlink(plain, linked)
  for (const [start, folder, file, content] of [
    [path.join(directory, "packages/app"), path.join(directory, "packages/app"), "inside.txt", "inside\n"],
    [linked, plain, "note.txt", "a note\n"],
  ]) {
    const invite = await startInvite(computer, start)
    try {
      // The first page names no folder: the engine says which one it is.
      for (const someone of [invite.guest, invite.owner]) {
        const asks = { ...someone, directory: undefined }
        expect((await ask(asks, "GET", "/path")).json<{ directory: string }>().directory).toBe(folder)
        const files = (await ask(asks, "GET", "/file?path=")).json<{ name: string }[]>()
        expect(files.map((item) => item.name)).toEqual([file])
        expect((await ask(asks, "GET", `/file/content?path=${file}`)).json()).toMatchObject({ content })
        const session = (await ask(asks, "POST", "/session", { body: {} })).json<{ directory: string }>()
        expect(session.directory).toBe(folder)
      }
    } finally {
      await stopVector(invite.child)
    }
  }
})

test("a link for elsewhere is only printed for an address that keeps the password safe", async () => {
  const computer = await newComputer("guests")
  const directory = await newRepository(computer, "shared")
  for (const [address, reason] of [
    ["http://share.example.invalid", "--public-url must use HTTPS"],
    ["https://a:b@share.example.invalid", "--public-url must not contain credentials"],
    ["https://share.example.invalid/?x=1", "--public-url must not contain credentials, a query"],
    ["https://share.example.invalid/vector", "--public-url must be an origin without a path"],
    ["share", "URL"],
  ]) {
    const result = await runVector(computer, directory, ["invite", "--no-open", "--public-url", address])
    expect(result.code, address).toBe(1)
    expect(result.output, address).toContain(reason)
    expect(result.output, address).not.toContain("auth_token")
  }
  const open = await runVector(computer, directory, ["invite", "--no-open", "--hostname", "0.0.0.0"])
  expect(open.code).toBe(1)
  expect(open.output).toContain("--trusted-network")
  expect(open.output).not.toContain("auth_token")

  const invite = await startInvite(computer, directory, {
    args: ["--public-url", "https://share.example.invalid"],
  })
  try {
    // The guest's link leads to the tunnel with the login after the #, which a browser never sends; the owner's stays
    // on this computer, and so does the listener.
    const link = new URL(invite.links.guest)
    expect([link.origin, link.pathname, link.search]).toEqual(["https://share.example.invalid", "/", ""])
    expect(new URL(invite.links.owner).hostname).toBe("127.0.0.1")
    const local = { url: new URL(invite.links.owner).origin, directory }
    expect((await ask({ ...local, login: loginOf(invite.links.guest) }, "GET", "/session")).status).toBe(200)
    expect((await ask(local, "GET", "/session")).status).toBe(401)
  } finally {
    await stopVector(invite.child)
  }
})
