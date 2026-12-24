import { expect, test, type Page } from "../utils/test"
import { child, composer, setup, submitButton, task, toast, userMessage, rootID } from "../utils/multiagent"
import { seedSignature } from "./flag"

// The notice after a Stop that left helpers working takes itself away when a button on it is used: by keyboard, the
// focus must go to what took over, not to nothing.

const helperID = "ses_helper_search"
const helper = task({ id: helperID, title: "Search the parser tests", status: "running", background: true })

async function stopped(page: Page) {
  const app = await setup(page, {
    capabilities: { backgroundSubagents: true, sessionStop: true, taskResume: true },
    sessions: [child(helperID, "Search the parser tests (@general subagent)")],
    status: { [rootID]: { type: "busy" }, [helperID]: { type: "busy" } },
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
  const notice = toast(page, "Main turn stopped. 1 helper is still working.")
  await expect(notice).toBeVisible()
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
  await expect(submitButton(page)).toBeFocused()
  await notice.getByRole("button", { name: "Dismiss", exact: true }).focus()
  await page.keyboard.press("Enter")
  await expect(notice).toHaveCount(0)
  await expect(submitButton(page)).toBeFocused()
})

test("Dismiss on the Stop notice, with the keyboard nowhere, gives it to the message box", async ({ page }) => {
  const notice = await stopped(page)
  await submitButton(page).blur()
  await notice.getByRole("button", { name: "Dismiss", exact: true }).focus()
  await page.keyboard.press("Enter")
  await expect(notice).toHaveCount(0)
  await expect(composer(page)).toBeFocused()
})

test("Show tasks on the Stop notice gives the keyboard to the Tasks pane", async ({ page }) => {
  const notice = await stopped(page)
  await notice.getByRole("button", { name: "Show tasks", exact: true }).focus()
  await page.keyboard.press("Enter")
  await expect(notice).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest("#vector-bg-tasks") !== null)).toBe(true)
})
