import { expect, test, type Page } from "../utils/test"
import { child, composer, setup, submitButton, task, toast, userMessage, rootID } from "../utils/multiagent"
import { seedSignature } from "./flag"

// The notice after a Stop that left helpers working takes itself away when a button on it is used: by keyboard, the
// focus must go to what took over, not to nothing.

const helperID = "ses_helper_search"
const helper = task({ id: helperID, title: "Search the parser tests", status: "running", background: true })

async function stopped(page: Page) {
  const turn = { type: "busy" }
  const app = await setup(page, {
    capabilities: { backgroundSubagents: true, sessionStop: true, taskResume: true },
    sessions: [child(helperID, "Search the parser tests (@general subagent)")],
    status: () => ({ [rootID]: turn, [helperID]: { type: "busy" } }),
    messages: { [rootID]: [userMessage(rootID, "msg_0001_user", "Rewrite the parser")] },
    taskList: () => ({ tasks: [helper], truncated: false }),
    taskRoute: (request) =>
      request.action === "session.stop"
        ? { aborted: true, tasks: [{ ...helper, status: "stopped" }], shells: 0, excluded: 0, skipped: 0 }
        : undefined,
  })
  // After the fixture's own settings, which it would otherwise write over the switch.
  await seedSignature(page, { settings: { general: { newLayoutDesigns: true } } })
  await app.open()
  await expect(page.locator("html")).toHaveAttribute("data-shell", "signature")
  await expect(page.getByRole("button", { name: "Choose what to stop", exact: true })).toBeVisible()
  await submitButton(page).click()
  // As the engine does: the turn is over, only the helper goes on.
  turn.type = "idle"
  await app.send("session.status", { sessionID: rootID, status: { type: "idle" } })
  const notice = toast(page, "Main turn stopped. 1 helper is still working.")
  await expect(notice).toBeVisible()
  await expect(submitButton(page)).toBeDisabled()
  return notice
}

test("Stop them too on the Stop notice gives the keyboard to the message box", async ({ page }) => {
  const notice = await stopped(page)
  await notice.getByRole("button", { name: "Stop them too", exact: true }).focus()
  await page.keyboard.press("Enter")
  await expect(notice).toHaveCount(0)
  await expect(composer(page)).toBeFocused()
})

// Closing any notice gives the keyboard back to where it was, and only then to the message box.
test("Dismiss on the Stop notice gives the keyboard back to where it was", async ({ page }) => {
  const notice = await stopped(page)
  // Not Stop itself: it is turned off now, and a browser takes the focus from such a button when it draws next.
  const model = page.locator('[data-chip="model"]').filter({ visible: true }).first()
  await model.focus()
  await notice.getByRole("button", { name: "Dismiss", exact: true }).focus()
  await page.keyboard.press("Enter")
  await expect(notice).toHaveCount(0)
  await expect(model).toBeFocused()
})

test("Dismiss on the Stop notice, with the keyboard nowhere, gives it to the message box", async ({ page }) => {
  const notice = await stopped(page)
  await submitButton(page).blur()
  await notice.getByRole("button", { name: "Dismiss", exact: true }).focus()
  await page.keyboard.press("Enter")
  await expect(notice).toHaveCount(0)
  await expect(composer(page)).toBeFocused()
})

for (const reducedMotion of ["no-preference", "reduce"] as const)
  test(`Show tasks on the Stop notice gives the keyboard to the Tasks pane (motion: ${reducedMotion})`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion })
    const notice = await stopped(page)
    // From the message box, as a person comes: the notice would give the keyboard back to it.
    await composer(page).focus()
    await notice.getByRole("button", { name: "Show tasks", exact: true }).focus()
    await page.keyboard.press("Enter")
    await expect(notice).toHaveCount(0)
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.closest("#vector-bg-tasks") !== null))
      .toBe(true)
  })
