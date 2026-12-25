import { expect, test, type Page } from "../utils/test"
import { child, composer, directory, posts, rootID, rootTitle, session, sessionHref, setup } from "../utils/multiagent"
import { expectSessionTitle } from "../utils/waits"

// The bar under a terminal whose last command failed, here for the session it is pressed in. What it attaches, and when
// it shows, is in the acceptance suite, with a real shell.

const ptyID = "pty_failure"
const childID = "ses_failure_child"
const nextID = "ses_failure_next"
const failure = { id: 1, command: "npm test", cwd: directory, exitCode: 1 }

/** The app over an engine with one terminal, whose report of the failed command waits for `held`. */
async function engine(page: Page, held?: Promise<void>) {
  const app = await setup(page, {
    sessions: [child(childID, "Check the tests"), session(nextID, "Update the changelog")],
  })
  const terminal = { id: ptyID, title: "Terminal 1", command: "bash", args: [], cwd: directory, status: "running" }
  const asked: string[] = []
  await page.route(/\/pty(?:\/pty_failure(?:\/(?:failure|connect-token))?)?(?:\?|$)/, async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    asked.push(`${request.method()} ${path}`)
    if (path.endsWith("/failure")) await held
    const list = path === "/pty" && request.method() === "GET"
    return route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: list
        ? []
        : path.endsWith("/failure")
          ? { ...failure, output: "1 test failed", truncated: false }
          : path.endsWith("/connect-token")
            ? { ticket: "e2e-ticket" }
            : terminal,
    })
  })
  await page.routeWebSocket(/\/pty\/pty_failure\/connect/, () => undefined)
  const bar = page.locator("#terminal-panel").getByRole("group", { name: "Failed command" })
  return {
    app,
    asked,
    bar,
    async fail() {
      await page.keyboard.press("Control+Backquote")
      await expect(page.locator('[data-component="terminal"]')).toBeVisible()
      await app.send("pty.updated", { info: { ...terminal, failure } })
      await expect(bar).toContainText("npm test")
    },
  }
}

test("a helper's session has no message box, so its bar offers no Send to agent", async ({ page }) => {
  const { app, asked, bar, fail } = await engine(page)
  await app.open(childID, "Check the tests")
  await fail()
  await expect(bar.getByRole("button", { name: "Send to agent" })).toHaveCount(0)
  await page.keyboard.press("Control+Shift+Y")
  await bar.getByRole("button", { name: "Dismiss" }).click()
  await expect(bar).toHaveCount(0)
  expect(asked).not.toContain(`GET /pty/${ptyID}/failure`)
})

const go = (page: Page, sessionID: string) =>
  page.evaluate((next) => {
    history.pushState({}, "", next)
    dispatchEvent(new PopStateEvent("popstate"))
  }, sessionHref(sessionID))

test("a report that comes while the person is elsewhere makes its own box a message box, so nothing runs", async ({
  page,
}) => {
  const held = Promise.withResolvers<void>()
  const { app, asked, bar, fail } = await engine(page, held.promise)
  await app.open()
  await composer(page).click()
  await page.keyboard.type("!git status")
  await fail()
  await bar.getByRole("button", { name: "Send to agent" }).click()
  await expect.poll(() => asked).toContain(`GET /pty/${ptyID}/failure`)
  await go(page, nextID)
  await expectSessionTitle(page, "Update the changelog")
  held.resolve()
  await expect(bar).toHaveCount(0)

  await go(page, rootID)
  await expectSessionTitle(page, rootTitle)
  await expect(composer(page)).toHaveText("git status")
  await composer(page).press("Enter")
  await expect.poll(() => posts(app.capture.session, `/session/${rootID}/prompt_async`)).toHaveLength(1)
  expect(JSON.stringify(posts(app.capture.session, /prompt_async$/)[0]!.body)).toContain("git status")
  expect(posts(app.capture.session, /shell$/)).toEqual([])
})

test("a report that comes after another session was opened leaves that one's terminal command alone", async ({
  page,
}) => {
  const held = Promise.withResolvers<void>()
  const { app, asked, bar, fail } = await engine(page, held.promise)
  await app.open()
  await fail()
  await bar.getByRole("button", { name: "Send to agent" }).click()
  await expect.poll(() => asked).toContain(`GET /pty/${ptyID}/failure`)

  await go(page, nextID)
  await expectSessionTitle(page, "Update the changelog")
  await composer(page).click()
  await page.keyboard.type("!git status")
  held.resolve()
  await expect(bar).toHaveCount(0)

  await composer(page).press("Enter")
  await expect.poll(() => posts(app.capture.session, `/session/${nextID}/shell`)).toHaveLength(1)
  expect(posts(app.capture.session, /prompt_async$/)).toEqual([])
})
