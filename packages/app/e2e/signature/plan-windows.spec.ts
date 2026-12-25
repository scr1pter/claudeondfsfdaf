// One plan open in two windows (U44): what the person writes in one is never lost by what they do in the other, and a
// plan is approved once. Both windows talk to one conversation, which refuses what the engine refuses
// (packages/engine/src/session/plan-message.ts).
// Run: bunx playwright test e2e/signature/plan-windows.spec.ts (CI only).
import { expect, test, type Page, type Route } from "@playwright/test"
import { Plan } from "@vectordevai/core/session/plan"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { installScenario, projects, WARN_ID } from "../tools/signature-scenarios/base"
import scenario, { PLAN, planMessages } from "../tools/signature-scenarios/plan"
import { seedSignature } from "./flag"

const NOTE = "Use the words ‘Evidence may be stale’."
const cors = { "access-control-allow-origin": "*" }
type Post = { messageID?: string; agent?: string; model?: object; parts: { type: string }[] }

async function windows(page: Page, options: { refuseMode?: (window: number) => boolean } = {}) {
  const setup = scenario({ modes: true })
  const messages: ReturnType<typeof planMessages> = planMessages({ modes: true })
  const session = setup.mock.sessions.find((item) => item.id === WARN_ID)!
  const queues: unknown[][] = [[], []]
  const work = { busy: false, refused: 0, hold: undefined as Promise<void> | undefined, asked: 0 }
  const told: string[] = []
  const push = (type: string, properties: Record<string, unknown>) =>
    queues.forEach((queue) =>
      queue.push({
        directory: projects[0]!.directory,
        payload: { type, properties: { sessionID: WARN_ID, ...properties } },
      }),
    )
  const view = () => Plan.fold({ messages, working: work.busy })
  const refuse = (route: Route, message: string) => {
    work.refused++
    return route.fulfill({ status: 400, headers: cors, json: { name: "UnknownError", data: { message } } })
  }
  const post = async (route: Route) => {
    if (route.request().method() !== "POST") return route.fallback()
    work.asked++
    await work.hold
    const body: Post = route.request().postDataJSON()
    const op = Plan.opOf(body.parts as never)
    const now = view()
    if (op?.op === "approve" || op?.op === "edit") {
      if (now.approved) return refuse(route, "This plan is already approved. Nothing was sent.")
      if (now.plan?.version !== (op.op === "edit" ? op.base : op.version))
        return refuse(route, "The plan has changed since you opened it. Nothing was sent.")
    }
    const id = body.messageID ?? `msg_${(Date.now() * 4096).toString(16)}z${messages.length}`
    const info = {
      id,
      sessionID: WARN_ID,
      role: "user" as const,
      agent: body.agent,
      model: body.model ?? { providerID: "vector-plan", modelID: "vector/codium-auto" },
      time: { created: Date.now() },
    }
    const parts = body.parts.map((part, index) => ({
      id: `prt_${id}_${index}`,
      sessionID: WARN_ID,
      messageID: id,
      ...part,
    }))
    messages.push({ info, parts })
    push("message.updated", { info })
    parts.forEach((part) => push("message.part.updated", { part, time: Date.now() }))
    if (op?.op === "approve") {
      work.busy = true
      push("session.status", { status: { type: "busy" } })
    }
    return route.fulfill({ status: 200, headers: cors, json: { info, parts } })
  }
  const open = async (target: Page, index: number) => {
    const queue = queues[index]!
    const mock = {
      ...setup.mock,
      eventRetry: 150,
      events: () => queue.splice(0),
      sessionStatus: () => (work.busy ? { [WARN_ID]: { type: "busy" } } : {}),
      pageMessages: ((id, limit, before) =>
        id === WARN_ID
          ? { items: messages }
          : setup.mock.pageMessages(id, limit, before)) as typeof setup.mock.pageMessages,
    }
    await target.setViewportSize({ width: 1520, height: 900 })
    await target.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
    await installScenario(target, { ...setup, mock }, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
    await target.route(new RegExp(`/session/${WARN_ID}/(prompt_async|message)(\\?|$)`), post)
    await target.route(new RegExp(`/session/${WARN_ID}/mode(\\?|$)`), (route) => {
      const mode: string = route.request().postDataJSON().mode
      if (options.refuseMode?.(index))
        return route.fulfill({ status: 403, headers: cors, json: { message: "Not this window's to change." } })
      told.push(mode)
      Object.assign(session, { metadata: { ...(session.metadata as object), "vector.mode": { mode, by: "key" } } })
      push("session.updated", { info: session })
      return route.fulfill({ status: 200, headers: cors, json: session })
    })
    await seedSignature(target, { storage: setup.storage })
    await target.goto(setup.paths.session)
    await target.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await target.locator('[data-vxs-tool="panels"]').click()
    await target.getByRole("menuitemradio", { name: /^Plan/ }).click()
    await expect(pane(target)).toBeVisible()
    await expect(chips(target)).toContainText(NOTE)
    return target
  }
  const one = await open(page, 0)
  const two = await open(await page.context().newPage(), 1)
  return {
    one,
    two,
    view,
    told,
    refused: () => work.refused,
    /** What both send now arrives together: neither has heard of the other's. */
    async together(act: () => Promise<unknown>) {
      const gate = Promise.withResolvers<void>()
      const before = work.asked
      work.hold = gate.promise
      await act()
      await expect.poll(() => work.asked).toBe(before + 2)
      work.hold = undefined
      gate.resolve()
    },
    mode: () => (session.metadata as Record<string, { mode?: string }>)["vector.mode"]?.mode,
    approvals: () =>
      messages.filter((message) => Plan.opOf(message.parts as never)?.op === "approve").map((message) => message.parts),
  }
}

const pane = (page: Page) => page.locator('#review-panel:not([inert]) [data-vxs-screen="plan"]')
const footer = (page: Page) => pane(page).locator('[data-part="footer"]')
const chips = (page: Page) => page.locator('[data-vxs-plan="chip"]')
const mode = (page: Page) => page.locator('[data-component="vxs-chip-row"] [data-action="prompt-mode"]')
const title = (page: Page, step: number) => pane(page).getByRole("textbox", { name: `Step ${step} title`, exact: true })
const press = (page: Page, name: string) => footer(page).getByRole("button", { name, exact: true }).click()

async function comment(page: Page, step: number, text: string) {
  await pane(page)
    .getByRole("button", { name: `Comment on step ${step}`, exact: true })
    .click()
  await pane(page)
    .getByRole("textbox", { name: `Comment on step ${step}`, exact: true })
    .fill(text)
}

async function chooseFull(page: Page) {
  await press(page, "Run in Manual")
  await page.getByRole("menuitemradio", { name: /^Full access/ }).click()
}

test("a comment written in one window is still there after the other approved", async ({ page }) => {
  const app = await windows(page)
  await comment(app.one, 2, "Keep the old name")
  await pane(app.one).getByRole("button", { name: "Add comment", exact: true }).click()
  await comment(app.one, 1, "Half a thought")
  await press(app.two, "Approve and run")
  await expect.poll(() => app.view().state).toBe("running")
  await expect(pane(app.one)).toHaveAttribute("data-state", "running")
  await expect(mode(app.one)).toHaveAccessibleName("Mode: Manual")
  await expect(chips(app.one).filter({ hasText: "Keep the old name" })).toHaveCount(1)
  await expect(
    pane(app.one)
      .getByRole("textbox", { name: "Comment on step 1", exact: true })
      .or(chips(app.one).filter({ hasText: "Half a thought" })),
  ).toBeVisible()
})

test("a plan approved in both windows at once runs once, in the mode it was approved in", async ({ page }) => {
  const app = await windows(page)
  await comment(app.two, 2, "Only in the second window")
  await pane(app.two).getByRole("button", { name: "Add comment", exact: true }).click()
  await comment(app.one, 2, "Only in the first window")
  await pane(app.one).getByRole("button", { name: "Add comment", exact: true }).click()
  await chooseFull(app.one)
  await chooseFull(app.two)
  await app.together(() => Promise.all([press(app.one, "Approve and run"), press(app.two, "Approve and run")]))
  await expect.poll(app.refused).toBe(1)
  for (const window of [app.one, app.two]) {
    await expect(pane(window)).toHaveAttribute("data-state", "running")
    await expect(mode(window)).toHaveAccessibleName("Mode: Full access")
  }
  expect(app.approvals()).toHaveLength(1)
  expect(app.mode()).toBe("full")
  // The comments of the one that was refused still wait in its own box.
  const sent = JSON.stringify(app.approvals())
  const [late, words] = sent.includes("Only in the first window")
    ? [app.two, "Only in the second window"]
    : [app.one, "Only in the first window"]
  await expect(chips(late).filter({ hasText: words })).toHaveCount(1)
})

test("an approval whose mode is refused in one window leaves the plan to the other", async ({ page }) => {
  const app = await windows(page, { refuseMode: (window) => window === 0 })
  await chooseFull(app.one)
  await press(app.one, "Approve and run")
  await expect(app.one.getByText("Vector could not change the mode").first()).toBeVisible()
  expect(app.approvals()).toHaveLength(0)
  await expect(mode(app.one)).toHaveAccessibleName("Mode: Plan")
  await expect(chips(app.one)).toContainText(NOTE)
  await press(app.two, "Approve and run")
  await expect(pane(app.one)).toHaveAttribute("data-state", "running")
  expect(app.approvals()).toHaveLength(1)
  expect(app.mode()).toBe("manual")
})

for (const together of [false, true])
  test(`two edits of one plan ${together ? "saved at once" : "saved one after the other"}: the later one keeps its words`, async ({
    page,
  }) => {
    const app = await windows(page)
    for (const [window, words] of [
      [app.one, "From the first"],
      [app.two, "From the second"],
    ] as const) {
      await press(window, "Edit")
      await title(window, 1).fill(words)
    }
    if (together) await app.together(() => Promise.all([press(app.one, "Save plan"), press(app.two, "Save plan")]))
    if (!together) {
      await press(app.one, "Save plan")
      await expect(title(app.one, 1)).toHaveCount(0)
    }
    await expect.poll(() => app.view().versions.length).toBe(2)
    const first = app.view().plan!.steps[0]!.title === "From the first"
    const [saved, late, words] = first ? [app.one, app.two, "From the second"] : [app.two, app.one, "From the first"]
    await expect(title(saved, 1)).toHaveCount(0)
    if (together) await expect.poll(app.refused).toBe(1)
    // What the one that saved had kept on disk is gone, and the words of the other are not.
    if (!together) {
      await expect(title(late, 1)).toHaveValue(words)
      await late.reload()
    }
    await expect(title(late, 1)).toHaveValue(words)
    if (!together) await press(late, "Save plan")
    await expect(footer(late).getByRole("alert")).toHaveText(
      "This plan was changed in another window while you were editing.",
    )
    await expect(title(late, 1)).toHaveValue(words)
    expect(app.view().versions).toHaveLength(2)
  })

test("an edit that is not saved when the other window approves can be copied", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  const app = await windows(page)
  await press(app.one, "Edit")
  await title(app.one, 1).fill("My better title")
  await press(app.two, "Approve and run")
  await expect(pane(app.one)).toHaveAttribute("data-state", "running")
  await expect(app.one.getByText("The plan was approved without your changes")).toBeVisible()
  await expect(pane(app.one).getByText(PLAN.steps[0]!.title, { exact: true })).toBeVisible()
  await app.one.bringToFront()
  await app.one.getByRole("button", { name: "Copy your changes", exact: true }).click()
  await expect.poll(() => app.one.evaluate(() => navigator.clipboard.readText())).toContain("My better title")
  expect(app.approvals()).toHaveLength(1)
})
