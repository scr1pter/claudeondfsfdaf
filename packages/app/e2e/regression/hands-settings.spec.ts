import { expect, test, type Locator, type Page } from "../utils/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import type { Computer } from "@vectordevai/schema/computer"
import { Hands } from "@vectordevai/schema/hands"
import type { FakeComputerScript } from "../../src/features/computer/fake-platform"
import { handsSection, handsStatus, openSettings, settingsAt, settingsRows, signature } from "../utils/app"
import { calls, installFakeComputer, type ComputerTestWindow } from "../utils/fake-computer"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/Vector/ComputerSettings"
const sessionID = "ses_computer_settings"
const title = "Computer settings fixture"
const granted: Computer.PermissionsView = {
  rows: [
    {
      id: "screen",
      status: "granted",
      pane: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
    },
    {
      id: "accessibility",
      status: "granted",
      pane: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
    },
  ],
  canReset: false,
  adhoc: false,
  helperStart: "ok",
  vectorHoldsGrant: { screen: false, accessibility: false },
}
const windows: Computer.PermissionsView = {
  rows: [],
  canReset: false,
  adhoc: false,
  helperStart: "ok",
  vectorHoldsGrant: { screen: false, accessibility: false },
  windows: { captureBlocked: false, elevated: false },
}
const enabled: FakeComputerScript = { prefs: { enabled: true, consentedAt: 1 }, permissions: granted }

test("Settings search finds the Hands page by its words and leaves keyboard and terminal where they were", async ({
  page,
}) => {
  const opened = await openFixture(page, enabled, false)
  const search = opened.getByRole("searchbox", { name: "Search settings" })
  const visibleTabs = settingsRows(opened)
  await search.fill("hands")
  // The new design's Permissions page names Hands among what Vector always asks about.
  await expect(visibleTabs).toHaveText((await signature(page)) ? [Hands.NAME, "Permissions"] : [Hands.NAME])
  for (const query of ["always allowed apps", "screenshots", "mouse"]) {
    await search.fill(query)
    await expect(visibleTabs).toHaveText([Hands.NAME])
  }
  await search.fill("keyboard")
  await expect(visibleTabs).toHaveText(
    (await signature(page)) ? ["Keyboard shortcuts", "Accessibility"] : ["Keyboard shortcuts"],
  )
  await search.fill("terminal")
  // The new design's Agents page names the terminal too.
  await expect(visibleTabs).toHaveText((await signature(page)) ? ["General", "Agents"] : ["General"])
  await search.fill("hands")
  const settings = await settingsAt(page, Hands.NAME)
  await expect(settings.getByRole("heading", { name: Hands.NAME, exact: true })).toBeVisible()
  await expect(handsStatus(settings)).toHaveText("Ready")
  expect(await calls(page)).toEqual([])
})

test("Remove and Remove all take apps off the always-allowed list", async ({ page }) => {
  const settings = await openFixture(page, {
    ...enabled,
    always: [
      { key: "app:macos:com.apple.notes", name: "Notes", publisher: "Apple Inc.", addedAt: Date.UTC(2026, 9, 1) },
      { key: "app:macos:com.acme.ledger", name: "Ledger", teamId: "ABCDE12345", addedAt: Date.UTC(2026, 9, 2) },
      { key: "app:macos:com.apple.mail", name: "Mail", addedAt: Date.UTC(2026, 9, 3) },
    ],
  })
  const always = handsSection(settings, "always")
  const notes = app(always, "app:macos:com.apple.notes", "Notes")
  await expect(notes).toContainText("From Apple Inc.")
  await expect(app(always, "app:macos:com.acme.ledger", "Ledger")).toContainText("Developer team ABCDE12345")
  await notes.getByRole("button", { name: /^Remove( Notes)?$/ }).click()
  await expect(notes).toHaveCount(0)
  expect(await calls(page)).toEqual([{ method: "removeAlways", key: "app:macos:com.apple.notes" }])
  await always.getByRole("button", { name: "Remove all", exact: true }).click()
  await expect(always).toContainText("When you choose Always allow, the app appears here.")
  expect(await calls(page)).toEqual([
    { method: "removeAlways", key: "app:macos:com.apple.notes" },
    { method: "removeAllAlways" },
  ])
})

test("company-locked controls are disabled with the label, company rules are read-only and retention is capped", async ({
  page,
}) => {
  const settings = await openFixture(page, {
    prefs: { enabled: true, consentedAt: 1, mode: "background", keepAwake: true, retention: "30d" },
    permissions: granted,
    policy: {
      managed: true,
      background: false,
      keepAwake: false,
      maxRetentionDays: 7,
      apps: [
        ["app:macos:com.apple.calculator", "allow"],
        ["app:macos:com.microsoft.excel", "deny"],
      ],
      ignored: ["com.example.tool"],
    },
    locked: ["mode", "keepAwake"],
  })
  const isNew = await signature(page)
  const working = handsSection(settings, "working")
  await expect(choice(working, "Alongside me")).toBeDisabled()
  await expect(choice(working, "Take the screen")).toBeDisabled()
  await expectChosen(choice(working, "Take the screen"))
  const keepAwake = working.getByRole("switch", { name: "Keep the screen awake while it works" })
  await expect(keepAwake).toBeDisabled()
  await expect(keepAwake).not.toBeChecked()
  // Where a company decides about Hands, the screen is kept from models that may train on it.
  const training = working.getByRole("switch", { name: "Keep my screen from models that may train on it" })
  await expect(training).toBeDisabled()
  await expect(training).toBeChecked()
  await expect(working.getByText("Set by your company", { exact: true })).toHaveCount(3)
  await expect(working.getByRole("switch", { name: "Notify me when it starts and finishes" })).toBeEnabled()

  const company = handsSection(settings, "company")
  const rules = (kind: "allowed" | "denied", title: string) =>
    company.locator(`[data-company="${kind}"]`).or(company.getByRole("list", { name: title, exact: true }))
  await expect(rules("allowed", "Allowed apps")).toContainText("com.apple.calculator")
  await expect(rules("denied", "Denied apps")).toContainText("com.microsoft.excel")
  await expect(company).toContainText("Rule for com.example.tool ignored: add its Team ID.")
  await expect(company).toContainText(`${Hands.NAME} still asks before using an app your company allows.`)
  await expect(company.getByRole("button")).toHaveCount(0)

  const retention = settings
    .locator('[data-row="retention"] [data-component="select-v2"]')
    .or(handsSection(settings, "screenshots").locator('[data-vxs-settings="select"]'))
  const option = (name: string) => page.getByRole(isNew ? "menuitemradio" : "option", { name, exact: true })
  await expect(retention).toHaveText("7 days")
  await retention.click()
  for (const name of ["Until the task ends", "1 day", "7 days"]) await expect(option(name)).toBeVisible()
  await expect(option("30 days")).toHaveCount(0)
  await expect(option("Until I delete the conversation")).toHaveCount(0)
  const day = option("1 day")
  // The list must sit above the full-screen Settings dialog, not merely be in the accessibility tree.
  expect(
    await day.evaluate((element) => {
      const bounds = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2))
    }),
  ).toBe(true)
  await day.click()
  await expect.poll(() => calls(page)).toEqual([{ method: "setPrefs", prefs: { retention: "1d" } }])
})

test("a mode or mouse choice main does not keep, or fails to save, leaves the saved choice selected", async ({
  page,
}) => {
  const settings = await openFixture(page, enabled)
  const working = handsSection(settings, "working")
  const alongside = choice(working, "Alongside me")
  const screen = choice(working, "Take the screen")
  const ask = choice(working, "Ask me first")
  const take = choice(working, "Just take it")
  await expectChosen(screen)
  await expectChosen(ask)

  // Main keeps Take the screen where the helper cannot work in the background (D6b.5).
  await page.evaluate(() => {
    const control = (window as ComputerTestWindow).__vectorE2E?.computerControl
    if (!control) throw new Error("The computer fixture was not installed before navigation")
    control.setPrefs = () => control.prefs()
  })
  await alongside.click()
  await expectChosen(screen)
  await expectChosen(alongside, false)

  // A rejected save publishes no settings; the clicked radio must still give way to the saved one.
  await page.evaluate(() => {
    const control = (window as ComputerTestWindow).__vectorE2E?.computerControl
    if (!control) throw new Error("The computer fixture was not installed before navigation")
    control.setPrefs = () => Promise.reject(new Error("The preference store is read-only"))
  })
  await take.click()
  await expect(settings.getByRole("alert")).toHaveText(`Could not save ${Hands.NAME} settings. Try again.`)
  await expectChosen(ask)
  await expectChosen(take, false)
  await alongside.click()
  await expectChosen(screen)
  await expectChosen(alongside, false)
})

test("Delete all screenshots asks first; Cancel deletes nothing and Delete deletes once", async ({ page }) => {
  const settings = await openFixture(page, { ...enabled, removedScreenshots: 4 })
  const screenshots = handsSection(settings, "screenshots")
  const confirm = screenshots.getByRole((await signature(page)) ? "alertdialog" : "group", {
    name: "Delete all screenshots?",
  })
  await screenshots.getByRole("button", { name: "Delete all screenshots", exact: true }).click()
  await expect(confirm).toContainText(/This can['’]t be undone\./)
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(confirm).toHaveCount(0)
  expect(await calls(page)).toEqual([])

  await screenshots.getByRole("button", { name: "Delete all screenshots", exact: true }).click()
  await confirm.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(screenshots.getByText("Deleted 4 screenshots.", { exact: true })).toBeVisible()
  expect(await calls(page)).toEqual([{ method: "deleteScreenshots" }])
})

test("blocked apps: built-in groups are fixed, defaults can be allowed, and your own blocks can be added and removed", async ({
  page,
}) => {
  const settings = await openFixture(page, {
    ...enabled,
    builtins: [
      { key: "builtin:terminal", name: "Terminal", reason: "terminal", removable: false },
      { key: "builtin:tradingview", name: "TradingView", reason: "user", removable: true },
      { key: "builtin:binance", name: "Binance", reason: "user", removable: true },
      { key: "builtin:find-my", name: "Find My", reason: "user", removable: true },
    ],
    prefs: {
      enabled: true,
      consentedAt: 1,
      blocked: [{ key: "app:macos:com.example.textexpander", name: "TextExpander", addedAt: 0 }],
    },
    apps: [
      { key: "app:macos:com.apple.textedit", name: "TextEdit", running: true },
      { key: "app:macos:com.apple.terminal", name: "Terminal", running: true, rule: "never" },
      { key: "app:macos:com.example.textexpander", name: "TextExpander", running: false },
    ],
  })
  const blocked = handsSection(settings, "blocked")
  const builtin = blocked.locator('[data-blocked="builtin"]')
  for (const group of [
    "Terminals and script tools",
    "Vector",
    "System Settings and security prompts",
    "Password managers and Keychain",
    "Remote desktop and virtual machine viewers",
  ])
    await expect(builtin).toContainText(group)
  await expect(builtin.getByRole("button")).toHaveCount(0)

  const defaults = blocked.locator('[data-blocked="default"]')
  const trading = defaults
    .locator('[data-group="finance"]')
    .or(
      defaults.getByRole("listitem").filter({ hasText: "Trading and crypto apps" }).and(page.locator("[data-height]")),
    )
  await expect(trading).toContainText("Trading and crypto apps")
  await trading.getByRole("button", { name: /^Allow( Trading and crypto apps)?$/ }).click()
  await expect(trading.getByRole("button", { name: /^Block( Trading and crypto apps)?$/ })).toBeVisible()
  expect(await calls(page)).toEqual([
    { method: "setPrefs", prefs: { unblocked: ["builtin:tradingview", "builtin:binance"] } },
  ])

  const yours = blocked.locator('[data-blocked="yours"]')
  await yours.getByRole("button", { name: "Block an app…", exact: true }).click()
  await yours.getByRole("searchbox", { name: "Search apps" }).fill("Te")
  const results = yours.getByRole("list", { name: "Search apps" })
  await expect(results.getByText("TextEdit", { exact: true })).toBeVisible()
  await expect(results.getByText("Terminal", { exact: true })).toHaveCount(0)
  await expect(results.getByText("TextExpander", { exact: true })).toHaveCount(0)
  await results.getByRole("button", { name: "Block TextEdit", exact: true }).click()
  await expect(app(yours, "app:macos:com.apple.textedit", "TextEdit")).toContainText("TextEdit")
  expect((await calls(page)).at(-1)).toEqual({
    method: "block",
    app: { key: "app:macos:com.apple.textedit", name: "TextEdit" },
  })

  const textExpander = app(yours, "app:macos:com.example.textexpander", "TextExpander")
  await textExpander.getByRole("button", { name: /^Unblock( TextExpander)?$/ }).click()
  await expect(textExpander).toHaveCount(0)
  expect((await calls(page)).at(-1)).toEqual({ method: "unblock", key: "app:macos:com.example.textexpander" })
})

test("turning Use on opens onboarding in place of Settings without enabling; turning it off writes enabled false", async ({
  page,
}) => {
  const settings = await openFixture(page, { permissions: granted })
  await expect(handsStatus(settings)).toHaveText("Off")
  const use = settings.getByRole("switch", { name: `Use ${Hands.NAME}` })
  await expect(use).toBeEnabled()
  await use.click({ force: true })
  await expect(page.locator('[data-component="computer-onboarding"]')).toBeVisible()
  // Onboarding replaces the Settings dialog (D6b.4); only its Finish turns Hands on. The new design's Settings is a
  // page, not a dialog: it stays under onboarding, and its switch stays off.
  await expect(page.locator(".settings-v2-workspace")).toHaveCount(0)
  const under = settings.getByRole("switch", { name: `Use ${Hands.NAME}`, includeHidden: true })
  if (await signature(page)) await expect(under).not.toBeChecked()
  if (!(await signature(page))) await expect(settings).toHaveCount(0)
  expect((await calls(page)).filter((call) => call.method === "setPrefs")).toEqual([])
})

test("turning Use off records enabled false", async ({ page }) => {
  const settings = await openFixture(page, enabled)
  await expect(handsStatus(settings)).toHaveText("Ready")
  const use = settings.getByRole("switch", { name: `Use ${Hands.NAME}` })
  await expect(use).toBeChecked()
  await use.click({ force: true })
  await expect(use).not.toBeChecked()
  await expect(handsStatus(settings)).toHaveText("Off")
  expect(await calls(page)).toEqual([{ method: "setPrefs", prefs: { enabled: false } }])
})

test("the Reduced motion setting reaches the desktop, and only when it changes", async ({ page }) => {
  await openFixture(page, enabled, false)
  const settings = await settingsAt(page, "Accessibility")
  // The old page's switches have no name of their own, only the row's words beside them.
  const reduced = settings
    .getByRole("switch", { name: "Reduced motion" })
    .or(settings.locator(".settings-v2-row-modern", { hasText: "Reduced motion" }).getByRole("switch"))
  expect(await calls(page)).toEqual([])
  await reduced.click({ force: true })
  await expect.poll(() => calls(page)).toEqual([{ method: "setPrefs", prefs: { reduceMotion: true } }])
  await reduced.click({ force: true })
  await expect
    .poll(() => calls(page))
    .toEqual([
      { method: "setPrefs", prefs: { reduceMotion: true } },
      { method: "setPrefs", prefs: { reduceMotion: false } },
    ])
})

test("Change records a new stop shortcut, Esc cancels, and a bad chord explains itself", async ({ page }) => {
  const settings = await openFixture(page, enabled)
  const stop = stopRow(settings)
  await expect(stop).toContainText("This shortcut stops it any time: ⌘⇧Esc")
  const recorder = stop.getByRole("textbox", { name: "Press the new shortcut, or Esc to cancel." })

  await stop.getByRole("button", { name: "Change", exact: true }).click()
  await expect(recorder).toBeFocused()
  await page.keyboard.press("Control+K")
  await expect(stop.getByRole("alert")).toHaveText(
    "Hold at least two modifier keys and press a letter, number, F1 to F12 or Esc.",
  )
  await page.keyboard.press("Escape")
  await expect(recorder).toHaveCount(0)
  await expect(settings).toBeVisible()
  expect(await calls(page)).toEqual([])

  await stop.getByRole("button", { name: "Change", exact: true }).click()
  await expect(recorder).toBeFocused()
  await page.keyboard.press("Control+Shift+K")
  await expect(stop).toContainText("This shortcut stops it any time: ⌃⇧K")
  expect(await calls(page)).toEqual([{ method: "setPrefs", prefs: { stopChord: "Control+Shift+K" } }])
})

test("an Escape stop shortcut is recorded on Windows without closing Settings", async ({ page }) => {
  const settings = await openFixture(page, {
    prefs: { enabled: true, consentedAt: 1, stopChord: "Control+Alt+Shift+K" },
    state: { backend: "local-windows" },
    permissions: windows,
  })
  const stop = stopRow(settings)
  await expect(stop).toContainText("This shortcut stops it any time: Ctrl+Alt+Shift+K")
  await stop.getByRole("button", { name: "Change", exact: true }).click()
  await expect(stop.getByRole("textbox", { name: "Press the new shortcut, or Esc to cancel." })).toBeFocused()
  await page.keyboard.press("Control+Alt+Shift+Escape")
  await expect(stop).toContainText("This shortcut stops it any time: Ctrl+Alt+Shift+Esc")
  await expect(settings).toBeVisible()
  expect((await calls(page)).filter((call) => call.method !== "inputSetup" || call.action !== "status")).toEqual([
    { method: "setPrefs", prefs: { stopChord: Hands.STOP_CHORD.win32 } },
  ])
  // Windows has no macOS mode or pointer choices.
  await expect(settings.getByRole("radio")).toHaveCount(0)
  await expect(settings.locator('[data-vxs-settings="segmented"]')).toHaveCount(0)
})

/** An app's line in a list: today's page marks it with the app's key, the new design's page names it. */
function app(list: Locator, key: string, name: string) {
  return list
    .locator(`[data-key="${key}"]`)
    .or(list.locator('[data-vxs-settings="card-row"]').filter({ has: list.page().getByText(name, { exact: true }) }))
}

/** One choice of two: a radio on today's page, a pressed button on the new design's. */
function choice(section: Locator, name: string) {
  return section.getByRole("radio", { name }).or(section.getByRole("button", { name, exact: true }))
}

async function expectChosen(option: Locator, chosen = true) {
  if (await signature(option.page())) return expect(option).toHaveAttribute("aria-pressed", String(chosen))
  await expect(option).toBeChecked({ checked: chosen })
}

/** The stop shortcut's line. */
function stopRow(settings: Locator) {
  return settings
    .locator('[data-row="stop"]')
    .or(handsSection(settings, "working").locator('[data-vxs-settings="row"]', { hasText: "This shortcut stops it" }))
}

async function openFixture(page: Page, script: FakeComputerScript, openTab = true) {
  const project = { id: "project-computer-settings", worktree: directory, vcs: "git", name: "Computer settings" }
  await installFakeComputer(page, script, {
    directory,
    project,
    provider: { all: [], connected: [], default: {} },
    sessions: [{ id: sessionID, title, directory, projectID: project.id, time: { created: 1, updated: 1 } }],
    pageMessages: () => ({ items: [] }),
    capabilities: { backgroundSubagents: false, computer: { available: true, protocol: 1 } },
  })
  await page.addInitScript((projectDirectory) => {
    localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
    localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
    localStorage.setItem(
      "vector.global.dat:server",
      JSON.stringify({
        projects: { local: [{ worktree: projectDirectory, expanded: true }] },
        lastProject: { local: projectDirectory },
      }),
    )
  }, directory)
  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, title)
  if (!openTab) return openSettings(page)
  const settings = await openSettings(page, Hands.NAME)
  await expect(settings.getByRole("heading", { name: Hands.NAME, exact: true })).toBeVisible()
  await expect(handsStatus(settings)).toBeVisible()
  return settings
}
