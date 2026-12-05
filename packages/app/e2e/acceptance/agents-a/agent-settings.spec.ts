import type { Locator } from "@playwright/test"
import {
  expect,
  newProject,
  newSession,
  openProject,
  openSettings,
  restartEngine,
  sendPrompt,
  test,
  waitForReply,
} from "../helpers"
import {
  childTurns,
  concurrentEngine,
  globalConfig,
  lastUserText,
  openTasks,
  rootSession,
  taskList,
  token,
  toolDescription,
} from "./support"

// Feature 28's switches and limits: Settings > Agents writes the engine's global config, and the next request the
// engine sends the model shows the change (the task tool's list of agent types), as does how many subagents run at
// once. Saving a setting changes the global config, so the next spec file gets the default engine back. The limit
// tests run on an engine whose scripted model takes several requests at once (see concurrentEngine), so a second
// subagent waits only because of the limit under test.

// Signed out (the run has no Vector account), the engine refuses the Agents tab's Playbooks listing with a 400, which the
// browser logs as a failed resource.
test.use({
  allowedErrors: {
    "signed out, the engine refuses the Playbooks listing":
      /^engine 400: GET \/experimental\/workflow\/playbooks(\?.*)?$/,
    "the browser logs that refusal as a failed resource":
      /^console error: Failed to load resource: .* 400 .*\/experimental\/workflow\/playbooks(\?.*)?\)$/,
  },
})

function agentSwitch(settings: Locator, name: string) {
  return settings.locator('[data-component="switch"]').filter({ hasText: name })
}

async function flip(settings: Locator, name: string, on: boolean) {
  const item = agentSwitch(settings, name)
  await item.locator('[data-slot="switch-control"]').click()
  const input = settings.getByRole("switch", { name, exact: true })
  if (on) await expect(input).toBeChecked()
  else await expect(input).not.toBeChecked()
}

function agentDisabled(id: string) {
  const agent = globalConfig().agent as Record<string, { disable?: boolean }> | undefined
  return agent?.[id]?.disable
}

test("the General subagents and specialist switches change which agents the task tool offers", async ({
  page,
  model,
}) => {
  const project = await newProject("agent-switches")
  const prompts = [token("before"), token("off"), token("on")]
  await model.queue(...prompts.map((match) => ({ match, text: `Answered ${match}.` })))
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, prompts[0])
  await waitForReply(page, `Answered ${prompts[0]}.`)

  const settings = await openSettings(page, "Agents")
  await expect(settings.getByRole("switch", { name: "General subagents", exact: true })).toBeChecked()
  await flip(settings, "General subagents", false)
  await flip(settings, "Security specialist", false)
  await expect.poll(() => [agentDisabled("general"), agentDisabled("security")]).toEqual([true, true])
  await page.keyboard.press("Escape")
  await expect(settings).toBeHidden()

  await sendPrompt(page, prompts[1])
  await waitForReply(page, `Answered ${prompts[1]}.`)

  const again = await openSettings(page, "Agents")
  await expect(again.getByRole("switch", { name: "General subagents", exact: true })).not.toBeChecked()
  await flip(again, "General subagents", true)
  await flip(again, "Security specialist", true)
  await expect.poll(() => [agentDisabled("general"), agentDisabled("security")]).toEqual([false, false])
  await page.keyboard.press("Escape")
  await expect(again).toBeHidden()

  await sendPrompt(page, prompts[2])
  await waitForReply(page, `Answered ${prompts[2]}.`)

  const [before, off, on] = (await model.chats()).map((hit) => toolDescription(hit, "task") ?? "")
  expect(before).toMatch(/^- general:/m)
  expect(before).toMatch(/^- security:/m)
  // Off: neither general nor security is offered; the other specialists still are.
  expect(off).not.toMatch(/^- general:/m)
  expect(off).not.toMatch(/^- security:/m)
  expect(off).toMatch(/^- explore:/m)
  expect(on).toMatch(/^- general:/m)
  expect(on).toMatch(/^- security:/m)
})

test.afterAll(() => restartEngine())

test("At once in Settings > Agents makes a second subagent wait for a free slot", async ({ page, model }) => {
  await concurrentEngine()
  const project = await newProject("agent-limits")
  await openProject(page, project)
  const settings = await openSettings(page, "Agents")
  const limits = settings.locator('[data-component="subagent-limits"]')
  await expect(limits.getByRole("heading", { name: "Limits" })).toBeVisible()
  const atOnce = limits.getByRole("textbox", { name: /^At once/ })
  await expect(atOnce).toHaveValue("8")
  await atOnce.fill("1")
  await limits.getByRole("button", { name: "Save limits", exact: true }).click()
  await expect
    .poll(() => (globalConfig().budget as { subagents?: { running?: number } } | undefined)?.subagents?.running)
    .toBe(1)
  await page.keyboard.press("Escape")
  await expect(settings).toBeHidden()

  const ask = token("slots")
  const first = token("first")
  const second = token("second")
  await model.queue(
    {
      match: ask,
      tools: [
        {
          name: "task",
          input: {
            tasks: [
              { description: "First in line", prompt: `${first}: report one.` },
              { description: "Second in line", prompt: `${second}: report two.` },
            ],
          },
        },
      ],
    },
    { match: ask, text: "Both helpers are launched." },
    { match: first, text: "One.", hold: 8_000 },
    { match: second, text: "Two.", hold: 8_000 },
  )
  await model.setDefault({ text: "Both helpers reported." })
  await newSession(page)
  await sendPrompt(page, `${ask}: launch two helpers`)
  await waitForReply(page, "Both helpers are launched.")
  const root = await rootSession(model)

  // One runs; the other waits for its slot, and Background tasks says why.
  await expect
    .poll(async () => (await taskList(root, project)).tasks.map((task) => task.status).sort())
    .toEqual(["queued", "running"])
  const waiting = (await taskList(root, project)).tasks.find((task) => task.status === "queued")!
  const panel = await openTasks(page)
  await expect(panel.getByRole("button", { name: `Open ${waiting.title} (Subagent, Not started)` })).toBeVisible()
  await expect(panel).toContainText("Queued: waiting for a free subagent slot")

  await expect
    .poll(async () => (await taskList(root, project)).tasks.map((task) => task.status), { timeout: 40_000 })
    .toEqual(["completed", "completed"])
  // They never ran together: the second's first request came once the first's held reply had ended.
  const turns = (await childTurns(model, root)).sort((a, b) => a.at - b.at)
  expect(turns).toHaveLength(2)
  expect(turns[1].at - turns[0].at).toBeGreaterThanOrEqual(7_500)
  // Each helper's report reaches the main agent in its own notification, and it answers both.
  await expect
    .poll(
      async () => (await model.chats()).filter((hit) => lastUserText(hit.body).includes("<task-notification")).length,
    )
    .toBe(2)
  await waitForReply(page, "Both helpers reported.")

  // Reset to defaults writes the defaults back.
  const again = await openSettings(page, "Agents")
  const card = again.locator('[data-component="subagent-limits"]')
  await expect(card.getByRole("textbox", { name: /^At once/ })).toHaveValue("1")
  await card.getByRole("button", { name: "Reset to defaults", exact: true }).click()
  await expect
    .poll(() => (globalConfig().budget as { subagents?: { running?: number } } | undefined)?.subagents?.running)
    .toBe(8)
  await expect(card.getByRole("textbox", { name: /^At once/ })).toHaveValue("8")
})

// Repro: with budget.subagents.running 1, launch two subagents in one task call and read
// GET /experimental/session/<root>/tasks while the second waits. Expected: the waiting task carries queuedReason
// "Waiting for a free subagent slot", which Task.Info defines and `vector tasks` prints for a queued task. Actual: status
// is "queued" with no queuedReason; TaskManager's observe() never maps the record's slotReason onto it (only the task
// tool's part metadata carries it, which is where the app's pane reads it).
test("the task list says why a subagent waits for a slot", async ({ page, model }) => {
  test.fail(true, "bug: GET /experimental/session/:id/tasks leaves queuedReason out for a slot-queued subagent")
  await concurrentEngine({ budget: { subagents: { running: 1 } } })
  const project = await newProject("agent-queued-reason")
  const ask = token("reason")
  await model.queue(
    {
      match: ask,
      tools: [
        {
          name: "task",
          input: {
            tasks: [
              { description: "Runs first", prompt: `${token("one")}: report one.` },
              { description: "Waits its turn", prompt: `${token("two")}: report two.` },
            ],
          },
        },
      ],
    },
    { match: ask, text: "Two helpers are launched." },
  )
  await model.setDefault({ text: "Reported.", hold: 3_000 })
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `${ask}: launch two helpers`)
  await waitForReply(page, "Two helpers are launched.")
  const root = await rootSession(model)
  await expect
    .poll(async () => (await taskList(root, project)).tasks.map((task) => task.status).sort())
    .toEqual(["queued", "running"])
  const waiting = (await taskList(root, project)).tasks.find((task) => task.status === "queued")
  expect(waiting?.queuedReason).toBe("Waiting for a free subagent slot")
  await expect
    .poll(async () => (await taskList(root, project)).tasks.map((task) => task.status), { timeout: 40_000 })
    .toEqual(["completed", "completed"])
  await expect
    .poll(
      async () => (await model.chats()).filter((hit) => lastUserText(hit.body).includes("<task-notification")).length,
    )
    .toBe(2)
  await waitForReply(page, "Reported.")
})
