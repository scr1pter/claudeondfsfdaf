import { signature } from "../../utils/app"
import { expect, lastUserText, newProject, newSession, openProject, sendPrompt, waitForReply } from "../helpers"
import {
  bridgeDesktop,
  desktopTest as test,
  nextAt,
  openAutomations,
  openSessionID,
  SCHEDULER,
  sessionMessages,
  shareScriptedProvider,
  token,
} from "./support"

// Feature 39, Background mode and the tray, which only the desktop app has. The desktop stand-in runs the desktop's own
// tray menu (tray.ts), background-mode decision (background-mode.ts) and scheduler, wired as the desktop's index.ts
// wires them, with Electron's Tray, Menu, Notification and app recorded instead of drawn: a spec reads the menu, clicks
// its items, and closes the last window. Electron's real tray icon, window lifecycle and native notifications are not
// part of this.

type Tray = { tooltip: string; items: { label?: string; enabled: boolean; type?: string }[] }
type Automation = { id: string; title?: string; status: string; paused?: boolean; runAt: string; results?: { status: string }[] }
type Closing = { keepAlive: boolean; reason: string; quitCalls: number }

const MODEL = { providerID: "scripted", id: "test-model" }

function labels(tray: Tray) {
  return tray.items.filter((item) => item.type !== "separator").map((item) => ({ label: item.label, enabled: item.enabled }))
}

test("the tray counts armed automations, pauses and resumes them all, and keeps Vector running while one is armed", async ({
  page,
  desktop,
}) => {
  const project = await newProject("tray")
  const stand = await desktop.start()
  const create = (title: string, runAt: Date, recurrence: Record<string, unknown>) =>
    stand.call("/scheduled/create", {
      args: [{ title, prompt: `${title} ${token("tray")}`, recurrence, model: MODEL, directory: project, runAt: runAt.toISOString() }],
    })

  // Nothing scheduled: closing the last window quits.
  expect((await stand.call<Tray>("/tray")).tooltip).toBe("Vector — Nothing scheduled")
  expect(labels(await stand.call<Tray>("/tray"))).toEqual([
    { label: "Nothing scheduled", enabled: false },
    { label: "Open Vector", enabled: true },
    { label: "Run scheduled task now", enabled: false },
    { label: "Pause all scheduled tasks", enabled: false },
    { label: "Quit Vector completely", enabled: true },
  ])

  const soon = new Date(Date.now() + 2 * 3_600_000)
  // Later than the one-off at any time of day: at a fixed hour it would be the next one, minutes away, once a day.
  const daily = nextAt((new Date().getHours() + 5) % 24)
  await create("Nightly tests", daily, { kind: "daily", time: `${String(daily.getHours()).padStart(2, "0")}:00` })
  await create("One-off cleanup", soon, { kind: "once", at: soon.toISOString() })
  const armed = await stand.call<Tray>("/tray")
  expect(armed.tooltip).toMatch(/^Vector — 2 scheduled tasks armed · next in \d+h/)
  expect(labels(armed)).toEqual([
    { label: armed.tooltip.replace("Vector — ", ""), enabled: false },
    { label: "Open Vector", enabled: true },
    { label: "Run scheduled task now", enabled: true },
    { label: "Pause all scheduled tasks", enabled: true },
    { label: "Quit Vector completely", enabled: true },
  ])
  // Closing the last window keeps Vector in the tray while something is armed.
  const kept = await stand.call<Closing>("/app/window-all-closed")
  expect(kept).toMatchObject({ keepAlive: true, quitCalls: 0 })
  expect(kept.reason).toMatch(/^2 scheduled tasks armed/)

  // Pause all: both are paused, the window says so, and with nothing armed closing the last window quits.
  const paused = await stand.call<Tray>("/tray/click", { label: "Pause all scheduled tasks" })
  expect(labels(paused)).toContainEqual({ label: "Resume all scheduled tasks", enabled: true })
  expect(labels(paused)).toContainEqual({ label: "Run scheduled task now", enabled: false })
  expect(paused.tooltip).toBe("Vector — Nothing scheduled")
  expect((await stand.call<Automation[]>("/scheduled/list")).map((record) => record.paused)).toEqual([true, true])
  expect(await stand.call<Closing>("/app/window-all-closed")).toMatchObject({
    keepAlive: false,
    reason: "Nothing scheduled",
    quitCalls: 1,
  })
  await bridgeDesktop(page, stand, SCHEDULER)
  await openProject(page, project)
  // Home's section counts what still runs beside what is paused; the new design's screen counts all of them.
  const place = (await signature(page))
    ? {
        count: (await openAutomations(page)).locator("header"),
        paused: "2 scheduled · 2 paused",
        armed: /2 scheduled(?! ·)/,
      }
    : {
        count: page.locator("[data-vector-home-automations]"),
        paused: "0 automations on schedule · 2 paused",
        armed: "2 automations on schedule",
      }
  await expect(place.count).toContainText(place.paused)

  // Resume all re-arms both.
  const resumed = await stand.call<Tray>("/tray/click", { label: "Resume all scheduled tasks" })
  expect(resumed.tooltip).toMatch(/^Vector — 2 scheduled tasks armed/)
  expect((await stand.call<Automation[]>("/scheduled/list")).map((record) => record.paused ?? false)).toEqual([
    false,
    false,
  ])
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  await expect(place.count).toContainText(place.armed)

  // The tray icon and Open Vector bring the window back.
  await stand.call("/tray/click", { label: "icon" })
  await stand.call("/tray/click", { label: "Open Vector" })
  expect(await stand.call("/app")).toEqual({ quitCalls: 1, opened: 2 })
})

test("Run scheduled task now runs the next automation and notifies when it is done; Quit Vector completely quits even with work armed", async ({
  model,
  desktop,
}) => {
  const project = await newProject("tray-run")
  const task = token("tray-run")
  await model.queue({ match: task, text: "Ran from the tray." })
  // The run goes to the V2 session engine, which reads the provider from the config file.
  shareScriptedProvider()
  const stand = await desktop.start()
  const first = nextAt(9)
  await stand.call("/scheduled/create", {
    args: [
      {
        title: "Morning lint",
        prompt: `Lint the repository ${task}`,
        recurrence: { kind: "daily", time: "09:00" },
        model: MODEL,
        directory: project,
        runAt: first.toISOString(),
      },
    ],
  })

  await stand.call("/tray/click", { label: "Run scheduled task now" })
  await expect
    .poll(async () => (await stand.call<Automation[]>("/scheduled/list"))[0].results?.[0]?.status, { timeout: 60_000 })
    .toBe("completed")
  expect((await model.hits()).filter((hit) => lastUserText(hit.body).includes(task))).toHaveLength(1)
  // Running early does not move the schedule: the next run is the day after the occurrence it stood in for.
  const [record] = await stand.call<Automation[]>("/scheduled/list")
  expect(record.status).toBe("scheduled")
  expect(new Date(record.runAt).getTime()).toBe(nextAt(9, new Date(first.getTime() + 60_000)).getTime())
  await expect
    .poll(() => stand.call("/tray/notifications"))
    .toEqual([{ title: "Morning lint finished", body: "Open Vector to read the transcript." }])

  // Quit Vector completely: the app quits, and the last window closing no longer keeps it in the tray.
  const after = await stand.call<Tray>("/tray/click", { label: "Quit Vector completely" })
  expect(after.tooltip).toBe("Vector — Quitting Vector")
  expect(await stand.call<Closing>("/app/window-all-closed")).toMatchObject({
    keepAlive: false,
    reason: "Quitting Vector",
    quitCalls: 2,
  })
})

test("Background mode Never quits with the last window when nothing is running, and Always stays resident", async ({
  desktop,
}) => {
  // Settings > General's Background card saves the preference through the desktop's set-background-mode channel, which
  // calls setBackgroundModePreference; the stand-in calls it the same way.
  const stand = await desktop.start()
  await stand.call("/background/preference", { value: "always" })
  expect(await stand.call<Closing>("/app/window-all-closed")).toMatchObject({
    keepAlive: true,
    reason: "Idle · staying resident",
    quitCalls: 0,
  })
  await stand.call("/background/preference", { value: "never" })
  expect(await stand.call<Closing>("/app/window-all-closed")).toMatchObject({
    keepAlive: false,
    reason: "Background mode is off",
    quitCalls: 1,
  })
})

test("closing the last window during an agent's turn keeps Vector running until the turn ends, then it quits", async ({
  page,
  model,
  desktop,
}) => {
  const project = await newProject("tray-turn")
  const stand = await desktop.start()
  await model.queue({ text: "Finished after the window closed.", hold: 8_000 })
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, "Take your time over this one")
  const session = await openSessionID(page)
  await expect.poll(async () => (await stand.call<Tray>("/tray")).tooltip).toBe("Vector — 1 agent working")

  // Never means Vector does not idle in the background; the turn is not idling, and no scheduled task holds Vector.
  await stand.call("/background/preference", { value: "never" })
  expect(await stand.call<Closing>("/app/window-all-closed")).toMatchObject({
    keepAlive: true,
    reason: "1 agent working",
    quitCalls: 0,
  })
  await waitForReply(page, "Finished after the window closed.")
  expect(JSON.stringify(await sessionMessages(session))).toContain("Finished after the window closed.")
  await expect.poll(async () => (await stand.call<{ quitCalls: number }>("/app")).quitCalls).toBe(1)
})

test("a scheduled task that ends with no window open leaves Vector running for its notification's click", async ({
  model,
  desktop,
}) => {
  const project = await newProject("tray-notice")
  const task = token("tray-notice")
  await model.queue({ match: task, text: "Ran with no window open.", hold: 4_000 })
  shareScriptedProvider()
  const stand = await desktop.start()
  await stand.call("/background/preference", { value: "never" })
  await stand.call("/scheduled/create", {
    args: [
      {
        title: "Morning lint",
        prompt: `Lint the repository ${task}`,
        recurrence: { kind: "daily", time: "09:00" },
        model: MODEL,
        directory: project,
        runAt: nextAt(9).toISOString(),
      },
    ],
  })
  await stand.call("/tray/click", { label: "Run scheduled task now" })
  await expect.poll(async () => (await model.hits()).filter((hit) => lastUserText(hit.body).includes(task)).length).toBe(1)
  expect(await stand.call<Closing>("/app/window-all-closed")).toMatchObject({
    keepAlive: true,
    reason: "1 background run in progress",
    quitCalls: 0,
  })

  await expect
    .poll(() => stand.call("/tray/notifications"), { timeout: 60_000 })
    .toEqual([{ title: "Morning lint finished", body: "Open Vector to read the transcript." }])
  // Without the notification to answer, "Never" would quit now.
  await expect
    .poll(async () => (await stand.call<Tray>("/tray")).tooltip)
    .toBe("Vector — A scheduled task just finished")
  await stand.call("/tray/notifications/click")
  expect(await stand.call("/app")).toEqual({ quitCalls: 0, opened: 1 })
  // The person has seen it: closing the window now quits.
  expect(await stand.call<Closing>("/app/window-all-closed")).toMatchObject({ keepAlive: false, quitCalls: 1 })
})
