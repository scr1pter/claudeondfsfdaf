import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import { signature } from "../../utils/app"
import { expect, lastUserText, newProject, newSession, openProject } from "../helpers"
import {
  automationsRow,
  bridgeDesktop,
  chooseModel,
  desktopTest as test,
  engineJSON,
  nextAt,
  openAutomations,
  SCHEDULER,
  shareScriptedProvider,
  token,
} from "./support"

// Feature 38, Scheduled automations. Automations run from the desktop app's scheduler (packages/desktop scheduled-agents),
// which this group's desktop stand-in runs unchanged outside Electron, against the run's real engine and scripted model.
// The page reaches it through window.api.scheduledAgents, as the desktop preload gives it. The stand-in's clock can be
// moved, which stands for the computer's clock changing and for days passing while Vector was closed; a tick does what
// the scheduler's 20-second timer does, now. Automations run on the V2 session engine, which reads the scripted provider
// from the global config file (shareScriptedProvider).

type Automation = {
  id: string
  title?: string
  prompt: string
  status: string
  paused?: boolean
  runAt: string
  recurrence?: { kind: string; time?: string }
  model?: { providerID: string; id: string }
  targets?: { directory: string; sessionId?: string }[]
  results?: { status: string; sessionId?: string; error?: string }[]
  missedRuns?: number
  sessionId?: string
}

const MODEL = { providerID: "scripted", id: "test-model" }

/** The app re-reads the schedule when its window gets focus, as when the user comes back to it. */
async function refocus(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
}

/** What the way in to Automations says with one automation on schedule at 9:00: Home's section, or the sidebar's row. */
async function expectOneScheduled(page: Page) {
  if (await signature(page)) return expect(automationsRow(page)).toContainText("9:00")
  await expect(page.locator("[data-vector-home-automations]")).toContainText("1 automation on schedule")
}

/** What the way in to Automations says with nothing on schedule. */
async function expectNoneScheduled(page: Page) {
  if (await signature(page)) return expect(automationsRow(page)).toHaveText("Automations")
  await expect(page.locator('[data-action="home-open-automations"]')).toContainText("Set up a recurring run")
}

/** Has the open form run its automation every day at 9:00, in a new session each time, in `repository`. */
async function everyDayAtNine(screen: Locator, repository: string) {
  // The repository that is open is already ticked.
  await expect(screen.getByRole("checkbox", { name: repository })).toBeChecked()
  if (!(await signature(screen.page()))) {
    await expect(screen.getByRole("combobox", { name: `Session for ${repository}` })).toHaveValue("")
    await screen.locator("#automation-repeat").selectOption("daily")
    return screen.locator("#automation-when").fill("09:00")
  }
  await expect(
    screen.getByRole("button", { name: `Each run in ${repository}: Start a new session each run`, exact: true }),
  ).toBeVisible()
  const daily = screen.getByRole("group", { name: "Repeat" }).getByRole("button", { name: "Every day", exact: true })
  await daily.click()
  await expect(daily).toHaveAttribute("aria-pressed", "true")
  await screen.getByRole("textbox", { name: "Time", exact: true }).fill("9:00 AM")
  await expect(screen.locator("#vxs-auto-summary")).toContainText("Every day at 9:00 AM · first run")
}

/** An automation in the list, by its title. */
function automation(screen: Locator, title: string) {
  return screen.locator("div.group", { hasText: title }).or(screen.getByRole("article", { name: title, exact: true }))
}

/** Presses one of an automation's buttons, which show under the pointer. The new design's say which one they act on. */
async function press(row: Locator, action: "Pause" | "Resume" | "Delete", title: string) {
  await row.hover()
  await row.getByRole("button", { name: new RegExp(`^${action}( ${title})?$`) }).click()
  // The new design asks before it deletes.
  if (action === "Delete" && (await signature(row.page())))
    await row
      .getByRole("group", { name: "Confirm delete" })
      .getByRole("button", { name: "Delete", exact: true })
      .click()
}

test("an automation made in the app runs on its schedule, and Pause, Resume and Delete act on it", async ({
  page,
  model,
  desktop,
}) => {
  const project = await newProject("automations")
  const task = token("morning-report")
  const title = "Morning report"
  await model.queue({ match: task, text: "The morning report is written." })
  shareScriptedProvider()
  const stand = await desktop.start()
  await bridgeDesktop(page, stand, SCHEDULER)
  const list = () => stand.call<Automation[]>("/scheduled/list")
  const tick = () => stand.call<Automation[]>("/scheduled/tick")
  const clock = (at: Date) => stand.call("/clock", { offset: at.getTime() - Date.now() })

  // Unattended runs use the model the user last chose, in a session's composer.
  await openProject(page, project)
  await newSession(page)
  await chooseModel(page)
  // The old design has Automations on Home: back there with the app's own Home button, as a user goes there. (A full
  // page load of "/" at this point crashed the headless renderer in this container: ERR_INSUFFICIENT_RESOURCES on
  // Vite's unbundled modules, then "Target crashed".) The new design has it in the sidebar, beside every page.
  if (!(await signature(page))) {
    await page.getByRole("button", { name: "Home", exact: true }).first().click()
    await expect(page.locator("[data-vector-home]")).toBeVisible()
  }
  await expectNoneScheduled(page)

  const screen = await openAutomations(page)
  await screen.getByRole("button", { name: "New automation", exact: true }).click()
  await screen
    .locator("#automation-prompt")
    .or(screen.getByLabel("What should Vector do, every time?"))
    .fill(`Write the morning report ${task}`)
  await screen.locator("#automation-title").or(screen.getByLabel("Name (optional)")).fill(title)
  await everyDayAtNine(screen, path.basename(project))
  await screen.getByRole("button", { name: "Create automation", exact: true }).click()
  // The desktop scheduler got it, and the app said nothing went wrong. (Soft, so a failure below says which side lost
  // it.)
  await expect.soft(page.getByText("Choose a model first")).toBeHidden()
  await expect.configure({ soft: true }).poll(async () => (await list()).length).toBe(1)

  const row = automation(screen, title)
  await expect(row).toContainText(/Every day at 9:00/)
  await expect(row).toContainText("new session each run")
  await expect(row).toContainText("not run yet")
  // The desktop scheduler holds it: daily at 09:00, in this repository, on the chosen model, first at the next 09:00.
  const first = nextAt(9)
  const [created] = await list()
  expect(created).toMatchObject({
    title,
    prompt: `Write the morning report ${task}`,
    status: "scheduled",
    recurrence: { kind: "daily", time: "09:00" },
    model: MODEL,
    targets: [{ directory: project }],
  })
  expect(new Date(created.runAt).getTime()).toBe(first.getTime())
  await screen.getByRole("button", { name: "Close automations", exact: true }).click()
  await expect(screen).toBeHidden()
  await expectOneScheduled(page)

  // Paused, it does not run when its time comes.
  await openAutomations(page)
  await press(row, "Pause", title)
  await expect(row).toContainText("paused")
  await expect(row).toContainText("Paused")
  expect((await list())[0]).toMatchObject({ paused: true, status: "scheduled" })
  await clock(new Date(first.getTime() + 60_000))
  expect((await tick())[0]).toMatchObject({ paused: true, status: "scheduled" })
  expect((await model.hits()).filter((hit) => lastUserText(hit.body).includes(task))).toHaveLength(0)

  // Resumed, the occurrence it missed while paused is dropped, not caught up: the next run is tomorrow's.
  await press(row, "Resume", title)
  await expect(row).not.toContainText("paused")
  const second = nextAt(9, new Date(first.getTime() + 60_000))
  await expect.poll(async () => (await list())[0].paused ?? false).toBe(false)
  expect(new Date((await list())[0].runAt).getTime()).toBe(second.getTime())

  // When that time comes it runs once, in a new session in the repository, on the chosen model.
  await clock(new Date(second.getTime() + 60_000))
  const [ran] = await tick()
  expect(ran.status).toBe("scheduled")
  expect(ran.results).toEqual([expect.objectContaining({ status: "completed", directory: project })])
  expect(new Date(ran.runAt).getTime()).toBe(nextAt(9, new Date(second.getTime() + 60_000)).getTime())
  const turns = (await model.hits()).filter((hit) => lastUserText(hit.body).includes(task))
  expect(turns).toHaveLength(1)
  expect(turns[0].body.model).toBe("test-model")
  const sessionID = ran.results?.[0]?.sessionId ?? ran.sessionId ?? ""
  expect((await engineJSON<{ directory: string }>(`/session/${sessionID}`)).directory).toBe(project)
  // Automations run on the V2 session engine, which keeps the run's transcript under /api/session. (The app's session
  // view reads the classic route, which lacks it: launcher.spec.ts shows that bug.)
  expect(JSON.stringify(await engineJSON(`/api/session/${sessionID}/message?limit=20`))).toContain(
    "The morning report is written.",
  )
  await refocus(page)
  await expect(row).toContainText("completed")

  // Delete takes it off the schedule.
  await press(row, "Delete", title)
  await expect(row).toHaveCount(0)
  expect(await list()).toEqual([])
  await screen.getByRole("button", { name: "Close automations", exact: true }).click()
  await expect(screen).toBeHidden()
  await expectNoneScheduled(page)
})

test("after Vector was closed for days, a daily automation catches up with one run and says what it skipped; a clock set back runs nothing", async ({
  page,
  model,
  desktop,
}) => {
  const project = await newProject("automations-catch-up")
  const task = token("digest")
  const title = "Daily digest"
  await model.queue(
    { match: task, text: "Digest after the break." },
    { match: task, text: "Digest on time." },
  )
  const first = nextAt(9)
  shareScriptedProvider()
  const closed = await desktop.start()
  await closed.call("/scheduled/create", {
    args: [
      {
        title,
        prompt: `Write the daily digest ${task}`,
        recurrence: { kind: "daily", time: "09:00" },
        model: MODEL,
        directory: project,
        targets: [{ directory: project }],
        runAt: first.toISOString(),
      },
    ],
  })
  // Vector quits, and stays closed past three 09:00s.
  await closed.stop()
  const reopened = await desktop.start()
  const away = new Date(first.getTime() + 2 * 86_400_000 + 2 * 3_600_000)
  await reopened.call("/clock", { offset: away.getTime() - Date.now() })
  const [caught] = await reopened.call<Automation[]>("/scheduled/tick")
  const turns = async () => (await model.hits()).filter((hit) => lastUserText(hit.body).includes(task)).length
  expect(await turns()).toBe(1)
  expect(caught).toMatchObject({ status: "scheduled", missedRuns: 2 })
  expect(caught.results?.[0]?.status).toBe("completed")
  const next = nextAt(9, away)
  expect(new Date(caught.runAt).getTime()).toBe(next.getTime())

  await bridgeDesktop(page, reopened, SCHEDULER)
  await openProject(page, project)
  const row = automation(await openAutomations(page), title)
  await expect(row).toContainText(
    "Caught up with a single run; 2 earlier runs were missed while Vector was closed and will not be replayed.",
  )
  await expect(row).toContainText("completed")

  // The computer's clock goes back a day: nothing is due, nothing runs, and the schedule stays where it was.
  await reopened.call("/clock", { offset: away.getTime() - 86_400_000 - Date.now() })
  const [back] = await reopened.call<Automation[]>("/scheduled/tick")
  expect(await turns()).toBe(1)
  expect(back).toMatchObject({ status: "scheduled", runAt: caught.runAt })

  // Then it jumps to just past the next run: that one runs, once, and the catch-up note goes.
  await reopened.call("/clock", { offset: next.getTime() + 60_000 - Date.now() })
  const [onTime] = await reopened.call<Automation[]>("/scheduled/tick")
  expect(await turns()).toBe(2)
  expect(onTime.missedRuns).toBeUndefined()
  expect(new Date(onTime.runAt).getTime()).toBe(nextAt(9, new Date(next.getTime() + 60_000)).getTime())
  await refocus(page)
  await expect(row).not.toContainText("Caught up with a single run")
})

test("the session an automation opens is named after the automation", async ({ model, desktop }) => {
  const project = await newProject("automations-title")
  const task = token("cleanup")
  await model.queue({ match: task, text: "Cleaned up." })
  shareScriptedProvider()
  const stand = await desktop.start()
  await stand.call("/scheduled/create", {
    args: [
      {
        title: "Weekly cleanup",
        prompt: `Clean up stale branches ${task}`,
        recurrence: { kind: "weekly", time: "09:00", weekday: 1 },
        model: MODEL,
        directory: project,
        targets: [{ directory: project }],
        runAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    ],
  })
  await stand.call("/clock", { offset: 2 * 3_600_000 })
  const [ran] = await stand.call<Automation[]>("/scheduled/tick")
  expect(ran.results?.[0]?.status).toBe("completed")
  const session = await engineJSON<{ title: string }>(`/session/${ran.results?.[0]?.sessionId}`)
  expect(session.title).toBe("Weekly cleanup")
})

test("an automation whose model can no longer run fails with the reason instead of running for hours", async ({
  model,
  desktop,
}) => {
  // bug: a V2 session whose model cannot be resolved fails its drain before any assistant message exists. The
  // scheduler's waitForSessionCompletion (scheduled-agents.ts) only settles on an assistant message, so it polls
  // /api/session/active and /context every 1.5 s until its six-hour limit: the automation reads "running" all that time,
  // with no error, and holds its in-flight slot. Repro: create an automation on a model the config no longer lists
  // (here scripted/retired-model), run it (tray "Run scheduled task now" or its time coming): the engine logs "Failed to
  // drain Session ... Model unavailable: scripted/retired-model" at once, and results[0] stays "running".
  test.fail(true, "bug: an automation whose model is unavailable stays running for six hours instead of failing")
  const project = await newProject("automations-retired-model")
  const task = token("retired")
  shareScriptedProvider()
  const stand = await desktop.start()
  await stand.call("/scheduled/create", {
    args: [
      {
        title: "Retired model",
        prompt: `Tidy the changelog ${task}`,
        recurrence: { kind: "daily", time: "09:00" },
        model: { providerID: "scripted", id: "retired-model" },
        directory: project,
        targets: [{ directory: project }],
        runAt: nextAt(9).toISOString(),
      },
    ],
  })
  await stand.call("/tray/click", { label: "Run scheduled task now" })
  await expect
    .poll(async () => (await stand.call<Automation[]>("/scheduled/list"))[0].results?.[0], { timeout: 30_000 })
    .toMatchObject({ status: "failed", error: expect.stringContaining("retired-model") })
  expect((await model.hits()).filter((hit) => lastUserText(hit.body).includes(task))).toHaveLength(0)
})
