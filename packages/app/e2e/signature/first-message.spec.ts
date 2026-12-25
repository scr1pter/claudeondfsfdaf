// The first message of a new session (U53): the session opens whatever else the page reads meanwhile, and the stage is
// never empty on the way. The page once stayed on the new session screen for good: a read that started after Enter
// emptied the page while the session's own page was already on its way. That these reads no longer empty it is proved
// here; that a move ends on its page even when one does, in src/signature/frame/route-stage.test.tsx.
// Run: bunx playwright test e2e/signature/first-message.spec.ts (CI only).
import { expect, test, type Page, type Route } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/new-session"
import { planMessages } from "../tools/signature-scenarios/plan"
import { sessionHref } from "../utils/multiagent"
import { seedSignature } from "./flag"

const TEXT = "Warn when a finding has no evidence"
const cors = { "access-control-allow-origin": "*" }
const json = (body: unknown) => ({
  status: 200,
  contentType: "application/json",
  headers: cors,
  body: JSON.stringify(body),
})
const policy = {
  enabled: false,
  web: false,
  attested: [],
  forced: false,
  locked: false,
  held: [],
  problems: [],
  unreadable: [],
  legacy: [],
  review: { privacy: "standard", attested: [] },
  models: [],
}

/** With it on, the scenario's model has no agreement. */
const held = [
  {
    providerID: "vector-plan",
    modelID: "vector/codium-auto",
    name: "Codium Auto",
    status: "needs-agreement",
    refusal: "codium-unaccepted",
    why: "Codium has no agreement yet.",
    fix: "Pick a model marked Ready.",
  },
]

const session = () => ({
  id: "ses_new",
  slug: "new",
  projectID: "proj_vector",
  directory: scenario({}).directory,
  title: "New session",
  version: "dev",
  time: { created: Date.now(), updated: Date.now() },
})

/** The page's own reads name the folder; the sidebar's, which stands outside the page, names none. */
const ofPage = (url: string) => new URL(url).searchParams.has("directory")

/**
 * A new session. With `late` its engine reloads its settings while the first message makes the session, so the page
 * reads zero data retention for the first time then: that read is answered after the session was made. With `late` or
 * `hold` the session's messages wait for the test; with `hold` the session itself does too. `refuse` fails the message,
 * `unread` every read of the session's messages. `retention`: the engine has zero data retention from the start, and it
 * is off.
 */
async function open(
  page: Page,
  input: {
    on: boolean
    late?: boolean
    hold?: boolean
    refuse?: boolean
    unread?: boolean
    retention?: boolean
    /** The engine has every message it is asked for by its ID. */
    got?: boolean
    /** The engine keeps how each session asks, and is told before a message goes out. */
    modes?: boolean
  },
) {
  const setup = scenario({})
  const engine = { reloaded: false, told: false }
  const news: { payload: { type: string; properties: unknown } }[] = []
  const read = { started: Promise.withResolvers<void>(), answer: Promise.withResolvers<void>() }
  const messages = Promise.withResolvers<void>()
  const made = Promise.withResolvers<void>()
  await page.setViewportSize({ width: 1360, height: 860 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(
    page,
    {
      ...setup,
      mock: {
        ...setup.mock,
        capabilities: () => ({
          zeroDataRetention: !!input.retention || engine.reloaded,
          permissionMode: !!input.modes,
        }),
        eventRetry: 200,
        events: () => {
          if (!engine.reloaded || engine.told) return news.splice(0)
          engine.told = true
          return [{ payload: { type: "global.disposed", properties: {} } }]
        },
      },
    },
    test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
  )
  await page.route(/\/zdr(?:\?|$)/, async (route) => {
    // Before the reload it is the message's own question, which is answered at once.
    if (engine.reloaded && ofPage(route.request().url())) {
      read.started.resolve()
      await read.answer.promise
    }
    await route.fulfill(json(policy)).catch(() => undefined)
  })
  await page.route(/\/session(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    if (input.late) {
      engine.reloaded = true
      await read.started.promise
    }
    if (input.hold) await made.promise
    await route.fulfill(json(session()))
  })
  await page.route(/\/session\/ses_new\/message(?:\?|$)/, async (route) => {
    // The session's page is being made: only now may the late read end, and the messages come after it.
    read.answer.resolve()
    if (input.late || input.hold) await messages.promise
    if (input.unread)
      return route.fulfill({
        status: 500,
        headers: cors,
        json: { name: "UnknownError", data: { message: "The engine is still writing." } },
      })
    await route.fallback().catch(() => undefined)
  })
  const answers: string[] = []
  await page.route(/\/session\/ses_new\/message\/[^/?]+(?:\?|$)/, async (route) => {
    const messageID = new URL(route.request().url()).pathname.split("/").at(-1)!
    answers.push(messageID)
    if (input.got)
      return route.fulfill(json({ info: { id: messageID, sessionID: "ses_new", role: "user" }, parts: [] }))
    return route.fulfill({ status: 404, headers: cors, json: { name: "NotFoundError", data: { message: "Gone" } } })
  })
  const refused = Promise.withResolvers<void>()
  const sent: string[] = []
  await page.route(/\/session\/[^/]+\/prompt_async(?:\?|$)/, async (route) => {
    if (route.request().method() === "POST") sent.push(route.request().postDataJSON().messageID)
    if (!input.refuse) return route.fulfill({ status: 204, headers: cors, body: "" })
    await refused.promise
    await route.fulfill({ status: 500, headers: cors, body: "" })
  })
  await seedSignature(page, { on: input.on, storage: setup.storage })
  await page.goto(setup.paths["new-session"])
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.locator("[data-vxs-new-session]")).toHaveCount(input.on ? 1 : 0)
  await expect(box(page)).toBeFocused()
  return { read, messages, made, refused, answers, sent, news, other: setup.paths.session }
}

const box = (page: Page) => page.locator('[data-component="prompt-input"]')

/** Notes every moment the stage shows nothing at all, from now on. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const empty: string[] = []
    Object.assign(window, { emptyStage: empty })
    const stage = document.querySelector("[data-vector-main-stage]")!
    new MutationObserver(() => {
      if (!stage.textContent?.trim()) empty.push(location.pathname)
    }).observe(stage, { childList: true, subtree: true })
  })
const empty = (page: Page) => page.evaluate(() => (window as unknown as { emptyStage: string[] }).emptyStage)

async function send(page: Page) {
  await page.keyboard.type(TEXT)
  await watch(page)
  await page.keyboard.press("Enter")
}

async function expectSession(page: Page) {
  await expect(page).toHaveURL(/\/session\/ses_new$/)
  await expect(page.locator("[data-vxs-new-session]")).toHaveCount(0)
  await expect(page.locator('[data-component="user-message"]')).toContainText(TEXT)
}

/**
 * Sends the first message and holds the last question before it leaves until `answer`. `asked`: that was put. Its session
 * is being made by the time this returns: words typed before would make another message of it.
 */
async function sendHeld(page: Page, typed = false) {
  const asked = Promise.withResolvers<void>()
  const answer = Promise.withResolvers<boolean>()
  const made = page.waitForRequest((request) => request.method() === "POST" && /\/session(?:\?|$)/.test(request.url()))
  if (!typed) await send(page)
  if (typed) await page.keyboard.press("Enter")
  await made
  await page.route(/\/zdr(?:\?|$)/, async (route) => {
    asked.resolve()
    const on = await answer.promise
    await route.fulfill(json(on ? { ...policy, enabled: true, models: held } : policy)).catch(() => undefined)
  })
  return { asked: asked.promise, answer: (on = false) => answer.resolve(on) }
}

const pastePicture = (page: Page, name: string) =>
  page.evaluate(async (name) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 8, height: 8 })
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((data) => resolve(data!), "image/png"))
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([blob, name], name, { type: "image/png" }))
    document.activeElement!.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    )
  }, name)

/** Where the first message stands in each frame from now on, whenever that changes: the "box", the "chat", both or neither. */
const follow = (page: Page) =>
  page.evaluate((text) => {
    const places: string[] = []
    Object.assign(window, { messagePlaces: places })
    const holds = (selector: string) =>
      [...document.querySelectorAll<HTMLElement>(selector)].some((item) => item.innerText.includes(text))
    const look = () => {
      const chat = holds('[data-component="user-message"]') && "chat"
      const now = [chat, holds('[data-component="prompt-input"]') && "box"].filter(Boolean).join(" and ") || "nowhere"
      if (places.at(-1) !== now) places.push(now)
      requestAnimationFrame(look)
    }
    look()
  }, TEXT)
const followed = (page: Page) => page.evaluate(() => (window as unknown as { messagePlaces: string[] }).messagePlaces)

/** Within the window, as the browser's Back and Forward do: a load would forget the session this engine never lists. */
const go = (page: Page, path: string) =>
  page.evaluate((to) => {
    history.pushState({}, "", to)
    dispatchEvent(new PopStateEvent("popstate"))
  }, path)

for (const on of [true, false]) {
  const design = on ? "the new design" : "today's design"

  test(`${design}: the session opens although the page starts to read something after Enter`, async ({ page }) => {
    const { messages } = await open(page, { on, late: true })
    const late = page.waitForResponse((response) => /\/zdr\?/.test(response.url()) && ofPage(response.url()))
    await send(page)
    await (await late).finished()
    // The late answer is drawn before the messages come: the order that left the new session screen standing.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    messages.resolve()
    await expectSession(page)
    expect(await empty(page)).toEqual([])
  })

  test(`${design}: the stage is never empty between the first message and its session`, async ({ page }) => {
    await open(page, { on })
    await send(page)
    await expectSession(page)
    expect(await empty(page)).toEqual([])
  })

  // Three moments the box changes hands in: the session is being made, its page is being read, its page is drawn.
  test(`${design}: a next message typed without a pause while the first one opens its session is kept`, async ({
    page,
  }) => {
    const { messages, made } = await open(page, { on, hold: true })
    await send(page)
    await page.keyboard.type("Then name the file ", { delay: 30 })
    made.resolve()
    await page.keyboard.type("after the day it was made, ", { delay: 30 })
    await expect(box(page)).toHaveText("Then name the file after the day it was made,")
    // Without the session's messages today's design stays where it is; the new one is on the session's page already.
    await expect(page).toHaveURL(on ? /\/session\/ses_new$/ : /\/new-session\?/)
    messages.resolve()
    await page.keyboard.type("and tell me what you did with the rest of it", { delay: 30 })
    await expectSession(page)
    await expect(box(page)).toHaveText(
      "Then name the file after the day it was made, and tell me what you did with the rest of it",
    )
    await expect(box(page)).toBeFocused()
  })

  // The message still waits for its last question when its session's page is drawn: the box changes hands with it.
  test(`${design}: words, caret and pictures go on where they were when the session opens under a waiting message`, async ({
    page,
  }) => {
    const { messages, made } = await open(page, { on, hold: true, retention: true })
    const last = await sendHeld(page)
    await page.keyboard.type(" and name the file", { delay: 20 })
    await pastePicture(page, "before.png")
    // Back in front of "file", without a key that writes.
    for (const _ of "file") await page.keyboard.press("ArrowLeft")
    made.resolve()
    messages.resolve()
    await last.asked
    await expect(page).toHaveURL(/\/session\/ses_new$/)
    await expect(box(page)).toBeFocused()
    await page.keyboard.type("whole ", { delay: 20 })
    await expect(box(page)).toHaveText(`${on ? "" : TEXT} and name the whole file`)
    await pastePicture(page, "after.png")
    // The keys do not stop for the message that leaves.
    const typing = page.keyboard.type("new ", { delay: 60 })
    last.answer()
    await typing
    await expectSession(page)
    await expect.poll(() => box(page).innerText()).toBe(" and name the whole new file")
    await expect(page.getByText("before.png", { exact: true })).toHaveCount(1)
    await expect(page.getByText("after.png", { exact: true })).toHaveCount(1)
    await page.keyboard.type("test ")
    await expect.poll(() => box(page).innerText()).toBe(" and name the whole new test file")
  })

  test(`${design}: the engine told late how the session asks, both halves of a sentence keep their order`, async ({
    page,
  }) => {
    const { messages, made } = await open(page, { on, hold: true, modes: true })
    const mode = Promise.withResolvers<void>()
    await page.route(/\/session\/ses_new\/mode(?:\?|$)/, async (route) => {
      await mode.promise
      await route.fulfill(json(session()))
    })
    await send(page)
    await page.keyboard.type("Then name the file ")
    const asked = page.waitForRequest(/\/session\/ses_new\/mode(?:\?|$)/)
    made.resolve()
    messages.resolve()
    await asked
    await expect(page).toHaveURL(/\/session\/ses_new$/)
    await expect(box(page)).toBeFocused()
    await page.keyboard.type("after the day it was made, ")
    mode.resolve()
    await expect(box(page)).toHaveText("Then name the file after the day it was made,")
    await page.keyboard.type("and tell me")
    await expect(box(page)).toHaveText("Then name the file after the day it was made, and tell me")
    await expect(box(page)).toBeFocused()
  })

  test(`${design}: a word being composed when the session opens stays where it stands`, async ({ page }) => {
    const { messages, made } = await open(page, { on, hold: true, retention: true })
    const last = await sendHeld(page)
    await page.keyboard.type(", then ")
    const keys = await page.context().newCDPSession(page)
    await keys.send("Input.imeSetComposition", { text: "なま", selectionStart: 2, selectionEnd: 2 })
    made.resolve()
    messages.resolve()
    await last.asked
    await expect(page).toHaveURL(/\/session\/ses_new$/)
    await expect(box(page)).toBeFocused()
    await keys.send("Input.imeSetComposition", { text: "え", selectionStart: 1, selectionEnd: 1 })
    last.answer()
    await expectSession(page)
    await expect.poll(() => box(page).innerText()).toBe(", then なまえ")
    await keys.send("Input.insertText", { text: "の" })
    await expect.poll(() => box(page).innerText()).toMatch(/^, then なまえ?の$/)
  })

  test(`${design}: a first message that waits stands in its session's ${on ? "chat" : "box"}, where it can be stopped`, async ({
    page,
  }) => {
    const { messages, made } = await open(page, { on, hold: true, retention: true })
    const sent: string[] = []
    page.on("request", (request) => {
      if (/\/session\/[^/]+\/(?:prompt|message|command)/.test(request.url()) && request.method() === "POST")
        sent.push(request.url())
    })
    const last = await sendHeld(page)
    made.resolve()
    messages.resolve()
    await last.asked
    await expect(page).toHaveURL(/\/session\/ses_new$/)
    await expect(box(page)).toHaveText(on ? "" : TEXT)
    await expect(page.locator('[data-component="user-message"]')).toContainText(on ? [TEXT] : [])
    const send = page.locator('[data-action="prompt-submit"]')
    // The same words are the same message, which is on its way, and an empty box asks for nothing. An Enter that comes less than 700 ms after the app gave the
    // box its focus is taken for a second press of the button before, and does nothing at all.
    await page.waitForTimeout(800)
    await box(page).click()
    await page.keyboard.press("Enter")
    if (on) await send.click()
    if (!on) await page.keyboard.press("Escape")
    await expect(page.getByText("Your message was not sent", { exact: true })).toBeVisible()
    last.answer()
    await page.waitForTimeout(800)
    expect(sent).toEqual([])
    await expect(box(page)).toHaveText(TEXT)
    await box(page).click()
    await page.keyboard.press("Enter")
    await expectSession(page)
    await expect(box(page)).toHaveText("")
    await expect.poll(() => sent.length).toBe(1)
  })

  // The file map of a large repository, a new worktree: the message has left its box, and the engine has not heard of it.
  for (const got of [false, true])
    test(`${design}: a first message that waits when the page is killed ${got ? "is not there twice once the engine has it" : "is back in its box"}`, async ({
      page,
    }) => {
      await page.addInitScript(() => Object.assign(window, { api: { prepareAgentTask: () => new Promise(() => {}) } }))
      await open(page, { on })
      const copies = (from: Page) =>
        from.evaluate(() => Object.keys(localStorage).filter((key) => key.includes(":waiting:")).length)
      await send(page)
      await expectSession(page)
      await expect(box(page)).toHaveText("")
      await page.keyboard.type("Then test it")
      await expect.poll(() => copies(page)).toBe(1)
      await page.waitForTimeout(300)
      const context = page.context()
      // Its process ends at once, as when the system takes it. One that crashes leaves a dump first, which GitHub's Linux
      // machines do not get done with.
      const killed = page.waitForEvent("crash")
      void page.goto("chrome://kill").catch(() => undefined)
      await killed

      const next = await context.newPage()
      // The engine that is there now lists the session.
      const known = (route: Route) =>
        route.request().method() === "GET" ? route.fulfill(json(session())) : route.fallback()
      const { answers } = await open(next, { on, got })
      await next.route(/\/session\/ses_new(?:\?|$)/, known)
      const sent: string[] = []
      next.on("request", (request) => {
        if (/\/prompt_async(?:\?|$)/.test(request.url())) sent.push(request.postData() ?? "")
      })
      await go(next, sessionHref("ses_new"))
      await expect.poll(() => answers.length).toBe(1)
      await expect.poll(() => copies(next)).toBe(0)
      await expect.poll(() => box(next).innerText()).toBe(got ? "Then test it" : `${TEXT}\nThen test it`)
      await box(next).click()
      await next.keyboard.press("Enter")
      await expect.poll(() => sent.length).toBe(1)
      expect(sent[0]!.includes(TEXT)).toBe(!got)
      await expect(box(next)).toHaveText("")
      await expect.poll(() => copies(next)).toBe(0)
    })

  test(`${design}: a first message is back in its box when the page is killed while the engine is asked`, async ({
    page,
  }) => {
    await open(page, { on, retention: true })
    const last = await sendHeld(page)
    await last.asked
    await expect(page).toHaveURL(/\/session\/ses_new$/)
    await expect(box(page)).toHaveText(on ? "" : TEXT)
    await page.keyboard.type("Then test it")
    await page.waitForTimeout(1_000)
    const context = page.context()
    const kill = await context.newCDPSession(page)
    void kill.send("Page.crash").catch(() => undefined)
    await page.waitForEvent("crash")

    const next = await context.newPage()
    await open(next, { on, retention: true })
    // The engine that is there now lists the session.
    await next.route(/\/session\/ses_new(?:\?|$)/, (route) =>
      route.request().method() === "GET" ? route.fulfill(json(session())) : route.fallback(),
    )
    await go(next, sessionHref("ses_new"))
    await expect.poll(() => box(next).innerText()).toBe(`${TEXT}${on ? "\n" : ""}Then test it`)
    await expect(next.locator('[data-component="user-message"]')).toHaveCount(0)
  })

  // A page over plain http on a network has no Web Locks.
  for (const [wait, end] of [
    ["the engine is asked", "loaded again"],
    ["the engine is asked", "closed"],
    ["the engine is asked", "killed"],
    ["its file map is made", "closed"],
    ["its file map is made", "killed"],
  ] as const)
    test(`${design}, without Web Locks: a first message is back in its box when the page is ${end} while ${wait}`, async ({
      page,
    }) => {
      const context = page.context()
      await context.addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }))
      const mapped = wait === "its file map is made"
      if (mapped)
        await page.addInitScript(() =>
          Object.assign(window, { api: { prepareAgentTask: () => new Promise(() => {}) } }),
        )
      await open(page, { on, retention: true })
      const last = await sendHeld(page)
      await last.asked
      if (mapped) last.answer()
      await expect(page).toHaveURL(/\/session\/ses_new$/)
      await expect(page.locator('[data-component="user-message"]')).toHaveCount(on || mapped ? 1 : 0)
      await expect(box(page)).toHaveText(on || mapped ? "" : TEXT)
      await page.keyboard.type("Then test it")
      await page.waitForTimeout(1_000)
      if (end === "killed") {
        const kill = await context.newCDPSession(page)
        void kill.send("Page.crash").catch(() => undefined)
        await page.waitForEvent("crash")
      }
      if (end === "closed") await page.close()

      const next = end === "loaded again" ? page : await context.newPage()
      await open(next, { on, retention: true })
      // The engine that is there now lists the session.
      await next.route(/\/session\/ses_new(?:\?|$)/, (route) =>
        route.request().method() === "GET" ? route.fulfill(json(session())) : route.fallback(),
      )
      await go(next, sessionHref("ses_new"))
      await expect.poll(() => box(next).innerText()).toBe(`${TEXT}${on || mapped ? "\n" : ""}Then test it`)
      await expect(next.locator('[data-component="user-message"]')).toHaveCount(0)
    })

  // The chat shows it while the engine is asked, while it waits for a file map and while it is sent. What may not go or is
  // refused is back in the box, in front of what was written there since.
  for (const end of ["sent", "held back", "stopped", "stopped later", "refused"] as const)
    test(`${design}: a first message stands in one place at a time, and is ${end}`, async ({ page }) => {
      if (end === "stopped later")
        await page.addInitScript(() =>
          Object.assign(window, { api: { prepareAgentTask: () => new Promise(() => {}) } }),
        )
      const { refused } = await open(page, { on, retention: true, refuse: end === "refused" })
      const user = page.locator('[data-component="user-message"]')
      await box(page).click()
      await page.keyboard.type(TEXT)
      await follow(page)
      const last = await sendHeld(page, true)
      await last.asked
      await expect(page).toHaveURL(/\/session\/ses_new$/)
      await expect(user).toHaveCount(on ? 1 : 0)
      await expect(box(page)).toHaveText(on ? "" : TEXT)
      await page.keyboard.type("Then name the file")
      if (end === "stopped") await page.keyboard.press("Escape")
      last.answer(end === "held back")
      if (end === "stopped later" || end === "refused") {
        await expect(user).toContainText(TEXT)
        await expect(box(page)).toHaveText("Then name the file")
        if (end === "stopped later") await page.keyboard.press("Escape")
        refused.resolve()
      }
      if (end === "sent") await expectSession(page)
      await expect
        .poll(() => box(page).innerText())
        .toBe(end === "sent" ? "Then name the file" : `${TEXT}${on ? "\n" : ""}Then name the file`)
      await expect(user).toHaveCount(end === "sent" ? 1 : 0)
      // Today's chat shows it only once it may leave.
      if (on) expect(await followed(page)).toEqual(end === "sent" ? ["box", "chat"] : ["box", "chat", "box"])
    })

  test(`${design}: words typed in another session meanwhile stay there`, async ({ page }) => {
    const { messages, made, other } = await open(page, { on, hold: true, retention: true })
    const last = await sendHeld(page)
    await page.keyboard.type(", then name the file")
    made.resolve()
    messages.resolve()
    await last.asked
    await go(page, other)
    await expect(page).toHaveURL(new RegExp(`${other.slice(other.indexOf("/session/"))}$`))
    await expect(box(page)).toHaveText("")
    await box(page).click()
    await page.keyboard.type("Something else")
    last.answer()
    await expect(box(page)).toHaveText("Something else")
    await go(page, sessionHref("ses_new"))
    await expect(box(page)).toHaveText(", then name the file")
    await go(page, other)
    await expect(box(page)).toHaveText("Something else")
  })

  test(`${design}: what was typed behind the first message waits in its session when the person left meanwhile`, async ({
    page,
  }) => {
    const { messages, made, other } = await open(page, { on, hold: true })
    messages.resolve()
    await send(page)
    await page.keyboard.type(", then name the file")
    await go(page, other)
    await expect(page).toHaveURL(new RegExp(`${other.slice(other.indexOf("/session/"))}$`))
    await expect(box(page)).toHaveText("")
    const sent = page.waitForRequest(/\/session\/ses_new\/prompt_async(?:\?|$)/)
    made.resolve()
    await sent
    await go(page, sessionHref("ses_new"))
    await expect(box(page)).toHaveText(", then name the file")
  })

  test(`${design}: a first message the engine refuses comes back in front of the next one`, async ({ page }) => {
    const { made, messages, refused } = await open(page, { on, hold: true, refuse: true })
    await send(page)
    made.resolve()
    await expect(box(page)).toHaveText("")
    await page.keyboard.type("Then name the file")
    messages.resolve()
    await expect(page).toHaveURL(/\/session\/ses_new$/)
    await expect(box(page)).toHaveText("Then name the file")
    refused.resolve()
    await expect.poll(() => box(page).innerText()).toBe(`${TEXT}\nThen name the file`)
    // Whoever writes in it goes on where they were, not in the message in front.
    await page.keyboard.type(" soon")
    await expect.poll(() => box(page).innerText()).toBe(`${TEXT}\nThen name the file soon`)
  })
}

// Its session is made by then and the draft is gone from storage. Today's design still shows the draft's box.
for (const on of [true, false])
  test(`${on ? "the new design" : "today's design"}: a first message that waits is in its session's box when the page is loaded again`, async ({
    page,
  }) => {
    const { made, messages } = await open(page, { on, hold: true, retention: true })
    const asked = Promise.withResolvers<void>()
    const sent: string[] = []
    page.on("request", (request) => {
      if (/\/session\/[^/]+\/(?:prompt|message|command)/.test(request.url()) && request.method() === "POST")
        sent.push(request.url())
    })
    await page.route(/\/session\/ses_new(?:\?|$)/, (route) =>
      route.request().isNavigationRequest() ? route.fallback() : route.fulfill(json(session())),
    )
    const unanswered = () => asked.resolve()
    await page.route(/\/zdr(?:\?|$)/, unanswered)
    await send(page)
    made.resolve()
    await asked.promise
    await page.waitForTimeout(500)
    await page.unroute(/\/zdr(?:\?|$)/, unanswered)
    messages.resolve()
    await page.goto(sessionHref("ses_new"))
    await expect(box(page)).toHaveText(TEXT, { timeout: 30_000 })
    expect(sent).toEqual([])
  })

test("a new session whose messages cannot be read yet keeps the first message on screen", async ({ page }) => {
  await open(page, { on: true, unread: true })
  const read = page.waitForResponse((response) => /\/session\/ses_new\/message\?/.test(response.url()))
  await send(page)
  await read
  await expectSession(page)
  await page.waitForTimeout(500)
  await expectSession(page)
  await expect(page.getByRole("textbox", { name: "Error Details" })).toHaveCount(0)
  await expect(box(page)).toBeEditable()
})

/** What the engine keeps of the first message, under the ID it came with, and of its answer, a plan. */
const written = (messageID: string) =>
  planMessages({ state: "ready" }).map((message) => {
    const asked = message.info.role === "user"
    const id = asked ? messageID : `${messageID}a`
    const time = { created: Date.now(), ...(asked ? {} : { completed: Date.now() }) }
    return {
      info: { ...message.info, id, sessionID: "ses_new", time, ...(asked ? {} : { parentID: messageID }) },
      parts: message.parts.map((part) => ({ ...part, id: `${part.id}_new`, sessionID: "ses_new", messageID: id })),
    }
  })
const told = (messages: ReturnType<typeof written>) =>
  messages.flatMap((message) => [
    { payload: { type: "message.updated", properties: { sessionID: "ses_new", info: message.info } } },
    ...message.parts.map((part) => ({
      payload: { type: "message.part.updated", properties: { sessionID: "ses_new", part, time: Date.now() } },
    })),
  ])

for (const later of ["can be read again", "still cannot be read"])
  test(`a plan that comes to a new session whose messages could not be read is in its pane when they ${later}`, async ({
    page,
  }) => {
    const { sent, news } = await open(page, { on: true, unread: true })
    const unread = page.waitForResponse((response) => /\/session\/ses_new\/message\?/.test(response.url()))
    await send(page)
    await unread
    await expectSession(page)
    await expect.poll(() => sent.length).toBe(1)
    const messages = written(sent[0]!)
    if (later === "can be read again")
      await page.route(/\/session\/ses_new\/message(?:\?|$)/, (route) =>
        route.request().method() === "GET" ? route.fulfill(json(messages)) : route.fallback(),
      )
    news.push(...told(messages))
    await page
      .getByRole("region", { name: "Plan ready", exact: true })
      .getByRole("button", { name: "Open plan", exact: true })
      .click()
    const pane = page.locator('#review-panel:not([inert]) [data-vxs-screen="plan"]')
    await expect(pane.getByText("Find where findings are built", { exact: true })).toBeVisible()
    await expect(pane.locator('[data-slot="steps"][aria-busy="true"]')).toHaveCount(0)
  })

test("the Plan pane of a new session whose messages cannot be read says so, and asks again", async ({ page }) => {
  const { sent, news } = await open(page, { on: true, unread: true })
  await send(page)
  await expectSession(page)
  await expect.poll(() => sent.length).toBe(1)
  // A message that asked for no plan, and an answer in words.
  const messages = written(sent[0]!).map((message) => ({
    ...message,
    parts: message.parts.flatMap((part) => (part.type === "text" ? [{ ...part, metadata: undefined }] : [])),
  }))
  news.push(...told(messages))
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Plan" }).click()
  const pane = page.locator('#review-panel:not([inert]) [data-vxs-screen="plan"]')
  await expect(pane.getByRole("alert")).toHaveText("This plan could not be loaded.")
  await page.route(/\/session\/ses_new\/message(?:\?|$)/, (route) =>
    route.request().method() === "GET" ? route.fulfill(json(messages)) : route.fallback(),
  )
  await pane.getByRole("button", { name: "Try again", exact: true }).click()
  await expect(pane.getByText("No plan yet", { exact: true })).toBeVisible()
})

test("words dictated while the first message goes out come to the session made of it", async ({ page }) => {
  await page.addInitScript(() => {
    MediaDevices.prototype.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream
    Object.assign(window, {
      SpeechRecognition: undefined,
      webkitSpeechRecognition: class {
        onresult?: (event: unknown) => void
        onend?: () => void
        start() {
          Object.assign(window, { listening: true })
        }
        stop() {
          Object.assign(window, {
            speak: () => {
              this.onresult?.({ results: [Object.assign([{ transcript: "Then name the file" }], { isFinal: true })] })
              this.onend?.()
            },
          })
        }
        abort() {}
      },
    })
  })
  const { made, messages } = await open(page, { on: true, hold: true })
  await send(page)
  await page.getByRole("button", { name: "Dictate prompt" }).click()
  await page.waitForFunction(() => "listening" in window)
  made.resolve()
  messages.resolve()
  await expectSession(page)
  await page.waitForFunction(() => "speak" in window)
  await page.evaluate(() => (window as unknown as { speak: () => void }).speak())
  await expect(box(page)).toHaveText("Then name the file")
})

test("the first message stands in the chat as soon as its page opens, while the engine is still asked if it may leave", async ({
  page,
}) => {
  await open(page, { on: true, retention: true })
  const asked = Promise.withResolvers<void>()
  let made = false
  page.on("response", (response) => {
    if (response.request().method() === "POST" && /\/session(?:\?|$)/.test(response.url())) made = true
  })
  await page.route(/\/zdr(?:\?|$)/, async (route) => {
    if (made && ofPage(route.request().url())) await asked.promise
    await route.fallback().catch(() => undefined)
  })
  const sent: string[] = []
  page.on("request", (request) => {
    if (/\/prompt_async/.test(request.url())) sent.push(JSON.parse(request.postData()!).messageID)
  })
  await send(page)
  await expect(page).toHaveURL(/\/session\/ses_new$/)
  const message = page.locator('[data-component="user-message"]')
  await expect(message).toContainText(TEXT, { timeout: 3_000 })
  await expect(page.getByText("What can I do for you?")).toHaveCount(0)
  expect(sent).toEqual([])
  asked.resolve()
  await expect.poll(() => sent.length).toBe(1)
  await expect(message).toHaveCount(1)
  await expect(message).toContainText(TEXT)
})

// The last question before the first message leaves is what zero data retention allows now.
for (const answer of ["slow", "on", "missing"] as const)
  test(`a first message keeps its words and its mode while zero data retention is ${answer}`, async ({ page }) => {
    await open(page, { on: true, retention: true })
    const sent: { agent?: string }[] = []
    page.on("request", (request) => {
      if (/\/session\/[^/]+\/(?:prompt|message|command)/.test(request.url()) && request.method() === "POST")
        sent.push(request.postDataJSON())
    })
    const mode = page.locator('[data-action="prompt-mode"]')
    await mode.click()
    await page.getByRole("menuitemradio", { name: /^Plan/ }).click()
    await expect(mode).toHaveAccessibleName("Mode: Plan")
    await box(page).click()
    const wait = Promise.withResolvers<void>()
    const asked = Promise.withResolvers<void>()
    await page.route(/\/zdr(?:\?|$)/, async (route) => {
      asked.resolve()
      if (answer === "missing") return
      if (answer === "slow") await wait.promise
      await route.fulfill(json({ ...policy, enabled: answer === "on", models: answer === "on" ? held : [] }))
    })
    await page.keyboard.type(TEXT)
    await page.keyboard.press("Enter")
    await asked.promise
    // The session is there by then, with nothing in it: the words and the mode are in its own box.
    await expect(page).toHaveURL(/\/session\/ses_new$/)
    await expect(mode).toHaveAccessibleName("Mode: Plan")
    if (answer === "slow") {
      await page.waitForTimeout(1_500)
      expect(sent).toEqual([])
      wait.resolve()
      await expectSession(page)
      await expect.poll(() => sent.map((body) => body.agent)).toEqual(["plan"])
      await expect(box(page)).toHaveText("")
      return
    }
    const why = answer === "on" ? "Zero data retention is on" : "Your message was not sent"
    await expect(page.getByText(why, { exact: true }).first()).toBeVisible({ timeout: 20_000 })
    await expect(box(page)).toHaveText(TEXT)
    await expect(page.locator('[data-component="user-message"]')).toHaveCount(0)
    await expect(mode).toHaveAccessibleName("Mode: Plan")
    expect(sent).toEqual([])
  })

test("a half-written message outlives turning the design off, and on again at the next start", async ({ page }) => {
  await open(page, { on: true })
  const design = page.locator('html[data-shell="signature"]')
  await page.keyboard.type(TEXT)
  await page.getByRole("button", { name: "Search", exact: true }).click()
  const search = page.getByRole("dialog", { name: "Search" })
  await expect(search).toBeVisible()
  await page.keyboard.type("Signature: toggle")
  await search.getByText("Signature: toggle (dev)", { exact: true }).click()
  await expect(design).toHaveCount(0)
  await expect(box(page)).toHaveText(TEXT)

  // seedSignature turns it on whenever the page loads.
  await page.reload()
  await expect(design).toHaveCount(1)
  await expect(box(page)).toHaveText(TEXT)
  await box(page).click()
  await page.keyboard.press("Enter")
  await expectSession(page)
})

test("the new design: Send pressed by keyboard leaves the focus in the box of the session it opens", async ({
  page,
}) => {
  await open(page, { on: true })
  await page.keyboard.type(TEXT)
  await page.locator('[data-action="prompt-submit"]').press("Enter")
  await page.keyboard.press("Enter")
  await expectSession(page)
  await expect(box(page)).toHaveText("")
  await expect(box(page)).toBeFocused()
})
