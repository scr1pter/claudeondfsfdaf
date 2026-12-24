import type { Locator } from "@playwright/test"
import { signature } from "../../utils/app"
import {
  escapeSettings,
  expect,
  flip,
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
  openCard,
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

/** The Limits of Settings > Agents: a card of the old design's page, a section of the new one's. */
function limitsOf(settings: Locator) {
  return settings
    .locator('[data-component="subagent-limits"]')
    .or(settings.getByRole("region", { name: "Limits", exact: true }))
}

/** Checks the saved "At once": a field shows it in the old design, the button of a menu in the new one. */
async function expectAtOnce(limits: Locator, value: string) {
  if (await signature(limits.page()))
    return expect(limits.getByRole("button", { name: `At once ${value}`, exact: true })).toBeVisible()
  await expect(limits.getByRole("textbox", { name: /^At once/ })).toHaveValue(value)
}

/** Types and saves "At once". The new design's menu lists only some numbers; Other… opens a field for the rest. */
async function saveAtOnce(limits: Locator, value: string) {
  if (!(await signature(limits.page()))) {
    await limits.getByRole("textbox", { name: /^At once/ }).fill(value)
    return limits.getByRole("button", { name: "Save limits", exact: true }).click()
  }
  await limits.getByRole("button", { name: /^At once \d+$/ }).click()
  await limits.page().getByRole("menuitemradio", { name: "Other…", exact: true }).click()
  await limits.getByRole("textbox", { name: "At once", exact: true }).fill(value)
  await limits.getByRole("button", { name: "Save", exact: true }).click()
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
  await escapeSettings(page)

  await sendPrompt(page, prompts[1])
  await waitForReply(page, `Answered ${prompts[1]}.`)

  const again = await openSettings(page, "Agents")
  await expect(again.getByRole("switch", { name: "General subagents", exact: true })).not.toBeChecked()
  await flip(again, "General subagents", true)
  await flip(again, "Security specialist", true)
  await expect.poll(() => [agentDisabled("general"), agentDisabled("security")]).toEqual([false, false])
  await escapeSettings(page)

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
  const limits = limitsOf(settings)
  await expect(limits.getByRole("heading", { name: "Limits" })).toBeVisible()
  await expectAtOnce(limits, "8")
  await saveAtOnce(limits, "1")
  await expect
    .poll(() => (globalConfig().budget as { subagents?: { running?: number } } | undefined)?.subagents?.running)
    .toBe(1)
  await escapeSettings(page)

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
  // The card of a batch is named after the prompt that started it.
  await openCard(panel, ask)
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
  const card = limitsOf(again)
  await expectAtOnce(card, "1")
  await card.getByRole("button", { name: "Reset to defaults", exact: true }).click()
  await expect
    .poll(() => (globalConfig().budget as { subagents?: { running?: number } } | undefined)?.subagents?.running)
    .toBe(8)
  await expectAtOnce(card, "8")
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
