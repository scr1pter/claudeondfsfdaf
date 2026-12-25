// The Signature Tasks pane (U19): today's pane, same id and hooks, drawn the board's way. Docked, popped out and
// expanded keep one element; Hands, a cloud computer and a subagent's question are acted on from their cards; Escape
// closes and hands focus back. With the flag off, today's pane shows untouched.
// Run: bunx playwright test e2e/signature/tasks.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import type { Computer } from "@vectordevai/schema/computer"
import { installScenario, projects } from "../tools/signature-scenarios/base"
import scenario, { computerScript, tasks, tasksSample, type TasksOptions } from "../tools/signature-scenarios/tasks"
import cloudScenario, { type CloudWindow } from "../tools/signature-scenarios/cloud"
import { calls, pushState } from "../utils/fake-computer"
import { seedSignature } from "./flag"

type Layout = { open?: boolean; floating?: boolean; expanded?: boolean }

/** The pane and its cards grow into their place from 98%; what breathes for as long as a task runs never ends. */
const grown = (pane: Locator) =>
  pane.evaluate(async (element) => {
    const ends = element.getAnimations({ subtree: true }).filter((item) => item.effect?.getTiming().iterations === 1)
    await Promise.allSettled(ends.map((item) => item.finished))
  })

async function open(
  page: Page,
  input: TasksOptions & {
    on?: boolean
    layout?: Layout
    width?: number
    sidebar?: number
    cloud?: Parameters<typeof tasksSample>[0]
    /** Milliseconds before the account and the cloud service answer. */
    delay?: number
    /** The question arrives once this is done. */
    questions?: Promise<void>
  } = {},
) {
  const setup = scenario(input)
  const sample = tasksSample(input.cloud ?? "off", input.empty)
  await page.setViewportSize({ width: input.width ?? 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  if (input.questions)
    await page.route(/\/question(?:\?|$)/, async (route) => {
      await input.questions
      await route.fallback()
    })
  await seedSignature(page, {
    on: input.on ?? true,
    storage: {
      ...setup.storage,
      "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "expanded", width: input.sidebar ?? 383 }),
      "vector.signature.sample.v1": JSON.stringify({
        tasks: {
          ...sample,
          ...(input.delay && sample.hosted ? { hosted: { ...sample.hosted, delay: input.delay } } : {}),
        },
      }),
      "vector.backgroundTasks.pane.v2": JSON.stringify({
        open: true,
        floating: false,
        expanded: false,
        ...input.layout,
      }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const pane = page.locator("#vector-bg-tasks")
  if (input.layout?.open !== false) await expect(pane).toBeVisible()
  return pane
}

const card = (page: Page, title: string) => page.locator(".vxs-tasks-card", { hasText: title })

test("flag on: sections in the board's order, and a restart's helper is listed once", async ({ page }) => {
  const pane = await open(page)
  await expect(card(page, "Release checklist")).toBeVisible()
  expect(
    (await pane.locator(".vxs-tasks-section-head h3").allInnerTexts()).map((text) => text.replace(/\s+/g, " ")),
  ).toEqual(["Running", "Background commands", "Interrupted when Vector restarted", "Finished 3"])
  await pane.getByRole("button", { name: "Finished 3" }).click()
  await expect(pane.locator("#vector-bg-tasks-finished .vxs-tasks-card")).toHaveCount(3)
  await expect(card(page, "Swarm worker 3")).toHaveCount(1)
})

test("flag on: dock, expand and pop out move one pane and keep what is open", async ({ page }) => {
  const pane = await open(page)
  expect((await pane.boundingBox())?.width).toBe(320)
  const phase = pane.getByRole("button", { name: /^Double-check/ })
  await phase.click()
  await expect(phase).toHaveAttribute("aria-expanded", "true")

  await pane.getByRole("button", { name: "Expand panel" }).click()
  await expect.poll(async () => (await pane.boundingBox())?.width).toBe(699)
  await pane.getByRole("button", { name: "Pop out background tasks" }).click()
  await expect(pane).toHaveAttribute("data-floating", "")
  await expect.poll(async () => (await pane.boundingBox())?.width).toBe(320)
  await expect(pane.getByRole("button", { name: "Expand panel" })).toHaveCount(0)
  await expect(phase).toHaveAttribute("aria-expanded", "true")
  await pane.getByRole("button", { name: "Dock background tasks" }).click()
  await expect(pane).toHaveAttribute("data-docked", "")
})

for (const sidebar of [228, 460])
  test(`flag on: the docked pane stays whole beside a ${sidebar} px sidebar`, async ({ page }) => {
    const pane = await open(page, { sidebar, width: 1280 })
    await expect(card(page, "Release checklist")).toBeVisible()
    const box = (await pane.boundingBox())!
    expect(box.x + box.width).toBe(1280)
    expect(box.width).toBe(320)
    expect(await pane.locator(".vxs-tasks-scroll").evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  })

test("flag on: without room beside the chat the pane floats, and docks again when there is some", async ({ page }) => {
  const pane = await open(page, { width: 900, sidebar: 383 })
  const chat = page.locator("[data-vector-session-conversation]")
  await expect(pane).toHaveAttribute("data-floating", "")
  await expect.poll(async () => (await chat.boundingBox())?.width).toBeGreaterThan(280)
  await expect(pane.getByRole("button", { name: /^(Dock|Pop out) background tasks$/ })).toHaveCount(0)
  await page.setViewportSize({ width: 1520, height: 900 })
  await expect(pane).toHaveAttribute("data-docked", "")
  await expect(pane.getByRole("button", { name: "Pop out background tasks" })).toBeVisible()
})

for (const width of [900, 1024, 1520])
  test(`flag on: in a window ${width} px wide Expand takes what the chat can spare, and Collapse gives it back`, async ({
    page,
  }) => {
    const pane = await open(page, { width, sidebar: 300 })
    const chat = page.locator("[data-vector-session-conversation]")
    await expect(pane).toHaveAttribute("data-docked", "")
    await pane.getByRole("button", { name: "Expand panel" }).click()
    const collapse = pane.getByRole("button", { name: "Collapse panel" })
    await expect(collapse).toBeVisible()
    await expect(pane).toHaveAttribute("data-docked", "")
    const wide = Math.max(320, Math.min(width * 0.46, width - 300 - 280))
    await expect.poll(async () => Math.abs((await pane.boundingBox())!.width - wide)).toBeLessThanOrEqual(1)
    // The chat glides to its new width, and the pane reaches the window's edge with it.
    await expect
      .poll(async () => {
        const box = (await pane.boundingBox())!
        return Math.abs(box.x + box.width - width)
      })
      .toBeLessThan(0.5)
    expect((await chat.boundingBox())!.width).toBeGreaterThanOrEqual(279.5)
    await collapse.click()
    await expect.poll(async () => (await pane.boundingBox())?.width).toBe(320)
    await expect(pane).toHaveAttribute("data-docked", "")
  })

test("flag on: Escape closes the pane and gives focus back to its button", async ({ page }) => {
  const pane = await open(page)
  await pane.getByRole("button", { name: "Close background tasks" }).focus()
  await page.keyboard.press("Escape")
  await expect(pane).toHaveCount(0)
  await expect(page.locator('[data-vxs-tool="tasks"]')).toBeFocused()
})

test("flag on: Escape in the pane closes it and leaves Changes open beside it", async ({ page }) => {
  const pane = await open(page, { on: true })
  const panel = page.locator("#review-panel")
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(panel).toHaveAttribute("aria-hidden", "false")
  await pane.getByRole("button", { name: "Close background tasks" }).focus()
  await page.keyboard.press("Escape")
  await expect(pane).toHaveCount(0)
  await expect(panel).toHaveAttribute("aria-hidden", "false")
})

// Who has the focus when a question arrives, and whether the question takes it.
const arrivals: { from: string; takes: boolean; focus: (page: Page) => Promise<Locator> }[] = [
  {
    from: "the Tasks button after Escape",
    takes: false,
    focus: async (page) => {
      await page.locator("#vector-bg-tasks").getByRole("button", { name: "Close background tasks" }).focus()
      await page.keyboard.press("Escape")
      return page.locator('[data-vxs-tool="tasks"]')
    },
  },
  {
    from: "the Tasks pane",
    takes: false,
    focus: async (page) => {
      const button = page.locator("#vector-bg-tasks").getByRole("button", { name: "Expand panel" })
      await button.focus()
      return button
    },
  },
  {
    from: "a sidebar row",
    takes: false,
    focus: async (page) => {
      const row = page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: "Search" })
      await row.focus()
      return row
    },
  },
  {
    from: "an open menu",
    takes: false,
    focus: async (page) => {
      await page.getByRole("button", { name: "More options" }).focus()
      await page.keyboard.press("Enter")
      return page.getByRole("menuitem").first()
    },
  },
  {
    // The box stays under the question, and so does the sentence.
    from: "a half-written message",
    takes: false,
    focus: async (page) => {
      const box = page.locator('[data-component="session-prompt-dock"] [contenteditable="true"]').first()
      await box.click()
      await page.keyboard.type("Half a sen")
      return box
    },
  },
  {
    from: "an empty message box",
    takes: true,
    focus: async (page) => {
      const box = page.locator('[data-component="session-prompt-dock"] [contenteditable="true"]').first()
      await box.click()
      return box
    },
  },
  {
    from: "the transcript",
    takes: true,
    focus: async (page) => {
      const transcript = page.locator("[data-vector-session-conversation] .scroll-view__viewport").first()
      await transcript.focus()
      return transcript
    },
  },
]

for (const { from, takes, focus } of arrivals)
  test(`flag on: a question that arrives ${takes ? "takes the focus from" : "is announced and leaves the focus on"} ${from}`, async ({
    page,
  }) => {
    const late = Promise.withResolvers<void>()
    await open(page, { questions: late.promise })
    const place = await focus(page)
    await expect(place).toBeFocused()
    late.resolve()
    const option = page.locator('[data-slot="question-option"]').first()
    await expect(option).toBeVisible()
    if (takes) return expect(option).toBeFocused()
    if (from === "an open menu") {
      // The menu hides the page from a screen reader, so the question waits until it closes.
      await expect(page.locator('[role="alert"]').filter({ hasText: "Should the list include" })).toHaveCount(0)
      await expect(place).toBeFocused()
      await page.keyboard.press("Escape")
    }
    // It is said once the card has looked at the focus, so nothing takes it later.
    await expect(page.locator('[data-component="session-prompt-dock"] [role="alert"]')).toContainText(
      "Should the list include",
    )
    await expect(from === "an open menu" ? page.getByRole("button", { name: "More options" }) : place).toBeFocused()
  })

test("flag on: a plain question is answered on the card", async ({ page }) => {
  const pane = await open(page)
  const sent: unknown[] = []
  await page.route(/\/question\/que_sub\/reply/, (route) => {
    sent.push(route.request().postDataJSON())
    return route.fulfill({ status: 200, contentType: "application/json", body: "true" })
  })
  const answer = pane.locator(".vxs-tasks-answer").getByRole("button", { name: "Answer" })
  await answer.click()
  await expect(answer).toHaveAttribute("aria-expanded", "true")
  await pane.getByRole("button", { name: "Desktop app only" }).click()
  await expect.poll(() => sent).toEqual([{ answers: [["Desktop app only"]] }])
  await expect(pane.locator(".vxs-tasks-question")).toHaveCount(0)
  // The pressed option is gone; the keyboard stays on its row, not on the page.
  await expect(pane.locator(".vxs-tasks-answer-box").filter({ has: page.locator(".vxs-tasks-answer") })).toBeFocused()
})

test("flag on: Ask the agent on a finding stays in this conversation while a question waits", async ({ page }) => {
  await open(page, { finding: true })
  const asked: { path: string; body: string }[] = []
  const made: string[] = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === "POST" && /\/session$/.test(path)) made.push(request.url())
    if (path.endsWith("/prompt_async")) asked.push({ path, body: request.postData() ?? "" })
  })
  await expect(page.locator('[data-component="session-prompt-dock"]')).toContainText("Should the list include")
  await page
    .getByRole("article", { name: /^Vectorscope finding/ })
    .getByRole("button", { name: "Ask the agent" })
    .click()
  // In the box, to be read and sent; then it waits behind the question, as every message does.
  const dock = page.locator('[data-component="session-prompt-dock"]')
  const box = dock.locator('[contenteditable="true"]').last()
  await expect(box).toContainText("Vectorscope found a problem")
  await expect(page.getByRole("button", { name: "Steer" })).toHaveCount(0)
  await dock.locator('[data-action="prompt-submit"]').last().click()
  await expect(page.getByRole("button", { name: "Steer" })).toBeVisible()
  await expect(box).toHaveText("")
  await expect(page.locator("#main-content, main").first()).toContainText("Vectorscope found a problem")
  await expect(page).toHaveURL(/ses_warn/)
  expect(asked).toEqual([])
  // Its button sends it to this conversation, while the question is still there.
  await page.getByRole("button", { name: "Steer" }).click()
  await expect.poll(() => asked.map((item) => item.path)).toEqual(["/session/ses_warn/prompt_async"])
  expect(asked[0]!.body).toContain("Vectorscope found a problem")
  await expect(page.getByRole("button", { name: "Steer" })).toHaveCount(0)
  await expect(dock).toContainText("Should the list include")
  expect(made).toEqual([])
})

test("flag on: Hands in another conversation is named, and its card's controls reach the computer", async ({
  page,
}) => {
  const pane = await open(page)
  const hands = pane.locator('[data-computer-card="holder"]')
  await expect(hands).toContainText("From Recheck keyboard focus across menu reads")
  await hands.getByRole("button", { name: "Take over" }).click()
  await hands.getByRole("button", { name: "Stop", exact: true }).click()
  expect((await calls(page)).filter((call) => call.method === "command")).toEqual([
    { method: "command", command: "takeover" },
    { method: "command", command: "stop" },
  ])
  await hands.getByRole("button", { name: "Open that task" }).click()
  await expect(page).toHaveURL(/ses_recheck/)
})

for (const name of ["Stop", "Deny"])
  test(`flag on: after ${name} the Hands card stays, and says how the run ended`, async ({ page }) => {
    const hands = name === "Stop" ? "working" : "needs"
    const pane = await open(page, { hands })
    await page.route(/\/permission\/per_hands\/reply/, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: "true" }),
    )
    await pane.locator('[data-computer-card="holder"]').getByRole("button", { name, exact: true }).click()
    const stopped = pane.locator('[data-computer-card="stopped"]')
    // Not before the desktop says that the run is gone.
    await expect(pane.locator('[data-computer-card="holder"]')).toBeVisible()
    await expect(stopped).toHaveCount(0)
    // As the desktop sends it: whole, and without the run it has ended.
    const rest = { queue: [], escStops: false, stopChord: "Esc", lease: 1, reduceMotion: false }
    const state = { ...rest, ...computerScript(hands)!.state } as Computer.ComputerState
    await pushState(page, { ...state, phase: name === "Stop" ? "stopped" : "done", holder: undefined, ask: undefined })
    await expect(stopped).toContainText("From Recheck keyboard focus across menu reads")
    await expect(stopped.getByRole("status")).toHaveText("Stopped")
    await expect(stopped.locator(".vxs-tasks-computer-line")).toHaveText(
      name === "Stop"
        ? /^Stopped by you · .+ · 9 actions$/
        : "You denied access to Vector Dev, so Vector Hands stopped.",
    )
    await expect(stopped.getByRole("button")).toHaveText(["Open that task"])
    // The next run has the card for itself.
    await pushState(page, { ...state, phase: "working", ask: undefined, holder: { ...state.holder!, startedAt: 1 } })
    await expect(stopped).toHaveCount(0)
    await expect(pane.locator('[data-computer-card="holder"]')).toBeVisible()
  })

test("flag on: Watch shows what Hands does, and stops nothing", async ({ page }) => {
  const pane = await open(page)
  const hands = pane.locator('[data-computer-card="holder"]')
  await hands.getByRole("button", { name: "Watch", exact: true }).click()
  const watch = page.getByRole("dialog", { name: /Hands/ })
  await expect(watch).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(watch).toHaveCount(0)
  expect((await calls(page)).filter((call) => call.method === "command")).toEqual([])
})

test("flag on: Watch on a cloud computer opens its screen to look at, never to control", async ({ page }) => {
  const setup = cloudScenario()
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: true, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const pane = page.locator("#vector-bg-tasks")
  if (!(await pane.isVisible())) await page.locator('[data-vxs-tool="tasks"]').click()
  await pane.locator('[data-component="vxs-tasks-cloud"]').getByRole("button", { name: "Watch" }).click()
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as CloudWindow).__cloud.calls.filter((call) => call.kind === "window")),
    )
    .toMatchObject([{ mode: "view" }])
})

test("flag on: Allow once waits, then answers this app ask once", async ({ page }) => {
  const sent: unknown[] = []
  await page.addInitScript(() => {
    // Notes when the button first shows and when it can first be pressed.
    new MutationObserver(() => {
      const button = document.querySelector<HTMLButtonElement>("[data-arm]")
      if (!button) return
      const notes = document.documentElement.dataset
      notes.shown ??= String(performance.now())
      if (!button.disabled) notes.armed ??= String(performance.now())
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] })
  })
  const pane = await open(page, { hands: "needs" })
  await page.route(/\/permission\/per_hands\/reply/, (route) => {
    sent.push(route.request().postDataJSON())
    return route.fulfill({ status: 200, contentType: "application/json", body: "true" })
  })
  const allow = pane.getByRole("button", { name: "Allow once" })
  // How long the permission lasts is in view.
  await expect(pane.locator("[data-computer-ask]")).toContainText("until this task is done")
  await expect(allow).toBeEnabled()
  const waited = await page.evaluate(() => {
    const notes = document.documentElement.dataset
    return Number(notes.armed) - Number(notes.shown)
  })
  expect(waited).toBeGreaterThan(600)
  await allow.click()
  await expect(allow).toBeDisabled()
  await expect.poll(() => sent).toEqual([{ reply: "once" }])
})

for (const name of ["Allow once", "Deny"])
  test(`flag on: ${name} reaches a run in another folder, where its agent waits`, async ({ page }) => {
    const folder = projects[1]!.directory
    const sent: unknown[] = []
    const pane = await open(page, { hands: "needs", handsFolder: folder })
    await page.route(/\/permission\/per_hands\/reply/, (route) => {
      const request = route.request()
      sent.push({ folder: new URL(request.url()).searchParams.get("directory"), ...request.postDataJSON() })
      return route.fulfill({ status: 200, contentType: "application/json", body: "true" })
    })
    await pane.locator("[data-computer-ask]").getByRole("button", { name, exact: true }).click()
    await expect.poll(() => sent).toEqual([{ folder, reply: name === "Deny" ? "reject" : "once" }])
  })
for (const how of ["mouse", "keyboard"] as const)
  test(`flag on: Stop ends the run while Hands waits for an answer, by ${how}`, async ({ page }) => {
    const pane = await open(page, { hands: "needs" })
    const answered: string[] = []
    page.on(
      "request",
      (request) =>
        request.url().includes("/permission/") && request.method() === "POST" && answered.push(request.url()),
    )
    const stop = pane.locator("[data-computer-ask]").getByRole("button", { name: "Stop", exact: true })
    if (how === "mouse") await stop.click()
    if (how === "keyboard") {
      await stop.focus()
      await page.keyboard.press("Enter")
    }
    await expect
      .poll(async () => (await calls(page)).filter((call) => call.method === "command"))
      .toEqual([{ method: "command", command: "stop" }])
    // Stop is not an answer to the ask.
    expect(answered).toEqual([])
  })

test("flag on: a cloud computer stops only on the second press", async ({ page }) => {
  await page.clock.install()
  const pane = await open(page, { cloud: "working" })
  const cloud = pane.locator('[data-component="vxs-tasks-cloud"]')
  await expect(cloud).toContainText("Cloud computer 1")
  await cloud.getByRole("button", { name: "Stop", exact: true }).click()
  const sure = cloud.getByRole("button", { name: "Stop now" })
  await expect(sure).toBeFocused()
  await cloud.getByRole("button", { name: "Files" }).focus()
  await expect(sure).toHaveCount(0)
  await cloud.getByRole("button", { name: "Stop", exact: true }).click()
  await sure.click()
  await expect(cloud).toContainText("saving the computer's disk")
  // Its card stays once the service has ended it, with the queued job. The status is read every 15 seconds.
  await page.clock.fastForward(16_000)
  await expect(cloud).toContainText("Vector stopped using its cloud computer")
  await expect(cloud.getByRole("status")).toHaveText("Stopped")
  await expect(cloud).toContainText("Standard · stopped by you")
  await expect(cloud.getByRole("button")).toHaveText(["Open that task", /^Done by Morning: 1 queued job/])
})

test("flag on: a slow account answer never takes the conversation off the screen", async ({ page }) => {
  const pane = await open(page, { cloud: "working", delay: 1500, layout: { open: false } })
  await page.evaluate(() => {
    const conversation = document.querySelector("[data-vector-session-conversation]")!
    const watch = () => {
      if (!conversation.isConnected) document.documentElement.dataset.blanked = ""
      requestAnimationFrame(watch)
    }
    watch()
  })
  await page.locator('[data-vxs-tool="tasks"]').click()
  await expect(pane).toBeVisible({ timeout: 1000 })
  await expect(pane.locator(".vxs-tasks-computer-jobs")).toBeVisible()
  expect(await page.evaluate(() => "blanked" in document.documentElement.dataset)).toBe(false)
})

test("flag on: an interrupted helper keeps its details and actions", async ({ page }) => {
  const pane = await open(page)
  const mark = pane.getByRole("button", { name: "Show details of Swarm worker 3" })
  await mark.focus()
  await page.keyboard.press("Enter")
  await expect(mark).toHaveAttribute("aria-expanded", "true")
  await expect(card(page, "Swarm worker 3").locator(".vector-bg-tasks-detail")).toContainText("Talk to this subagent")
  await expect(card(page, "Swarm worker 3").getByRole("button", { name: "Resume" })).toBeVisible()
})

for (const [name, action, after] of [
  ["Resume", "resume", "Swarm worker 3"],
  ["Resume all (1)", "resume", "Background tasks"],
  ["Stop Release checklist", "stop", "Release checklist"],
] as const)
  test(`flag on: after ${name} by keyboard the focus stays in the pane`, async ({ page }) => {
    const pane = await open(page)
    const answered = Promise.withResolvers<void>()
    const sent: string[] = []
    await page.route(new RegExp(`/tasks/${action}(\\?|$)`), async (route) => {
      sent.push(action)
      await answered.promise
      await route.fallback()
    })
    await pane.getByRole("button", { name, exact: true }).focus()
    await page.keyboard.press("Enter")
    // The button is off while the engine answers.
    const focused = page.locator(".vxs-tasks-card:focus, #vector-bg-tasks-title:focus")
    await expect(focused).toContainText(after)
    await expect.poll(() => sent).toEqual([action])
    answered.resolve()
    await expect(pane.locator('[aria-busy="true"]')).toHaveCount(0)
    await expect(focused).toHaveCount(1)
    // The next Tab goes on from there, and not from the top of the window.
    await page.keyboard.press("Tab")
    await expect(pane.locator(":focus")).toHaveCount(1)
  })

test("flag on: a double click on Stop stops that one task, not the next too", async ({ page }) => {
  const stopped: string[] = []
  const presses: string[][] = []
  const reply = (body: unknown) => ({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
  const pane = await open(page)
  await page.route(/\/tasks\/stop(\?|$)/, async (route) => {
    const { taskIDs } = route.request().postDataJSON() as { taskIDs: string[] }
    stopped.push(...taskIDs)
    presses.push(taskIDs)
    await route.fallback()
  })
  await page.route(/\/tasks(\?|$)/, (route) =>
    route.fulfill(
      reply({
        tasks: tasks().map((item) =>
          stopped.includes(item.id) ? { ...item, status: "stopped", completedAt: Date.now() } : item,
        ),
        shells: [],
        // As in the first answer: without them a line over the list goes, and the list moves up.
        limits: { running: 3, queued: 1, maxRunning: 8, launched: 5, maxPerRequest: 12 },
        truncated: false,
      }),
    ),
  )
  const stops = pane.getByRole("list", { name: "Running tasks" }).locator(".vxs-tasks-stop")
  await expect(stops.nth(1)).toBeEnabled()
  const running = await stops.count()
  const next = await stops.nth(1).getAttribute("aria-label")
  await grown(pane)
  const spot = (await stops.first().boundingBox())!
  await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2)
  await page.mouse.down()
  await page.mouse.up()
  await expect(stops).toHaveCount(running - 1)
  await expect(stops.first()).toHaveAttribute("aria-label", next!)
  expect((await stops.first().boundingBox())!.y).toBeCloseTo(spot.y, 0)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await page.waitForTimeout(300)
  expect(presses).toHaveLength(1)
  await expect(stops).toHaveCount(running - 1)
})

test("flag on: when a task with the focus leaves the list, the pane keeps it", async ({ page }) => {
  const pane = await open(page)
  const row = card(page, "Swarm worker 3")
  await row.getByRole("button", { name: "Resume" }).focus()
  await row.evaluate((element) => element.remove())
  await expect(pane.locator("#vector-bg-tasks-title")).toBeFocused()
})

test("flag on: every control takes presses from at least 24 px", async ({ page }) => {
  const pane = await open(page, { cloud: "working" })
  await pane.getByRole("button", { name: "Finished 3" }).click()
  await expect(pane.locator(".vxs-tasks-computer-jobs")).toBeVisible()
  await expect(pane.getByRole("button", { name: "Answer", exact: true })).toBeVisible()
  await grown(pane)
  const small = await pane.locator("button:enabled:visible").evaluateAll((buttons) =>
    buttons.flatMap((button) => {
      button.scrollIntoView({ block: "center" })
      const box = button.getBoundingClientRect()
      const hit = (y: number) => button.contains(document.elementFromPoint(box.left + box.width / 2, y))
      const middle = box.top + box.height / 2
      const reach = (step: number) =>
        Array.from({ length: 30 }, (_, i) => i + 1).findIndex((i) => !hit(middle + i * step))
      // Nothing found within 30 px either way: a tall button.
      const height = [reach(1), reach(-1)].reduce((sum, value) => sum + (value < 0 ? 30 : value), 1)
      return height < 24
        ? [
            `${button.getAttribute("aria-label") ?? button.textContent}: ${height}, at its middle ${document.elementFromPoint(box.left + box.width / 2, middle)?.outerHTML.slice(0, 120)}`,
          ]
        : []
    }),
  )
  expect(small).toEqual([])
})

test("flag on: nothing running says so", async ({ page }) => {
  const pane = await open(page, { empty: true })
  await expect(pane.getByRole("status")).toContainText("No background tasks")
  await expect(pane.locator(".vxs-tasks-limits")).toHaveCount(0)
})

test("flag off: today's pane, and none of the Signature one", async ({ page }) => {
  const pane = await open(page, { on: false })
  await expect(pane).toHaveClass(/vector-bg-tasks/)
  await expect(pane.locator(".vector-bg-tasks-card").first()).toBeVisible()
  await expect(page.locator("[data-vxs-tasks], .vxs-tasks-card")).toHaveCount(0)
})

test("flag on: Details shows what a subagent did, in a phase and on an interrupted helper", async ({ page }) => {
  const pane = await open(page)
  const step = "Read packages/core/src/review.render.ts"
  await pane.getByRole("button", { name: /^Review 1\/1/ }).click()
  await pane.getByRole("button", { name: "Details", exact: true }).first().click()
  await expect(pane.getByText(step)).toBeVisible()
  await pane.getByRole("button", { name: "Show details of Swarm worker 3" }).click()
  await pane.getByRole("button", { name: "Details", exact: true }).last().click()
  await expect(pane.getByText(step)).toHaveCount(2)
  await expect(page.getByText("Something went wrong")).toHaveCount(0)
})

test("flag on: a phase and a helper on its own say how many tokens each helper on an own key used", async ({
  page,
}) => {
  const pane = await open(page, { tokens: { ses_scope_88: 24_300, ses_scope_97: 910, ses_sub: 1_250_000 } })
  const used = (name: string) =>
    pane
      .getByRole("row")
      .filter({ has: page.getByRole("button", { name }) })
      .getByRole("cell")
      .nth(2)
  await expect(pane.getByRole("table")).toHaveCount(0)
  await pane.getByRole("button", { name: /^Double-check 1\/2/ }).click()
  const phase = pane.getByRole("table", { name: "Agents in Double-check" })
  await expect(phase.getByRole("columnheader").nth(2)).toHaveText("Tokens")
  await expect(used("Open Verify review.render.ts:88")).toHaveText("24.3k")
  await expect(used("Open Verify review.render.ts:97")).toHaveText("910")
  await pane.getByRole("button", { name: "Show details of List every place that renders evidence" }).click()
  await expect(used("Open List every place that renders evidence")).toHaveText("1.25M")
  // Codium is counted in percent only, so a helper on it shows no tokens.
  await pane.getByRole("button", { name: "Show details of Swarm worker 3" }).click()
  await expect(used("Open Swarm worker 3")).toHaveText("Codium")
})

test("flag on: the Morning line opens its jobs", async ({ page }) => {
  const pane = await open(page, { cloud: "working" })
  await pane.getByRole("button", { name: /^Done by Morning/ }).click()
  const jobs = page.getByRole("dialog")
  await expect(jobs).toContainText("Upgrade the site’s framework on vectordev.ai")
  // The list stays open over the message box and keeps the keyboard, and a second Enter sends nothing.
  const sent: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/hosted-jobs")) sent.push(request.url())
  })
  await jobs.getByRole("button", { name: "Return report here" }).first().focus()
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.length).toBe(1)
  // The engine took it, so the button goes at once, though the list of connected jobs still comes back empty here.
  const job = jobs.getByRole("listitem").filter({ hasText: "Upgrade the site’s framework" })
  await expect(job).toBeFocused()
  await expect(job.getByRole("button", { name: "Return report here" })).toHaveCount(0)
  await page.keyboard.press("Enter")
  await expect(jobs.locator(":focus")).toHaveCount(1)
  expect(sent).toHaveLength(1)
  await expect(page.getByText("Something went wrong")).toHaveCount(0)
})

for (const floating of [false, true])
  for (const row of [
    { name: /^Swarm worker 3$/, session: "ses_worker3" },
    { in: "Review 1/1", name: /^Open Review the changes since 9f8e7d6/, session: "ses_scope_review" },
    { in: "Double-check 1/2", name: /^Open Verify review\.render\.ts:97/, session: "ses_scope_97" },
  ])
    test(`flag on: ${row.session} opened by keyboard keeps the focus in the ${floating ? "popped-out" : "docked"} pane`, async ({
      page,
    }) => {
      const pane = await open(page, { opens: true, layout: { floating } })
      if (row.in) await pane.getByRole("button", { name: row.in }).press("Enter")
      await pane.getByRole("button", { name: row.name }).focus()
      await page.keyboard.press("Enter")
      await expect(page).toHaveURL(new RegExp(row.session))
      await expect(page.locator('[data-vxs-composer="child"]')).toBeVisible()
      // On the row while the pane stays as it is, on the pane's title when it is drawn anew.
      await expect(pane.locator(":focus")).toHaveCount(1)
    })

test("flag on: a cancelled Morning job is cancelled in the list, and the line for it goes", async ({ page }) => {
  const pane = await open(page, { cloud: "working" })
  const line = pane.getByRole("button", { name: /^Done by Morning: 1 queued job/ })
  await line.click()
  const jobs = page.getByRole("dialog")
  await jobs.getByRole("button", { name: "Cancel", exact: true }).press("Enter")
  await expect(jobs.locator('[data-slot="line"]')).toContainText("Cancelled")
  await expect(jobs.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(jobs).toHaveCount(0)
  await expect(line).toHaveCount(0)
})

test("flag on: Resume on the card of a paused Hands run reaches the computer, once", async ({ page }) => {
  const pane = await open(page, { hands: "paused" })
  const hands = pane.locator('[data-computer-card="holder"]')
  await hands.getByRole("button", { name: "Resume", exact: true }).click()
  expect((await calls(page)).filter((call) => call.method === "command")).toEqual([
    { method: "command", command: "resume" },
  ])
  await expect(hands).toBeVisible()
  // As the desktop sends it once it goes on.
  const rest = { queue: [], escStops: false, stopChord: "Esc", lease: 1, reduceMotion: false }
  await pushState(page, { ...rest, ...computerScript("working")!.state } as Computer.ComputerState)
  await expect(hands.getByRole("button", { name: "Take over" })).toBeVisible()
  await expect(hands.getByRole("button", { name: "Resume", exact: true })).toHaveCount(0)
})

test("flag on: a subagent whose session is gone leaves the keyboard on what says so", async ({ page }) => {
  const pane = await open(page)
  await pane.getByRole("button", { name: "Swarm worker 3", exact: true }).focus()
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/ses_worker3/)
  await expect(page.locator("[data-vxs-session-missing]").getByRole("heading", { level: 1 })).toBeFocused()
})
