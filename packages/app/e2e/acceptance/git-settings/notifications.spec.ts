import type { Page } from "@playwright/test"
import {
  answerPermission,
  engineRequests,
  expect,
  newProject,
  newSession,
  openProject,
  openSettings,
  restartEngine,
  sendPrompt,
  test,
  waitForIdle,
  waitForReply,
} from "../helpers"
import { savedSettings, setSwitch, settingsSwitch } from "./support"

// Feature 77: Settings > Notifications. "Enable notifications" sends a desktop notification when a turn finishes and
// when the agent asks for something; "Error notifications" one when a turn fails; "Sound effects" is the master switch
// for every sound. The web build notifies through the browser's Notification API (entry.tsx notify), so these specs
// stand in for the operating system's notification centre with a recorder of `new Notification(...)` and of every
// sound the page plays, and for the person looking elsewhere with `document.hasFocus()`. Phone alerts need a Vector
// account whose Codium plan includes them; the web build has no account, so the card stays hidden.

type Note = { title: string; body: string }

/** Records notifications and sounds instead of handing them to the system, and lets a spec look away from the page. */
async function recordAlerts(page: Page) {
  await page.addInitScript(() => {
    const target = window as unknown as { __notes: Note[]; __sounds: string[]; __away: boolean }
    target.__notes = []
    target.__sounds = []
    target.__away = false
    class RecordedNotification {
      static permission = "granted"
      static requestPermission() {
        return Promise.resolve("granted")
      }
      onclick: unknown = null
      constructor(title: string, options?: { body?: string }) {
        target.__notes.push({ title, body: options?.body ?? "" })
      }
      close() {}
    }
    Object.defineProperty(window, "Notification", { value: RecordedNotification, configurable: true, writable: true })
    const hasFocus = Document.prototype.hasFocus
    Document.prototype.hasFocus = function () {
      return target.__away ? false : hasFocus.call(this)
    }
    HTMLMediaElement.prototype.play = function () {
      target.__sounds.push(this.currentSrc || this.src)
      return Promise.resolve()
    }
  })
  const read = () =>
    page.evaluate(() => {
      const target = window as unknown as { __notes: Note[]; __sounds: string[] }
      return { notes: [...target.__notes], sounds: [...target.__sounds] }
    })
  return {
    read,
    notes: async (title: string) => (await read()).notes.filter((note) => note.title === title),
    sounds: async (name: string) => (await read()).sounds.filter((src) => src.includes(name)),
    away: (value: boolean) =>
      page.evaluate((away) => {
        ;(window as unknown as { __away: boolean }).__away = away
      }, value),
  }
}

async function notificationSettings(page: Page) {
  const settings = await openSettings(page, "Notifications")
  return settings.getByRole("tabpanel", { name: "Notifications" })
}

async function closeSettings(page: Page) {
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog").filter({ has: page.getByLabel("Settings categories") })).toBeHidden()
}

test("a finished turn notifies with a sound; Enable notifications off stays quiet; Sound effects off is silent", async ({
  page,
  model,
}) => {
  const alerts = await recordAlerts(page)
  const engine = engineRequests(page)
  await model.queue({ text: "First answer." }, { text: "Second answer." }, { text: "Third answer." })
  await openProject(page)
  // The defaults: notifications and sounds on, error notifications off; no phone alerts card without an account.
  const panel = await notificationSettings(page)
  await expect(panel.getByRole("heading", { name: "Alerts" })).toBeVisible()
  await expect(settingsSwitch(panel, "Enable notifications")).toBeChecked()
  await expect(settingsSwitch(panel, "Error notifications")).not.toBeChecked()
  await expect(settingsSwitch(panel, "Sound effects")).toBeChecked()
  await expect(panel.getByRole("heading", { name: "Phone alerts" })).toHaveCount(0)
  await closeSettings(page)

  await newSession(page)
  await sendPrompt(page, "Answer the first question")
  await waitForReply(page, "First answer.")
  await expect.poll(() => alerts.notes("Response ready")).toHaveLength(1)
  await expect.poll(() => alerts.sounds("staplebops-01")).toHaveLength(1)

  // Enable notifications off: the next finished turn plays its sound but sends no notification.
  await setSwitch(await notificationSettings(page), "Enable notifications", false)
  await closeSettings(page)
  await sendPrompt(page, "Answer the second question")
  await waitForReply(page, "Second answer.")
  await expect.poll(() => alerts.sounds("staplebops-01")).toHaveLength(2)
  await engine.settled()
  expect(await alerts.notes("Response ready")).toHaveLength(1)

  // Sound effects off: silent too.
  await setSwitch(await notificationSettings(page), "Sound effects", false)
  await closeSettings(page)
  await sendPrompt(page, "Answer the third question")
  await waitForReply(page, "Third answer.")
  await engine.settled()
  await page.waitForTimeout(1_000)
  expect(await alerts.sounds("staplebops-01")).toHaveLength(2)
  expect(await alerts.notes("Response ready")).toHaveLength(1)

  // The browser keeps the choices, and Settings shows them after a reload.
  expect((await savedSettings(page))?.notifications).toMatchObject({ agent: false, soundEffects: false, errors: false })
  await page.reload()
  const reopened = await notificationSettings(page)
  await expect(settingsSwitch(reopened, "Enable notifications")).not.toBeChecked()
  await expect(settingsSwitch(reopened, "Sound effects")).not.toBeChecked()
  await expect(settingsSwitch(reopened, "Error notifications")).not.toBeChecked()
})

test("a failed turn notifies only with Error notifications on, while the person is away from the page", async ({
  page,
  model,
}) => {
  const alerts = await recordAlerts(page)
  await model.error(400, { error: { message: "Scripted refusal number one" } })
  await openProject(page)
  await newSession(page)
  await alerts.away(true)
  await sendPrompt(page, "Fail the first time")
  await expect(page.getByText("Scripted refusal number one").first()).toBeVisible()
  await waitForIdle(page)
  // Off by default: the error's sound plays, and no notification names it.
  await expect.poll(() => alerts.sounds("nope-03")).toHaveLength(1)
  await page.waitForTimeout(1_000)
  expect(await alerts.notes("Session error")).toEqual([])

  await alerts.away(false)
  await setSwitch(await notificationSettings(page), "Error notifications", true)
  await closeSettings(page)
  await model.error(400, { error: { message: "Scripted refusal number two" } })
  await alerts.away(true)
  await sendPrompt(page, "Fail the second time")
  await expect(page.getByText("Scripted refusal number two").first()).toBeVisible()
  await waitForIdle(page)
  await expect.poll(() => alerts.notes("Session error")).toEqual([
    expect.objectContaining({ body: expect.stringContaining("Scripted refusal number two") }),
  ])
  expect((await savedSettings(page))?.notifications?.errors).toBe(true)
})

test.describe("a permission ask", () => {
  test.beforeAll(() => restartEngine({ config: { permission: { bash: "ask" } } }))
  test.afterAll(() => restartEngine())

  test("notifies with its sound while the person is away; with notifications off only the sound plays", async ({
    page,
    model,
  }) => {
    const alerts = await recordAlerts(page)
    const project = await newProject("notify-permission")
    await model.tool("bash", { command: "echo one > one.txt", description: "Write one.txt" }, "Wrote one.")
    await openProject(page, project)
    await newSession(page)
    await alerts.away(true)
    await sendPrompt(page, "Write one.txt")
    await expect(page.locator('[data-component="dock-prompt"][data-kind="permission"]')).toBeVisible()
    await expect.poll(() => alerts.notes("Permission required")).toEqual([
      expect.objectContaining({ body: expect.stringContaining("needs permission") }),
    ])
    await expect.poll(() => alerts.sounds("staplebops-02")).toHaveLength(1)
    await alerts.away(false)
    await answerPermission(page, "once")
    await waitForReply(page, "Wrote one.")

    // Enable notifications covers every ask: off, a second ask in a new session only plays its sound.
    await setSwitch(await notificationSettings(page), "Enable notifications", false)
    await closeSettings(page)
    await model.tool("bash", { command: "echo two > two.txt", description: "Write two.txt" }, "Wrote two.")
    await openProject(page, project)
    await newSession(page)
    await alerts.away(true)
    await sendPrompt(page, "Write two.txt")
    await expect(page.locator('[data-component="dock-prompt"][data-kind="permission"]')).toBeVisible()
    // Opening the project loaded the page again, so the recorder starts from nothing here.
    await expect.poll(() => alerts.sounds("staplebops-02")).toHaveLength(1)
    await page.waitForTimeout(1_000)
    expect(await alerts.notes("Permission required")).toEqual([])
    await alerts.away(false)
    await answerPermission(page, "once")
    await waitForReply(page, "Wrote two.")
  })
})
