import type { Locator, Page } from "@playwright/test"
import {
  escapeSettings,
  expect,
  lastUserText,
  messagesOf,
  newProject,
  newSession,
  openProject,
  pickMode,
  openSettings,
  pickOption,
  selectValue,
  sendPrompt,
  setSwitch,
  settingsPanel,
  settingsRow,
  settingsSwitch,
  test,
  textOf,
  waitForReply,
} from "../helpers"
import { settingsAt, signature } from "../../utils/app"
import { engineJSON, engineSend, promptBodies, savedSettings, toast } from "./support"

// Feature 75: Settings > General. "While Vector works" (Follow-up behavior, Stop button), Crash diagnostics, Usage
// counts (desktop only), Local data (Restore default settings), Verified completion (Automatic model routing,
// LLM-as-a-judge and its scope) and Terminal (the shell the terminal and the agent's shell tool use). The app keeps
// its own choices in the browser (settings.v3, and crash diagnostics under its own key); the shell is saved in the
// engine's global config.

async function generalPanel(page: Page) {
  const settings = await openSettings(page, "General")
  return settingsPanel(settings, "General")
}

/** What Settings says it did: a line on the page, or a notice in the new design. */
const said = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text }).or(toast(page, text)).first()

/** Restore default settings, which the new design asks about first. */
async function restoreDefaults(panel: Locator) {
  await panel.getByRole("button", { name: "Restore default settings" }).click()
  if (!(await signature(panel.page()))) return
  await panel.getByRole("group", { name: "Confirm restore" }).getByRole("button", { name: "Restore", exact: true }).click()
}

const diagnosticsKey = "vector.privacy.crash-diagnostics"

test("switches on General are kept after a reload, and Restore default settings turns every preference back", async ({
  page,
  model,
}) => {
  await openProject(page)
  const panel = await generalPanel(page)
  await expect(panel.getByRole("heading", { name: "General", exact: true })).toBeVisible()
  // The defaults. Usage counts belong to the desktop app, which keeps the install's counts; the web build has none.
  await expect(settingsSwitch(panel, "Share crash diagnostics")).not.toBeChecked()
  await expect(settingsSwitch(panel, "Automatic model routing")).not.toBeChecked()
  await expect(settingsSwitch(panel, "LLM-as-a-judge")).not.toBeChecked()
  await expect(panel.getByText("Tasks the judge checks", { exact: true })).toHaveCount(0)
  await expect(panel.getByRole("heading", { name: "Usage counts" })).toHaveCount(0)
  await expect(selectValue(panel, "Follow-up behavior")).toHaveText("Steer")
  await expect(selectValue(panel, "Stop button")).toHaveText("Stop the main turn")
  await expect(selectValue(panel, "Terminal Shell")).toHaveText("Auto (Default)")

  // Crash diagnostics: the page says so and the browser keeps the choice under its own key.
  await setSwitch(panel, "Share crash diagnostics", true)
  await expect(said(page, "Crash diagnostics enabled.")).toBeVisible()
  expect(await page.evaluate((key) => localStorage.getItem(key), diagnosticsKey)).toBe("enabled")

  // Routing and the judge; the judge's scope row appears with it, on Large tasks.
  await setSwitch(panel, "Automatic model routing", true)
  await setSwitch(panel, "LLM-as-a-judge", true)
  await expect(selectValue(panel, "Tasks the judge checks")).toHaveText("Large tasks")
  expect((await savedSettings(page))?.general).toMatchObject({ autoModelRouting: true, llmJudge: true })

  // A preference of another page, to see that Restore covers every page.
  const accessibility = settingsPanel(await settingsAt(page, "Accessibility"), "Accessibility")
  await setSwitch(accessibility, "High contrast mode", true)
  await expect(page.locator("html")).toHaveAttribute("data-vector-high-contrast", "true")
  await escapeSettings(page)

  // The judge choice goes with the next prompt.
  const prompts = promptBodies(page)
  await model.text("Answered with the judge on.")
  await newSession(page)
  await sendPrompt(page, "Say something with the judge on")
  await waitForReply(page, "Answered with the judge on.")
  expect(prompts.map((body) => body.judge)).toEqual(["thorough"])

  // After a reload every switch is as it was left.
  await page.reload()
  const reloaded = await generalPanel(page)
  await expect(settingsSwitch(reloaded, "Share crash diagnostics")).toBeChecked()
  await expect(settingsSwitch(reloaded, "Automatic model routing")).toBeChecked()
  await expect(settingsSwitch(reloaded, "LLM-as-a-judge")).toBeChecked()

  // Restore default settings.
  await restoreDefaults(reloaded)
  await expect(said(page, "Vector preferences restored.")).toBeVisible()
  await expect(settingsSwitch(reloaded, "Automatic model routing")).not.toBeChecked()
  await expect(settingsSwitch(reloaded, "LLM-as-a-judge")).not.toBeChecked()
  await expect(reloaded.getByText("Tasks the judge checks", { exact: true })).toHaveCount(0)
  await expect(page.locator("html")).toHaveAttribute("data-vector-high-contrast", "false")
  expect((await savedSettings(page))?.general).toMatchObject({ autoModelRouting: false, llmJudge: false })
  expect((await savedSettings(page))?.accessibility).toMatchObject({ highContrast: false })

  // And they stay restored after a reload.
  await escapeSettings(page)
  await page.reload()
  const restored = await generalPanel(page)
  await expect(settingsSwitch(restored, "Automatic model routing")).not.toBeChecked()
  await expect(settingsSwitch(restored, "LLM-as-a-judge")).not.toBeChecked()
  await expect(page.locator("html")).toHaveAttribute("data-vector-high-contrast", "false")
})

test("Restore default settings turns crash diagnostics back off", async ({ page }) => {
  await openProject(page)
  const panel = await generalPanel(page)
  await setSwitch(panel, "Share crash diagnostics", true)
  await restoreDefaults(panel)
  await expect(said(page, "Vector preferences restored.")).toBeVisible()
  // Off is the default ("Disabled until you explicitly enable them"), so restoring the defaults turns it off.
  await expect(settingsSwitch(panel, "Share crash diagnostics")).not.toBeChecked()
  expect(await page.evaluate((key) => localStorage.getItem(key), diagnosticsKey)).not.toBe("enabled")
})

test("Follow-up behavior set to Queue is kept and shown after a reload", async ({ page }) => {
  await openProject(page)
  const panel = await generalPanel(page)
  await pickOption(panel, "Follow-up behavior", "Queue")
  expect((await savedSettings(page))?.general?.followup).toBe("queue")
  await page.reload()
  await expect(selectValue(await generalPanel(page), "Follow-up behavior")).toHaveText("Queue")
})

test("Stop button set to stop helpers too is kept and shown after a reload", async ({ page }) => {
  await openProject(page)
  const panel = await generalPanel(page)
  await pickOption(panel, "Stop button", "Stop the main turn and its helpers")
  expect((await savedSettings(page))?.general?.stopScope).toBe("all")
  await page.reload()
  await expect(selectValue(await generalPanel(page), "Stop button")).toHaveText("Stop the main turn and its helpers")
})

test("a list stays open, with the focus on its option, when its options come while it is open", async ({ page }) => {
  // The engine's shells come only once the list is open.
  const gate = Promise.withResolvers<void>()
  await page.route("**/pty/shells*", async (route) => {
    await gate.promise
    await route.continue()
  })
  await openProject(page)
  const panel = await generalPanel(page)
  const trigger = settingsRow(panel, "Terminal Shell").getByRole("button")
  await trigger.click()
  const options = page.getByRole("option").or(page.getByRole("menuitemradio"))
  await expect(options).toHaveText(["Auto (Default)"])
  gate.resolve()
  // In the new design the shell's name is followed by where it is.
  await expect(options.filter({ hasText: /^dash(\/\S*\/dash)?$/ })).toBeVisible()
  // Longer than a list takes to close.
  await page.waitForTimeout(500)
  await expect(options.first()).toBeFocused()
  // The keyboard still works the list, and choosing gives its button the focus back.
  await page.keyboard.press("ArrowDown")
  await expect(options.nth(1)).toBeFocused()
  await page.keyboard.press("ArrowUp")
  await expect(options.first()).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(options).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test.describe("Terminal Shell", () => {
  // The shell is saved in the engine's global config, which the rest of the run shares: put Auto back.
  test.afterEach(async () => {
    const config = await engineJSON<{ shell?: string }>("/global/config")
    if (config.shell) await engineSend("PATCH", "/global/config", { shell: "" })
  })

  test("Terminal Shell lists the engine's shells, saves the choice in its config, and the agent's shell uses it", async ({
    page,
    model,
  }) => {
    const project = await newProject("terminal-shell")
    // dash: a shell the engine lists once by name (sh and bash are each listed under two paths here), and not the shell the
    // agent runs without a choice (bash), so the tool's output tells them apart.
    const shells = await engineJSON<{ path: string; name: string; acceptable: boolean }[]>("/pty/shells", project)
    expect(
      shells.filter((shell) => shell.name === "dash"),
      JSON.stringify(shells),
    ).toEqual([expect.objectContaining({ acceptable: true })])
    await openProject(page, project)
    const panel = await generalPanel(page)
    await pickOption(panel, "Terminal Shell", "dash")
    await expect.poll(async () => (await engineJSON<{ shell?: string }>("/global/config")).shell).toBe("dash")
    await escapeSettings(page)

    await model.tool("bash", { command: 'echo "shell=$0"', description: "Name the shell" }, "Named the shell.")
    await newSession(page)
    await pickMode(page, "Full access")
    await sendPrompt(page, "Which shell runs your commands?")
    await waitForReply(page, "Named the shell.")
    const chats = await model.chats()
    expect(lastUserText(chats[0].body)).toContain("Which shell runs your commands?")
    expect(textOf(messagesOf(chats[1].body).at(-1))).toMatch(/shell=\S*dash/)

    await page.reload()
    const reloaded = await generalPanel(page)
    await expect(selectValue(reloaded, "Terminal Shell")).toHaveText("dash")

    // Auto (Default) clears the choice again.
    await pickOption(reloaded, "Terminal Shell", "Auto (Default)")
    await expect.poll(async () => (await engineJSON<{ shell?: string }>("/global/config")).shell ?? "").toBe("")
  })
})
