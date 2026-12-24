// Settings, Remote and Production (U40A): which bridge call, request, merge or link each control makes, and with which
// arguments. The desktop bridges and the plan are fakes (signature-scenarios/settings-remote.ts): nothing here pairs a
// phone, merges a pull request or reaches a host. F9 opens Settings.
// Needs a development server. Run: bunx playwright test e2e/signature/settings-remote.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { opsMerge, opsRoute } from "../../src/features/cloud/ops/ops-requests"
import { installScenario, NOW } from "../tools/signature-scenarios/base"
import scenario, {
  CARD,
  HEAD,
  INCIDENT,
  MONITOR,
  type RemoteOptions,
  type SettingsFake,
} from "../tools/signature-scenarios/settings-remote"
import { seedSignature } from "./flag"

async function open(
  page: Page,
  settings: "remote" | "production",
  options: RemoteOptions = {},
  size: { width?: number; sidebar?: number; page?: string } = {},
) {
  const setup = scenario({ settings, ...options })
  await page.setViewportSize({ width: size.width ?? 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: true,
    storage: {
      ...setup.storage,
      "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "expanded", width: size.sidebar ?? 383 }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  // On a busy machine the first press can come before the shortcut is there.
  await expect(async () => {
    if (!(await root(page).isVisible())) await page.keyboard.press("F9")
    await expect(root(page)).toBeVisible({ timeout: 3_000 })
  }).toPass()
  await expect(
    // A dialog already open hides the page from assistive technology.
    root(page).getByRole("heading", {
      level: 1,
      name: size.page ?? (settings === "remote" ? "Remote" : "Production"),
      includeHidden: true,
    }),
  ).toBeVisible()
}

const root = (page: Page) => page.locator('[data-vxs-settings="root"]')
const button = (page: Page, name: string | RegExp) =>
  root(page).getByRole("button", { name, exact: typeof name === "string" })
const dialog = (page: Page) => page.getByRole("dialog", { name: "Pair a phone" })
const tab = (page: Page, name: string) => root(page).getByRole("tab", { name, exact: true })
const card = (page: Page, text: string) => root(page).getByRole("article").filter({ hasText: text })
/** A row of a list, by the address or name in it. */
const row = (page: Page, text: string) =>
  root(page)
    .getByRole("listitem")
    .filter({ has: page.getByText(text, { exact: true }) })

const fake = async <T>(page: Page, use: (fake: SettingsFake) => T) => {
  const handle = await page.evaluateHandle(() => (window as unknown as { settingsFake: SettingsFake }).settingsFake)
  return handle.evaluate(use)
}
/** The arguments of every call of one Remote method or link. */
const calls = (page: Page, name: string) =>
  fake(page, (fake) => fake.calls).then((list) => list.filter((call) => call[0] === name).map((call) => call.slice(1)))
/** What was asked that is not a plain read. Every request must be one the desktop sends on. */
const changes = async (page: Page) => {
  const list = await fake(page, (fake) => fake.requests)
  expect(list.filter((request) => !opsRoute(request))).toEqual([])
  return list.filter((request) => opsRoute(request)?.method !== "GET")
}
const merges = async (page: Page) => {
  const list = await fake(page, (fake) => fake.merges)
  expect(list.map((target) => opsMerge(target))).toEqual(list)
  return list
}
const links = (page: Page) => calls(page, "openLink").then((list) => list.flat())
/** The keyboard still has a place on the page (or in the dialog) after what it was on went away. */
const keepsFocus = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => !!document.activeElement && document.activeElement !== document.body))
    .toBe(true)

/** Two clicks on one spot, close enough to be one double click, as a hand makes them: the page may move in between. */
const doubleClick = async (page: Page, target: Locator, apart: number) => {
  await target.scrollIntoViewIfNeeded()
  const box = (await target.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down({ clickCount: 1 })
  await page.mouse.up({ clickCount: 1 })
  await page.waitForTimeout(apart)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
}

/** The app reads the account's plan again, as it does after a billing window; it answers `plan` from now on. */
async function readPlanAgain(page: Page, plan: object | undefined) {
  const reads = (await calls(page, "codium")).length
  await page.evaluate(async (plan) => {
    ;(window as unknown as { settingsFake: SettingsFake }).settingsFake.setPlan(plan)
    // The module the app itself loaded, under the address the development server gave it.
    const loaded = performance
      .getEntriesByType("resource")
      .find((entry) => entry.name.includes("/src/vector-account.ts"))
    const account: { codiumChanged: () => void } = await import(loaded!.name)
    account.codiumChanged()
  }, plan)
  await expect.poll(async () => (await calls(page, "codium")).length).toBeGreaterThan(reads)
}

/** A link inside the app, which changes the address without loading the page again. */
const follow = (page: Page, href: string) =>
  page.evaluate((href) => {
    const link = document.createElement("a")
    link.href = href
    document.body.append(link)
    link.click()
    link.remove()
  }, href)

test.describe("Remote", () => {
  test("the board's page, and the switch turns Remote off and on", async ({ page }) => {
    await open(page, "remote")
    await expect(root(page).getByText("Vector Codium", { exact: true })).toBeVisible()
    await expect(root(page).getByText("Your plan pairs up to 3 computers.")).toBeVisible()
    await expect(root(page).getByText("Connected. Your paired phones can reach this computer.")).toBeVisible()
    await expect(root(page).getByText("Connected · paired Nov 12, 2026")).toBeVisible()
    const remote = root(page).getByRole("switch", { name: "Vector Remote" })
    await expect(remote).toBeChecked()
    await remote.press("Space")
    await expect(remote).not.toBeChecked()
    await expect(root(page).getByText("Remote is off on this computer.")).toBeVisible()
    await expect(button(page, "Pair a phone")).toBeDisabled()
    await remote.press("Space")
    await expect(remote).toBeChecked()
    await expect(button(page, "Pair a phone")).toBeEnabled()
    expect(await calls(page, "setEnabled")).toEqual([[false], [true]])
  })

  for (const [remote, words] of [
    ["ready", /Remote is on\. Pair a phone to use it\./],
    ["connecting", /Connecting…/],
    ["viewing", /Connected\. 1 phone is open now\./],
    ["jobs", /Connected for jobs\. No phone is paired, and none is needed for jobs\./],
    ["signed-out", /Sign in to Vector to use Remote\./],
    ["paused", /Your Vector Codium plan is paused/],
    ["not-in-plan", /Your Vector Codium plan does not include Remote right now\./],
    ["unavailable", /Vector Remote is not available right now\./],
    ["device-limit", /already has as many computers as its plan pairs/],
    ["fair-use", /fair-use limit/],
    ["revoked", /This computer was disconnected from Remote\./],
    ["replaced", /Remote opened on this computer in another Vector window\./],
    ["local-off", /Vector Local blocks Remote’s connection\. Allow Vector Remote in Settings › Vector Local\./],
  ] as const)
    test(`the connection's state in words: ${remote}`, async ({ page }) => {
      await open(page, "remote", { remote })
      await expect(root(page).getByRole("status").filter({ hasText: words })).toBeVisible()
    })

  test("the desktop's own sentence about a problem wins", async ({ page }) => {
    await open(page, "remote", { remote: "unavailable", message: "Vector could not reach vectordev.ai." })
    await expect(root(page).getByText("Vector could not reach vectordev.ai.")).toBeVisible()
  })

  test("a phone pairs only after They match, with the digits shown", async ({ page }) => {
    await open(page, "remote")
    await button(page, "Pair a phone").press("Enter")
    await expect(dialog(page).getByRole("img", { name: "Pairing code for Vector Remote" })).toBeVisible()
    await expect(dialog(page).getByText(/On your phone, open remote\.vectordev\.ai\./)).toBeVisible()
    await expect(dialog(page).getByText(/^This code works for 4:[45]\d\.$/)).toBeVisible()
    await expect(dialog(page).getByRole("button", { name: "They match" })).toHaveCount(0)
    await fake(page, (fake) => fake.scan())
    await expect(
      dialog(page).getByText("Work phone wants to pair. Check that it shows the same six digits:"),
    ).toBeVisible()
    await expect(dialog(page).getByText("482 913")).toBeVisible()
    // The code stays in view, as on the board, and the answer never has the focus by itself.
    await expect(dialog(page).getByRole("img", { name: "Pairing code for Vector Remote" })).toBeVisible()
    await expect(dialog(page).getByRole("button", { name: "They match" })).not.toBeFocused()
    await dialog(page).getByRole("button", { name: "They match" }).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.getByText("Paired with Work phone.")).toBeVisible()
    await expect(root(page).getByText("Work phone", { exact: true })).toBeVisible()
    await expect(button(page, "Pair a phone")).toBeFocused()
    expect(await calls(page, "startPairing")).toEqual([[]])
    expect(await calls(page, "confirmPairing")).toEqual([["482913"]])
    expect(await calls(page, "cancelPairing")).toEqual([])
  })

  test("a stray Enter never confirms a phone", async ({ page }) => {
    await open(page, "remote")
    await button(page, "Pair a phone").press("Enter")
    await expect(dialog(page)).toBeVisible()
    await fake(page, (fake) => fake.scan())
    await expect(dialog(page).getByText("482 913")).toBeVisible()
    await page.keyboard.press("Enter")
    await page.keyboard.press("Enter")
    expect(await calls(page, "confirmPairing")).toEqual([])
  })

  for (const phone of [false, true])
    for (const [way, close] of [
      ["Escape", (page: Page) => page.keyboard.press("Escape")],
      ["a press outside", (page: Page) => page.mouse.click(1500, 880)],
      ["Cancel", (page: Page) => dialog(page).getByRole("button", { name: "Cancel" }).click()],
      ["the cross", (page: Page) => dialog(page).getByRole("button", { name: "Close Pair a phone" }).click()],
    ] as const)
      test(`${way} cancels the pairing ${phone ? "while a phone waits for the answer" : "before a phone scans"}`, async ({
        page,
      }) => {
        await open(page, "remote")
        await button(page, "Pair a phone").click()
        await expect(dialog(page).getByRole("img")).toBeVisible()
        if (phone) {
          await fake(page, (fake) => fake.scan())
          await expect(dialog(page).getByText("482 913")).toBeVisible()
        }
        await close(page)
        await expect(dialog(page)).toHaveCount(0)
        expect(await calls(page, "cancelPairing")).toEqual([[]])
        expect(await calls(page, "confirmPairing")).toEqual([])
        // Settings itself stays open, and the keyboard goes on from the button that opened the dialog.
        await expect(button(page, "Pair a phone")).toBeFocused()
      })

  test("They don’t match cancels and says so", async ({ page }) => {
    await open(page, "remote")
    await button(page, "Pair a phone").click()
    await expect(dialog(page).getByRole("img")).toBeVisible()
    await fake(page, (fake) => fake.scan())
    await dialog(page).getByRole("button", { name: "They don’t match" }).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.getByText("Pairing stopped. Start again if you still want to pair that phone.")).toBeVisible()
    expect(await calls(page, "cancelPairing")).toEqual([[]])
    expect(await calls(page, "confirmPairing")).toEqual([])
  })

  test("a pairing given up before the desktop answered does not stay open behind the page", async ({ page }) => {
    await open(page, "remote", { holds: ["startPairing"] })
    await button(page, "Pair a phone").click()
    await expect.poll(() => calls(page, "startPairing")).toHaveLength(1)
    await expect(dialog(page)).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(dialog(page)).toHaveCount(0)
    await fake(page, (fake) => fake.release("startPairing"))
    await expect.poll(async () => (await calls(page, "cancelPairing")).length).toBeGreaterThan(0)
    await expect(dialog(page)).toHaveCount(0)
    expect(await calls(page, "confirmPairing")).toEqual([])
  })

  test("a code that runs out says so and cannot be confirmed; a new one starts from there", async ({ page }) => {
    await page.clock.install({ time: NOW })
    await open(page, "remote")
    await button(page, "Pair a phone").click()
    await expect(dialog(page).getByRole("img")).toBeVisible()
    await fake(page, (fake) => fake.scan())
    await expect(dialog(page).getByText("482 913")).toBeVisible()
    await page.clock.fastForward("04:53")
    await expect(page.getByText("The pairing code expired. Start again.")).toBeVisible()
    await expect(page.getByRole("button", { name: "They match" })).toHaveCount(0)
    expect(await calls(page, "confirmPairing")).toEqual([])
  })

  test("a refused confirmation is read out and pairs nothing", async ({ page }) => {
    await open(page, "remote", { fails: { confirmPairing: { message: "Those digits do not match." } } })
    await button(page, "Pair a phone").click()
    await expect(dialog(page).getByRole("img")).toBeVisible()
    await fake(page, (fake) => fake.scan())
    await dialog(page).getByRole("button", { name: "They match" }).click()
    await expect(page.getByRole("alert").filter({ hasText: "Those digits do not match." })).toBeVisible()
    await expect(root(page).getByText("Work phone", { exact: true })).toHaveCount(0)
  })

  test("a failed cancel is not passed off as done", async ({ page }) => {
    await open(page, "remote", { fails: { cancelPairing: { message: "Vector could not stop the pairing." } } })
    await button(page, "Pair a phone").click()
    await expect(dialog(page).getByRole("img")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("alert").filter({ hasText: "Vector could not stop the pairing." })).toBeVisible()
    await fake(page, (fake) => fake.release("cancelPairing"))
    await page.keyboard.press("Escape")
    await expect(dialog(page)).toHaveCount(0)
  })

  test("a pairing already under way shows when the page opens", async ({ page }) => {
    await open(page, "remote", { pairing: "confirm" })
    await expect(dialog(page).getByText("482 913")).toBeVisible()
    await expect(dialog(page).getByRole("button", { name: "They match" })).not.toBeFocused()
    await page.keyboard.press("Escape")
    await expect(dialog(page)).toHaveCount(0)
    expect(await calls(page, "cancelPairing")).toEqual([[]])
  })

  test("Remove takes that phone off this computer", async ({ page }) => {
    await open(page, "remote", { phones: 2 })
    await button(page, "Remove Work phone").press("Enter")
    await expect(page.getByText("Work phone was removed.")).toBeVisible()
    await keepsFocus(page)
    await button(page, "Remove iPhone").click()
    await expect(root(page).getByText("No phone is paired with this computer.")).toBeVisible()
    await keepsFocus(page)
    expect(await calls(page, "unpair")).toEqual([["phone-2"], ["phone-1"]])
  })

  test("Disconnect all phones asks first; Escape and Cancel leave everything as it is", async ({ page }) => {
    await open(page, "remote", { phones: 2 })
    const question = root(page).getByText("Disconnect every phone now?")
    await button(page, "Disconnect all phones").press("Enter")
    await expect(question).toBeVisible()
    await page.keyboard.press("Enter")
    expect(await calls(page, "disconnectAll")).toEqual([])
    if (!(await question.isVisible())) await button(page, "Disconnect all phones").click()
    await page.keyboard.press("Escape")
    await expect(question).toHaveCount(0)
    await expect(button(page, "Disconnect all phones")).toBeFocused()
    await button(page, "Disconnect all phones").click()
    await button(page, "Cancel").click()
    await expect(question).toHaveCount(0)
    expect(await calls(page, "disconnectAll")).toEqual([])
    await button(page, "Disconnect all phones").click()
    await button(page, "Disconnect all phones").click()
    await expect(page.getByText("Every phone was disconnected. Pair a phone again to use Remote.")).toBeVisible()
    await expect(root(page).getByText("No phone is paired with this computer.")).toBeVisible()
    await keepsFocus(page)
    expect(await calls(page, "disconnectAll")).toEqual([[]])
  })

  test("phones removed without closing the account's other connections says so", async ({ page }) => {
    await open(page, "remote", { killed: false })
    await button(page, "Disconnect all phones").click()
    await button(page, "Disconnect all phones").click()
    await expect(page.getByText(/could not reach vectordev\.ai to close the other connections/)).toBeVisible()
  })

  test("a disconnected computer starts over", async ({ page }) => {
    await open(page, "remote", { remote: "revoked", phones: 0 })
    await button(page, "Start over").click()
    await expect(page.getByText("Remote started over on this computer.")).toBeVisible()
    expect(await calls(page, "disconnectAll")).toEqual([[]])
  })

  test("five phones is the most a computer keeps", async ({ page }) => {
    await open(page, "remote", { phones: 5 })
    await expect(button(page, "Pair a phone")).toBeDisabled()
    await expect(root(page).getByText(/5 phones paired, the most it keeps\. Remove one first\./)).toBeVisible()
  })

  test("without the desktop app there is no such page, and its address leads to General", async ({ page }) => {
    await open(page, "remote", { desktop: false }, { page: "General" })
    await expect(root(page).getByRole("button", { name: "Memory", exact: true })).toBeVisible()
    await expect(root(page).getByRole("button", { name: "Remote", exact: true })).toHaveCount(0)
  })

  for (const apart of [0, 180])
    test(`a double click on Remove removes one phone (${apart} ms apart)`, async ({ page }) => {
      await open(page, "remote", { phones: 3 })
      await doubleClick(page, button(page, "Remove iPhone"), apart)
      await expect(button(page, "Remove iPhone")).toHaveCount(0)
      await page.waitForTimeout(500)
      expect(await calls(page, "unpair")).toEqual([["phone-1"]])
      await button(page, "Remove Work phone").press("Enter")
      await expect(button(page, "Remove Work phone")).toHaveCount(0)
      expect(await calls(page, "unpair")).toEqual([["phone-1"], ["phone-2"]])
    })

  test("news from the desktop leaves the keyboard where it is", async ({ page }) => {
    await open(page, "remote", { phones: 2 })
    await button(page, "Remove Work phone").focus()
    await fake(page, (fake) => fake.change({ state: "connecting" }))
    await expect(root(page).getByText("Connecting…")).toBeVisible()
    await expect(button(page, "Remove Work phone")).toBeFocused()
  })

  test("Pair a phone says why it is off", async ({ page }) => {
    await open(page, "remote", { remote: "off" })
    await expect(root(page).getByText("Turn on Vector Remote first.")).toBeVisible()
    await expect(button(page, "Pair a phone")).toBeDisabled()
    await expect(button(page, "Pair a phone")).toHaveAccessibleDescription("Turn on Vector Remote first.")
    await root(page).getByRole("switch", { name: "Vector Remote" }).press("Space")
    await expect(button(page, "Pair a phone")).toBeEnabled()
    await expect(root(page).getByText("Turn on Vector Remote first.")).toHaveCount(0)
  })

  test("Cancel looks off while They match is on its way, and nothing is cancelled", async ({ page }) => {
    await open(page, "remote", { pairing: "confirm", holds: ["confirmPairing"] })
    const cancel = dialog(page).getByRole("button", { name: "Cancel" })
    await expect(cancel).not.toHaveAttribute("aria-disabled", "true")
    await dialog(page).getByRole("button", { name: "They match" }).click()
    await expect(cancel).toHaveAttribute("aria-disabled", "true")
    await page.keyboard.press("Escape")
    await expect(dialog(page)).toBeVisible()
    await fake(page, (fake) => fake.release("confirmPairing"))
    await expect(dialog(page)).toHaveCount(0)
    expect(await calls(page, "cancelPairing")).toEqual([])
  })

  for (const apart of [0, 180])
    test(`a double click on Remove removes one phone (${apart} ms apart)`, async ({ page }) => {
      await open(page, "remote", { phones: 3 })
      await doubleClick(page, button(page, "Remove iPhone"), apart)
      await expect(button(page, "Remove iPhone")).toHaveCount(0)
      await page.waitForTimeout(500)
      expect(await calls(page, "unpair")).toEqual([["phone-1"]])
      await button(page, "Remove Work phone").press("Enter")
      await expect(button(page, "Remove Work phone")).toHaveCount(0)
      expect(await calls(page, "unpair")).toEqual([["phone-1"], ["phone-2"]])
    })

  test("news from the desktop leaves the keyboard where it is", async ({ page }) => {
    await open(page, "remote", { phones: 2 })
    await button(page, "Remove Work phone").focus()
    await fake(page, (fake) => fake.change({ state: "connecting" }))
    await expect(root(page).getByText("Connecting…")).toBeVisible()
    await expect(button(page, "Remove Work phone")).toBeFocused()
  })

  test("Pair a phone says why it is off", async ({ page }) => {
    await open(page, "remote", { remote: "off" })
    await expect(root(page).getByText("Turn on Vector Remote first.")).toBeVisible()
    await expect(button(page, "Pair a phone")).toBeDisabled()
    await expect(button(page, "Pair a phone")).toHaveAccessibleDescription("Turn on Vector Remote first.")
    await root(page).getByRole("switch", { name: "Vector Remote" }).press("Space")
    await expect(button(page, "Pair a phone")).toBeEnabled()
    await expect(root(page).getByText("Turn on Vector Remote first.")).toHaveCount(0)
  })

  test("Cancel looks off while They match is on its way, and nothing is cancelled", async ({ page }) => {
    await open(page, "remote", { pairing: "confirm", holds: ["confirmPairing"] })
    const cancel = dialog(page).getByRole("button", { name: "Cancel" })
    await expect(cancel).not.toHaveAttribute("aria-disabled", "true")
    await dialog(page).getByRole("button", { name: "They match" }).click()
    await expect(cancel).toHaveAttribute("aria-disabled", "true")
    await page.keyboard.press("Escape")
    await expect(dialog(page)).toBeVisible()
    await fake(page, (fake) => fake.release("confirmPairing"))
    await expect(dialog(page)).toHaveCount(0)
    expect(await calls(page, "cancelPairing")).toEqual([])
  })
})

test.describe("Production", () => {
  test("the board's incident, and the way to the phone app", async ({ page }) => {
    await open(page, "production")
    await expect(tab(page, "Incidents")).toHaveAttribute("aria-selected", "true")
    const incident = card(page, "A release of vectordev.ai broke checks that passed before")
    await expect(incident.getByText("production, c41e2a9: /docs (HTTP 500) · 6m ago")).toBeVisible()
    await expect(incident.getByText("Undoes 2 commits:")).toBeVisible()
    await expect(
      incident.getByText(/It touches database migrations \(migrations\/0042_account_plan\.sql\)\./),
    ).toBeVisible()
    await button(page, "Open the phone app").click()
    await incident.getByRole("button", { name: "Open revert pull request #2207" }).click()
    expect(await links(page)).toEqual([
      "https://remote.vectordev.ai/phone/notifications",
      "https://github.com/example/site/pull/2207",
    ])
    expect(await changes(page)).toEqual([])
  })

  test("the tabs work with the arrow keys and read only what they show", async ({ page }) => {
    await open(page, "production")
    const kinds = () => fake(page, (fake) => fake.requests.map((request) => request.kind))
    await expect.poll(kinds).toEqual(["incidents"])
    await tab(page, "Incidents").focus()
    await page.keyboard.press("ArrowRight")
    await expect(tab(page, "Releases")).toBeFocused()
    // Where an arrow only moves the focus, Enter picks the tab.
    await page.keyboard.press("Enter")
    await expect(tab(page, "Releases")).toHaveAttribute("aria-selected", "true")
    await expect(root(page).getByText(/c41e2a9: Broke checks/)).toBeVisible()
    await expect(root(page).getByText(/9a1f4c2: Passed/)).toBeVisible()
    await tab(page, "Ship Desk").click()
    await expect(root(page).getByText(/Settings search misses Default models/)).toBeVisible()
    await tab(page, "Domains and URLs").click()
    await expect(row(page, "https://vectordev.ai/pricing")).toBeVisible()
    await expect(row(page, "docs.vectordev.ai")).toBeVisible()
    expect(await changes(page)).toEqual([])
  })

  test("Undo here merges the revert only after the second button, at the commit shown", async ({ page }) => {
    await open(page, "production", { checks: "every" })
    const incident = card(page, "A release of example/site broke checks that passed before")
    // Two quick presses are still one question.
    await incident.getByRole("button", { name: "Undo here" }).dblclick()
    expect(await merges(page)).toEqual([])
    await incident.getByRole("button", { name: "Cancel" }).click()
    await expect(incident.getByRole("button", { name: "Undo here" })).toBeFocused()
    await incident.getByRole("button", { name: "Undo here" }).press("Enter")
    await page.keyboard.press("Enter")
    expect(await merges(page)).toEqual([])
    const merge = incident.getByRole("button", { name: "Merge with my GitHub sign-in" })
    if (!(await merge.isVisible())) await incident.getByRole("button", { name: "Undo here" }).click()
    await merge.click()
    await expect(page.getByText("Merged #2207 in example/site.")).toBeVisible()
    await expect(incident.getByText("Resolved")).toBeVisible()
    await expect(incident.getByRole("button", { name: "Undo here" })).toHaveCount(0)
    await keepsFocus(page)
    expect(await merges(page)).toEqual([{ repository: "example/site", number: 2207, headSha: HEAD.revert }])
    expect(await changes(page)).toEqual([])
  })

  for (const sidebar of [228, 383, 460])
    test(`the merge button never comes under the pointer that asked (sidebar ${sidebar} px)`, async ({ page }) => {
      test.slow()
      await open(page, "production", { checks: "every" }, { sidebar, width: 1280 })
      const asks = async (name: string, within: ReturnType<typeof card>) => {
        await within.getByRole("button", { name }).scrollIntoViewIfNeeded()
        const before = (await within.getByRole("button", { name }).boundingBox())!
        // The two clicks are far enough apart to be two single ones, on the very same spots.
        for (const part of [0.05, 0.5, 0.95]) {
          const spot = [before.x + before.width * part, before.y + before.height / 2] as const
          await page.mouse.click(...spot)
          await expect(within.getByRole("button", { name: "Merge with my GitHub sign-in" })).toBeVisible()
          await page.waitForTimeout(600)
          await page.mouse.click(...spot)
          await expect(within.getByRole("button", { name })).toBeFocused()
          await page.waitForTimeout(600)
        }
        expect(await merges(page)).toEqual([])
        // Escape answers the question with no, and Settings stays open.
        await within.getByRole("button", { name }).press("Enter")
        await expect(within.getByRole("button", { name: "Cancel" })).toBeFocused()
        await page.keyboard.press("Escape")
        await expect(within.getByRole("button", { name })).toBeFocused()
      }
      await asks("Undo here", card(page, "A release of example/site broke checks that passed before"))
      await tab(page, "Ship Desk").click()
      await button(page, /example\/vector #2204/).click()
      // The pictures arrive after the card and push its buttons down.
      await expect(card(page, "#2204").getByRole("img")).toHaveCount(3)
      await asks("Approve and merge", card(page, "#2204"))
      expect(await merges(page)).toEqual([])
    })

  test("an address with a heading, as Search opens it, picks the heading's tab", async ({ page }) => {
    await open(page, "production")
    await page.goto("/place/settings/production/vxs.settings.production.domains")
    await expect(tab(page, "Domains and URLs")).toHaveAttribute("aria-selected", "true")
    await expect(root(page).getByRole("heading", { name: "Domains", exact: true })).toBeFocused()
    await tab(page, "Incidents").click()
    await expect(tab(page, "Incidents")).toHaveAttribute("aria-selected", "true")
  })

  test("a refused merge is read out and changes nothing", async ({ page }) => {
    const message = "New commits landed on this pull request after Vector showed it. Open it in GitHub to review them."
    await open(page, "production", { checks: "every", fails: { merge: { message } } })
    const incident = card(page, "A release of example/site broke checks that passed before")
    await incident.getByRole("button", { name: "Undo here" }).click()
    await incident.getByRole("button", { name: "Merge with my GitHub sign-in" }).click()
    await expect(page.getByRole("alert").filter({ hasText: message })).toBeVisible()
    await expect(incident.getByText("Open", { exact: true })).toBeVisible()
  })

  test("Fix it starts one run, which can then be followed", async ({ page }) => {
    await open(page, "production")
    const incident = card(page, "A release of vectordev.ai")
    await incident.getByRole("button", { name: "Fix it" }).press("Enter")
    await expect(
      incident.getByText(/A fix run started just now\. It opens a pull request for you to merge\./),
    ).toBeVisible()
    await expect(incident.getByRole("button", { name: "Fix it" })).toHaveCount(0)
    await keepsFocus(page)
    await incident.getByRole("button", { name: "Follow the fix run" }).click()
    expect(await links(page)).toEqual(["https://github.com/example/site/actions/runs/12"])
    expect(await changes(page)).toEqual([{ kind: "fix", id: INCIDENT.release }])
  })

  test("snoozing and ending the snooze", async ({ page }) => {
    await open(page, "production")
    const incident = card(page, "A release of vectordev.ai")
    for (const hours of [1, 4, 24]) {
      await incident.getByRole("button", { name: `Snooze ${hours} h`, exact: true }).click()
      await expect(page.getByText(`Snoozed for ${hours} h: no alerts until then.`)).toBeVisible()
      await expect(incident.getByText(/^Snoozed until /)).toBeVisible()
      await keepsFocus(page)
      await incident.getByRole("button", { name: "End snooze" }).press("Enter")
      await expect(incident.getByRole("button", { name: "Snooze 1 h", exact: true })).toBeVisible()
      await keepsFocus(page)
    }
    const snooze = (hours: number) => [
      { kind: "snooze", id: INCIDENT.release, hours },
      { kind: "unsnooze", id: INCIDENT.release },
    ]
    expect(await changes(page)).toEqual([...snooze(1), ...snooze(4), ...snooze(24)])
  })

  test("an incident Vector could not revert says why and links out", async ({ page }) => {
    await open(page, "production", { checks: "every" })
    const incident = card(page, "A release of example/docs")
    await expect(incident.getByText(/The release changed workflow files/)).toBeVisible()
    await expect(incident.getByRole("button", { name: "Undo here" })).toHaveCount(0)
    await incident.getByRole("button", { name: "Open in GitHub" }).click()
    await incident.getByRole("button", { name: "Roll back in Vercel" }).click()
    expect(await links(page)).toEqual([
      "https://github.com/example/docs/commit/5b1d7e0",
      "https://vercel.com/example/docs/deployments",
    ])
    // Open incidents come first, the newest on top, and a resolved one offers nothing to snooze or fix.
    await expect(root(page).getByRole("article").first()).toContainText("example/site")
    const resolved = card(page, "vectordev.ai passed its checks again")
    await expect(root(page).getByRole("article").last()).toContainText("passed its checks again")
    await expect(resolved.getByRole("button")).toHaveCount(0)
  })

  test("a card shows its checks and pictures, and merges after the second button", async ({ page }) => {
    await open(page, "production", { checks: "every" })
    await tab(page, "Ship Desk").click()
    await button(page, /example\/vector #2204/).press("Enter")
    const open2204 = card(page, "#2204")
    await expect(open2204.getByText(/Checks: 12 passed of 12\. The judge passed\./)).toBeVisible()
    await expect(open2204.getByText(/Vector never merges for you\./)).toBeVisible()
    await expect(open2204.getByText("These screenshots are of an earlier commit of this pull request.")).toBeVisible()
    await expect(open2204.getByRole("img", { name: "Before the change: /settings", exact: true })).toBeVisible()
    const slider = open2204.getByRole("slider", { name: "Slide to compare before and after on /settings", exact: true })
    await slider.press("ArrowRight")
    await expect(slider).toHaveValue("51")
    await open2204.getByRole("button", { name: "Open in GitHub" }).click()
    await open2204.getByRole("button", { name: "The run in GitHub" }).click()
    expect(await links(page)).toEqual([
      "https://github.com/example/vector/pull/2204",
      "https://github.com/example/vector/actions/runs/9",
    ])
    expect((await fake(page, (fake) => fake.images)).toSorted((a, b) => a.n - b.n)).toEqual(
      [1, 2, 3].map((n) => ({ card: CARD.search, n })),
    )
    await open2204.getByRole("button", { name: "Approve and merge" }).dblclick()
    expect(await merges(page)).toEqual([])
    await open2204.getByRole("button", { name: "Merge with my GitHub sign-in" }).click()
    await expect(page.getByText("Merged #2204 in example/vector.")).toBeVisible()
    await expect(button(page, /example\/vector #2204/)).toContainText("Merged")
    await keepsFocus(page)
    expect(await merges(page)).toEqual([{ repository: "example/vector", number: 2204, headSha: HEAD.card }])
  })

  test("a draft cannot be merged, and All cards goes back", async ({ page }) => {
    await open(page, "production", { checks: "every" })
    await tab(page, "Ship Desk").click()
    await button(page, /example\/vector #2205/).click()
    const draft = card(page, "#2205")
    await expect(draft.getByText("Draft", { exact: true })).toBeVisible()
    await expect(draft.getByRole("button", { name: "Approve and merge" })).toHaveCount(0)
    await button(page, "All cards").press("Enter")
    await expect(button(page, /example\/vector #2204/)).toBeVisible()
    await keepsFocus(page)
  })

  test("URLs and domains: add, check and remove", async ({ page }) => {
    await open(page, "production")
    await tab(page, "Domains and URLs").click()
    await expect(
      root(page).getByText("Up to 10 URLs, each checked every 5 minutes. Two failures in a row alert your phone."),
    ).toBeVisible()
    await expect(root(page).getByText("Certificate expires in 64 days.")).toBeVisible()
    await expect(root(page).getByText(/Publish a TXT record at _vector\.docs\.vectordev\.ai/)).toBeVisible()
    // The record is of no use without its value, which the board leaves out.
    await expect(root(page).getByText(/vector-verify=docs\.vectordev\.ai/)).toBeVisible()

    const url = root(page).getByRole("textbox", { name: "URL for On Call to check" })
    await expect(button(page, "Add URL")).toBeDisabled()
    await url.fill("https://docs.vectordev.ai/health")
    await button(page, "Add URL").press("Enter")
    await expect(row(page, "https://docs.vectordev.ai/health")).toBeVisible()
    await expect(url).toHaveValue("")
    await keepsFocus(page)
    await button(page, "Remove https://vectordev.ai/pricing").press("Enter")
    await expect(row(page, "https://vectordev.ai/pricing")).toHaveCount(0)
    await keepsFocus(page)

    const domain = root(page).getByRole("textbox", { name: "Domain to verify" })
    await expect(button(page, "Add domain")).toBeDisabled()
    await domain.fill("example.org")
    await button(page, "Add domain").click()
    await expect(row(page, "example.org")).toContainText("Waiting for verification")
    await expect(domain).toHaveValue("")
    await button(page, "Check docs.vectordev.ai now").click()
    await expect(row(page, "docs.vectordev.ai")).toContainText("Verified")
    await expect(button(page, "Check docs.vectordev.ai now")).toHaveCount(0)
    await keepsFocus(page)
    await button(page, "Remove docs.vectordev.ai").click()
    await expect(row(page, "docs.vectordev.ai")).toHaveCount(0)
    await expect(row(page, "https://docs.vectordev.ai/health")).toHaveCount(0)
    expect(await changes(page)).toEqual([
      { kind: "add-monitor", url: "https://docs.vectordev.ai/health" },
      { kind: "remove-monitor", id: MONITOR.pricing },
      { kind: "add-domain", domain: "example.org" },
      { kind: "verify-domain", domain: "docs.vectordev.ai" },
      { kind: "remove-domain", domain: "docs.vectordev.ai" },
    ])
  })

  test("a refused address stays in its field, with the reason", async ({ page }) => {
    const message = "Your plan checks up to 10 URLs."
    await open(page, "production", { fails: { "add-monitor": { status: 409, code: "OPS_LIMIT", message } } })
    await tab(page, "Domains and URLs").click()
    const url = root(page).getByRole("textbox", { name: "URL for On Call to check" })
    await url.fill("https://vectordev.ai/more")
    await button(page, "Add URL").click()
    await expect(page.getByRole("alert").filter({ hasText: message })).toBeVisible()
    await expect(url).toHaveValue("https://vectordev.ai/more")
  })

  test("every kind of URL and domain state is in words", async ({ page }) => {
    await open(page, "production", { checks: "every" })
    await tab(page, "Domains and URLs").click()
    for (const words of [
      "Domain not verified",
      /Past your plan[’']s URLs/,
      "Last check skipped: DNS lookup failed",
      /No longer verified: publish the record again/,
      /Verified, past your plan[’']s domains: not checked/,
      "The certificate has expired.",
      /^Registration ends /,
      /^Its DNS changed on /,
      /up to 3 domains/,
    ])
      await expect(root(page).getByText(words).first()).toBeVisible()
  })

  test("nothing to show, on every tab", async ({ page }) => {
    await open(page, "production", { checks: "empty" })
    await expect(root(page).getByText("Nothing needs you right now.")).toBeVisible()
    await tab(page, "Releases").click()
    await expect(root(page).getByText("No production release watched yet.")).toBeVisible()
    await tab(page, "Ship Desk").click()
    await expect(root(page).getByText("No cards yet. Pull requests from Codium runs show up here.")).toBeVisible()
    await tab(page, "Domains and URLs").click()
    await expect(root(page).getByRole("textbox", { name: "Domain to verify" })).toBeVisible()
  })

  test("Ship Desk on hold says so", async ({ page }) => {
    await open(page, "production", { hidden: true })
    await tab(page, "Ship Desk").click()
    await expect(
      root(page).getByText("Ship Desk is on hold for this account while a payment is reviewed."),
    ).toBeVisible()
    await expect(root(page).getByText(/#2204/)).toHaveCount(0)
  })

  test("a list that cannot be read says why", async ({ page }) => {
    await open(page, "production", {
      fails: {
        incidents: { status: 503, code: "OPS_PAUSED", message: "paused" },
        releases: { status: 401, message: "" },
      },
    })
    await expect(root(page).getByText("Production checks are paused for now. Try again later.")).toBeVisible()
    await tab(page, "Releases").click()
    await expect(root(page).getByText("Sign in to Vector again.")).toBeVisible()
  })

  test("only the checks the plan lists show", async ({ page }) => {
    await open(page, "production", { perks: ["ship-desk"] })
    await expect(root(page).getByText(/Settings search misses Default models/)).toBeVisible()
    await expect(tab(page, "Incidents")).toHaveCount(0)
    await expect(button(page, "Open the phone app")).toHaveCount(0)
    expect(await fake(page, (fake) => fake.requests.map((request) => request.kind))).not.toContain("incidents")
  })

  for (const plan of ["limited", "signed-out", "unreadable"] as const)
    test(`without the plan (${plan}) there is no such page, and its address leads to General`, async ({ page }) => {
      await open(page, "production", { plan }, { page: "General" })
      await expect(root(page).getByRole("button", { name: "Memory", exact: true })).toBeVisible()
      await expect(root(page).getByRole("button", { name: "Production", exact: true })).toHaveCount(0)
      expect(await fake(page, (fake) => fake.requests)).toEqual([])
    })

  test("without the desktop app there is no such page either", async ({ page }) => {
    await open(page, "production", { desktop: false }, { page: "General" })
    await expect(root(page).getByRole("button", { name: "Memory", exact: true })).toBeVisible()
    await expect(root(page).getByRole("button", { name: "Production", exact: true })).toHaveCount(0)
  })

  test("a card that cannot be read leaves the page up, with a way back and another try", async ({ page }) => {
    const message = "Vector could not read this card."
    await open(page, "production", { fails: { card: { status: 500, message } } })
    // With a single card, opening the tab opens it.
    await tab(page, "Ship Desk").click()
    await expect(root(page).getByRole("alert").filter({ hasText: message })).toBeVisible()
    await button(page, "All cards").click()
    await button(page, /vector #2204/).click()
    await expect(root(page).getByRole("alert").filter({ hasText: message })).toBeVisible()
    await fake(page, (fake) => fake.release("card"))
    await button(page, "Try again").click()
    await expect(card(page, "#2204").getByRole("button", { name: "Approve and merge" })).toBeVisible()
  })

  test("All cards is there while a card loads", async ({ page }) => {
    await open(page, "production", { checks: "every", holds: ["card"] })
    await tab(page, "Ship Desk").click()
    await button(page, /#2204/).click()
    await button(page, "All cards").click()
    await expect(button(page, /#2205/)).toBeVisible()
  })

  for (const apart of [0, 180])
    test(`a double click on Remove removes one URL and one domain (${apart} ms apart)`, async ({ page }) => {
      await open(page, "production", { checks: "every" })
      await tab(page, "Domains and URLs").click()
      await doubleClick(page, button(page, "Remove https://vectordev.ai/pricing"), apart)
      await expect(row(page, "https://vectordev.ai/pricing")).toHaveCount(0)
      await page.waitForTimeout(500)
      await doubleClick(page, button(page, "Remove docs.vectordev.ai"), apart)
      await expect(row(page, "docs.vectordev.ai")).toHaveCount(0)
      await page.waitForTimeout(500)
      expect(await changes(page)).toEqual([
        { kind: "remove-monitor", id: MONITOR.pricing },
        { kind: "remove-domain", domain: "docs.vectordev.ai" },
      ])
    })

  test("a refused merge is told where it was asked, and goes with its card", async ({ page }) => {
    const message = "GitHub refused this merge."
    await open(page, "production", { checks: "every", fails: { merge: { message } } })
    const refused = page.getByRole("alert").filter({ hasText: message })
    const incident = card(page, "A release of example/site broke checks that passed before")
    await incident.getByRole("button", { name: "Undo here" }).click()
    await incident.getByRole("button", { name: "Merge with my GitHub sign-in" }).click()
    await expect(incident.getByRole("alert")).toHaveText(message)
    await expect(refused).toHaveCount(1)
    await tab(page, "Ship Desk").click()
    await expect(refused).toHaveCount(0)
    await button(page, /#2204/).click()
    await expect(card(page, "#2204").getByRole("img")).toHaveCount(3)
    await card(page, "#2204").getByRole("button", { name: "Approve and merge" }).click()
    await card(page, "#2204").getByRole("button", { name: "Merge with my GitHub sign-in" }).click()
    await expect(card(page, "#2204").getByRole("alert")).toHaveText(message)
    await expect(card(page, "#2204").getByRole("alert")).toBeInViewport()
    await button(page, "All cards").click()
    await expect(refused).toHaveCount(0)
    await button(page, /#2205/).click()
    await expect(card(page, "#2205")).toBeVisible()
    await expect(refused).toHaveCount(0)
  })

  test("a merge refused after its card was left names the pull request", async ({ page }) => {
    const message = "GitHub refused this merge."
    await open(page, "production", { checks: "every", fails: { merge: { message } }, holds: ["merge"] })
    await tab(page, "Ship Desk").click()
    await button(page, /#2204/).click()
    await card(page, "#2204").getByRole("button", { name: "Approve and merge" }).click()
    await card(page, "#2204").getByRole("button", { name: "Merge with my GitHub sign-in" }).click()
    await button(page, "All cards").click()
    await button(page, /#2205/).click()
    await fake(page, (fake) => fake.release("merge", true))
    await expect(page.getByText("example/vector #2204 was not merged.")).toBeVisible()
    await expect(page.getByText(message)).toBeVisible()
    await expect(card(page, "#2205")).toBeVisible()
    await expect(root(page).getByText(message)).toHaveCount(0)
  })

  test("a late merge answer leaves the card that is open now", async ({ page }) => {
    await open(page, "production", { checks: "every", holds: ["merge"] })
    await tab(page, "Ship Desk").click()
    await button(page, /#2204/).click()
    await card(page, "#2204").getByRole("button", { name: "Approve and merge" }).click()
    await card(page, "#2204").getByRole("button", { name: "Merge with my GitHub sign-in" }).click()
    await button(page, "All cards").click()
    await button(page, /#2205/).click()
    await expect(card(page, "#2205")).toBeVisible()
    await fake(page, (fake) => fake.release("merge"))
    await expect(page.getByText("Merged #2204 in example/vector.")).toBeVisible()
    await expect(card(page, "#2205")).toBeVisible()
    await button(page, "All cards").click()
    await expect(button(page, /#2204/)).toContainText("Merged")
  })

  test("adding takes neither the focus nor what was typed meanwhile", async ({ page }) => {
    await open(page, "production", { holds: ["add-monitor", "add-domain"] })
    await tab(page, "Domains and URLs").click()
    const url = root(page).getByRole("textbox", { name: "URL for On Call to check" })
    const domain = root(page).getByRole("textbox", { name: "Domain to verify" })
    await url.fill("https://vectordev.ai/one")
    await url.press("Enter")
    await domain.click()
    await page.keyboard.type("example")
    await fake(page, (fake) => fake.release("add-monitor"))
    await expect(row(page, "https://vectordev.ai/one")).toBeVisible()
    await expect(url).toHaveValue("")
    await expect(domain).toBeFocused()
    await page.keyboard.type(".org")
    await expect(domain).toHaveValue("example.org")
    await domain.press("Enter")
    await domain.fill("example.net")
    await fake(page, (fake) => fake.release("add-domain"))
    await expect(row(page, "example.org")).toBeVisible()
    await expect(domain).toHaveValue("example.net")
    await expect(domain).toBeFocused()
  })

  test("a plan that cannot be read again leaves the page as it is; signing out empties it", async ({ page }) => {
    await open(page, "production")
    await tab(page, "Domains and URLs").click()
    const url = root(page).getByRole("textbox", { name: "URL for On Call to check" })
    await url.fill("https://vectordev.ai/typed")
    await readPlanAgain(page, undefined)
    await readPlanAgain(page, {
      signedIn: true,
      enabled: false,
      access: false,
      error: "Vector could not load your plan.",
    })
    await page.waitForTimeout(300)
    await expect(url).toHaveValue("https://vectordev.ai/typed")
    await expect(url).toBeFocused()
    await readPlanAgain(page, { signedIn: false, enabled: false, access: false })
    await expect(url).toHaveCount(0)
    await expect(root(page).getByRole("tab")).toHaveCount(0)
  })

  test("a second heading's address on the same tab picks the tab again", async ({ page }) => {
    await open(page, "production")
    await follow(page, "/place/settings/production/vxs.settings.production.call")
    await expect(root(page).getByRole("heading", { name: "On Call", exact: true })).toBeFocused()
    await tab(page, "Incidents").click()
    await expect(tab(page, "Incidents")).toHaveAttribute("aria-selected", "true")
    await follow(page, "/place/settings/production/vxs.settings.production.domains")
    await expect(tab(page, "Domains and URLs")).toHaveAttribute("aria-selected", "true")
    await expect(root(page).getByRole("heading", { name: "Domains", exact: true })).toBeFocused()
  })

  test("a card that cannot be read leaves the page up, with a way back and another try", async ({ page }) => {
    const message = "Vector could not read this card."
    await open(page, "production", { fails: { card: { status: 500, message } } })
    // With a single card, opening the tab opens it.
    await tab(page, "Ship Desk").click()
    await expect(root(page).getByRole("alert").filter({ hasText: message })).toBeVisible()
    await button(page, "All cards").click()
    await button(page, /vector #2204/).click()
    await expect(root(page).getByRole("alert").filter({ hasText: message })).toBeVisible()
    await fake(page, (fake) => fake.release("card"))
    await button(page, "Try again").click()
    await expect(card(page, "#2204").getByRole("button", { name: "Approve and merge" })).toBeVisible()
  })

  test("All cards is there while a card loads", async ({ page }) => {
    await open(page, "production", { checks: "every", holds: ["card"] })
    await tab(page, "Ship Desk").click()
    await button(page, /#2204/).click()
    await button(page, "All cards").click()
    await expect(button(page, /#2205/)).toBeVisible()
  })

  for (const apart of [0, 180])
    test(`a double click on Remove removes one URL and one domain (${apart} ms apart)`, async ({ page }) => {
      await open(page, "production", { checks: "every" })
      await tab(page, "Domains and URLs").click()
      await doubleClick(page, button(page, "Remove https://vectordev.ai/pricing"), apart)
      await expect(row(page, "https://vectordev.ai/pricing")).toHaveCount(0)
      await page.waitForTimeout(500)
      await doubleClick(page, button(page, "Remove docs.vectordev.ai"), apart)
      await expect(row(page, "docs.vectordev.ai")).toHaveCount(0)
      await page.waitForTimeout(500)
      expect(await changes(page)).toEqual([
        { kind: "remove-monitor", id: MONITOR.pricing },
        { kind: "remove-domain", domain: "docs.vectordev.ai" },
      ])
    })

  test("a refused merge is told where it was asked, and goes with its card", async ({ page }) => {
    const message = "GitHub refused this merge."
    await open(page, "production", { checks: "every", fails: { merge: { message } } })
    const refused = page.getByRole("alert").filter({ hasText: message })
    const incident = card(page, "A release of example/site broke checks that passed before")
    await incident.getByRole("button", { name: "Undo here" }).click()
    await incident.getByRole("button", { name: "Merge with my GitHub sign-in" }).click()
    await expect(incident.getByRole("alert")).toHaveText(message)
    await expect(refused).toHaveCount(1)
    await tab(page, "Ship Desk").click()
    await expect(refused).toHaveCount(0)
    await button(page, /#2204/).click()
    await expect(card(page, "#2204").getByRole("img")).toHaveCount(3)
    await card(page, "#2204").getByRole("button", { name: "Approve and merge" }).click()
    await card(page, "#2204").getByRole("button", { name: "Merge with my GitHub sign-in" }).click()
    await expect(card(page, "#2204").getByRole("alert")).toHaveText(message)
    await expect(card(page, "#2204").getByRole("alert")).toBeInViewport()
    await button(page, "All cards").click()
    await expect(refused).toHaveCount(0)
    await button(page, /#2205/).click()
    await expect(card(page, "#2205")).toBeVisible()
    await expect(refused).toHaveCount(0)
  })

  test("a merge refused after its card was left names the pull request", async ({ page }) => {
    const message = "GitHub refused this merge."
    await open(page, "production", { checks: "every", fails: { merge: { message } }, holds: ["merge"] })
    await tab(page, "Ship Desk").click()
    await button(page, /#2204/).click()
    await card(page, "#2204").getByRole("button", { name: "Approve and merge" }).click()
    await card(page, "#2204").getByRole("button", { name: "Merge with my GitHub sign-in" }).click()
    await button(page, "All cards").click()
    await button(page, /#2205/).click()
    await fake(page, (fake) => fake.release("merge", true))
    await expect(page.getByText("example/vector #2204 was not merged.")).toBeVisible()
    await expect(page.getByText(message)).toBeVisible()
    await expect(card(page, "#2205")).toBeVisible()
    await expect(root(page).getByText(message)).toHaveCount(0)
  })

  test("a late merge answer leaves the card that is open now", async ({ page }) => {
    await open(page, "production", { checks: "every", holds: ["merge"] })
    await tab(page, "Ship Desk").click()
    await button(page, /#2204/).click()
    await card(page, "#2204").getByRole("button", { name: "Approve and merge" }).click()
    await card(page, "#2204").getByRole("button", { name: "Merge with my GitHub sign-in" }).click()
    await button(page, "All cards").click()
    await button(page, /#2205/).click()
    await expect(card(page, "#2205")).toBeVisible()
    await fake(page, (fake) => fake.release("merge"))
    await expect(page.getByText("Merged #2204 in example/vector.")).toBeVisible()
    await expect(card(page, "#2205")).toBeVisible()
    await button(page, "All cards").click()
    await expect(button(page, /#2204/)).toContainText("Merged")
  })

  test("adding takes neither the focus nor what was typed meanwhile", async ({ page }) => {
    await open(page, "production", { holds: ["add-monitor", "add-domain"] })
    await tab(page, "Domains and URLs").click()
    const url = root(page).getByRole("textbox", { name: "URL for On Call to check" })
    const domain = root(page).getByRole("textbox", { name: "Domain to verify" })
    await url.fill("https://vectordev.ai/one")
    await url.press("Enter")
    await domain.click()
    await page.keyboard.type("example")
    await fake(page, (fake) => fake.release("add-monitor"))
    await expect(row(page, "https://vectordev.ai/one")).toBeVisible()
    await expect(url).toHaveValue("")
    await expect(domain).toBeFocused()
    await page.keyboard.type(".org")
    await expect(domain).toHaveValue("example.org")
    await domain.press("Enter")
    await domain.fill("example.net")
    await fake(page, (fake) => fake.release("add-domain"))
    await expect(row(page, "example.org")).toBeVisible()
    await expect(domain).toHaveValue("example.net")
    await expect(domain).toBeFocused()
  })

  test("a plan that cannot be read again leaves the page as it is; signing out empties it", async ({ page }) => {
    await open(page, "production")
    await tab(page, "Domains and URLs").click()
    const url = root(page).getByRole("textbox", { name: "URL for On Call to check" })
    await url.fill("https://vectordev.ai/typed")
    await readPlanAgain(page, undefined)
    await readPlanAgain(page, {
      signedIn: true,
      enabled: false,
      access: false,
      error: "Vector could not load your plan.",
    })
    await page.waitForTimeout(300)
    await expect(url).toHaveValue("https://vectordev.ai/typed")
    await expect(url).toBeFocused()
    await readPlanAgain(page, { signedIn: false, enabled: false, access: false })
    await expect(url).toHaveCount(0)
    await expect(root(page).getByRole("tab")).toHaveCount(0)
  })

  test("a second heading's address on the same tab picks the tab again", async ({ page }) => {
    await open(page, "production")
    await follow(page, "/place/settings/production/vxs.settings.production.call")
    await expect(root(page).getByRole("heading", { name: "On Call", exact: true })).toBeFocused()
    await tab(page, "Incidents").click()
    await expect(tab(page, "Incidents")).toHaveAttribute("aria-selected", "true")
    await follow(page, "/place/settings/production/vxs.settings.production.domains")
    await expect(tab(page, "Domains and URLs")).toHaveAttribute("aria-selected", "true")
    await expect(root(page).getByRole("heading", { name: "Domains", exact: true })).toBeFocused()
  })
})

for (const sidebar of [228, 460]) {
  const past = (page: Page) =>
    root(page).evaluate((node) => {
      const column = node.querySelector('[data-part="column"]')!.getBoundingClientRect()
      return [...node.querySelectorAll('[data-part="column"] *')]
        .filter((item) => item.getBoundingClientRect().right > column.right + 1)
        .map((item) => item.getAttribute("data-part") ?? item.tagName)
    })

  test(`Remote fits with the sidebar at ${sidebar} px`, async ({ page }) => {
    await open(page, "remote", { phones: 2 }, { sidebar, width: 1280 })
    await expect(button(page, "Remove iPhone")).toBeVisible()
    expect(await past(page)).toEqual([])
    await page.screenshot({ path: test.info().outputPath(`remote-${sidebar}.png`) })
  })

  test(`Production fits with the sidebar at ${sidebar} px`, async ({ page }) => {
    await open(page, "production", { checks: "every" }, { sidebar, width: 1280 })
    for (const name of ["Incidents", "Releases", "Ship Desk", "Domains and URLs"]) {
      await tab(page, name).click()
      await expect(
        root(page).getByRole("listitem").or(root(page).getByRole("article")).or(button(page, /#2204/)).first(),
      ).toBeVisible()
      expect(await past(page)).toEqual([])
      await page.screenshot({ path: test.info().outputPath(`production-${name}-${sidebar}.png`) })
    }
  })
}

// The pages these two replace share their hooks, and stay in use with the new design off.
test.describe("today's pages", () => {
  const openToday = async (page: Page, name: "Remote" | "Production", options: RemoteOptions) => {
    const setup = scenario(options)
    await page.setViewportSize({ width: 1500, height: 1000 })
    await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
    await seedSignature(page, { on: false, storage: setup.storage })
    await page.goto(setup.paths.session)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await page.getByRole("button", { name: "Settings", exact: true }).click()
    await page.locator(".settings-v2-workspace").getByRole("tab", { name, exact: true }).click()
  }

  test("a double click on Remove removes one phone", async ({ page }) => {
    await openToday(page, "Remote", { phones: 3 })
    const remove = page.locator(".settings-remote-phone").getByRole("button", { name: "Remove" })
    await doubleClick(page, remove.first(), 180)
    await expect(remove).toHaveCount(2)
    await page.waitForTimeout(500)
    expect(await calls(page, "unpair")).toEqual([["phone-1"]])
    await remove.first().press("Enter")
    await expect(remove).toHaveCount(1)
  })

  test("a card that cannot be read leaves the page up", async ({ page }) => {
    await openToday(page, "Production", { fails: { card: { status: 500, message: "No card." } } })
    await page.getByRole("tab", { name: "Ship Desk", exact: true }).click()
    await page.getByRole("button", { name: /vector #2204/ }).click()
    await expect(page.locator(".settings-ops-error")).toBeVisible()
    await page.getByRole("button", { name: "All cards" }).click()
    await expect(page.getByRole("button", { name: /vector #2204/ })).toBeVisible()
  })

  test("a late merge answer leaves the card that is open now", async ({ page }) => {
    await openToday(page, "Production", { checks: "every", holds: ["merge"] })
    await page.getByRole("tab", { name: "Ship Desk", exact: true }).click()
    await page.getByRole("button", { name: /vector #2204/ }).click()
    await page.getByRole("button", { name: "Approve and merge" }).click()
    await page.getByRole("button", { name: "Merge with my GitHub sign-in" }).click()
    await page.getByRole("button", { name: "All cards" }).click()
    await page.getByRole("button", { name: /vector #2205/ }).click()
    const open2205 = page.getByRole("article").filter({ hasText: "#2205" })
    await expect(open2205).toBeVisible()
    await fake(page, (fake) => fake.release("merge"))
    await expect(page.getByText("Merged #2204 in example/vector.")).toBeVisible()
    await expect(open2205).toBeVisible()
  })
})
