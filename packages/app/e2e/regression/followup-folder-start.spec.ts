// A queued message of a conversation that is not open waits until its folder is read. One failed request of that start
// kept it for as long as the window was open, whatever the request was about.
import { followups } from "../utils/app"
import { expect, test, type Page } from "../utils/test"
import { composer, posts, rootID, setup, submitButton, type Status } from "../utils/multiagent"
import { seedSignature } from "../signature/flag"

const NEEDED = ["/session/status", "/permission", "/question", "/agent", "/config"]
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }

type Answer = "fails" | "never answers"

/**
 * Queues a message while Vector works, then opens a new window at Home once that run has ended. There, `refuse` says of
 * each request, counted by its path, whether it goes wrong.
 */
async function reopen(
  page: Page,
  input: { on: boolean; text: string; refuse: (path: string, nth: number) => Answer | undefined },
) {
  const status: Status = { [rootID]: { type: "busy" } }
  const app = await setup(page, { status: () => status })
  await seedSignature(page, { on: input.on, settings: { general: { newLayoutDesigns: true, followup: "queue" } } })
  await app.open()
  await expect(submitButton(page)).toHaveAttribute("aria-label", "Stop")
  await composer(page).click()
  await page.keyboard.type(input.text)
  await submitButton(page).click()
  await expect(followups(page)).toContainText(input.text)

  await page.goto("about:blank")
  status[rootID] = { type: "idle" }
  const asked = new Map<string, number>()
  await page.route(
    (url) => url.port === "4096" && [...NEEDED, "/vcs", "/project/current", "/command"].includes(url.pathname),
    (route) => {
      const path = new URL(route.request().url()).pathname
      if (route.request().method() !== "GET") return route.fallback()
      const nth = (asked.get(path) ?? 0) + 1
      asked.set(path, nth)
      const answer = input.refuse(path, nth)
      if (answer === "never answers") return
      if (answer === "fails") return route.fulfill({ status: 500, json: { name: "UnknownError" }, headers: cors })
      if (path === "/command")
        return route.fulfill({ json: [{ name: "tidy", template: "", hints: [] }], headers: cors })
      return route.fallback()
    },
  )
  await page.goto("/")
  return {
    status,
    asked: (path: string) => asked.get(path) ?? 0,
    sent: () => posts(app.capture.session, `/session/${rootID}/prompt_async`).length,
    commands: () => posts(app.capture.session, `/session/${rootID}/command`).length,
  }
}

for (const on of [true, false]) {
  const design = on ? "Signature" : "the older design"

  test(`${design}: a queued message does not wait for the branch, the project and the commands`, async ({ page }) => {
    const refuse = (path: string) => (NEEDED.includes(path) ? undefined : ("fails" as const))
    const home = await reopen(page, { on, text: "And what now", refuse })
    await expect.poll(home.sent).toBe(1)
  })

  for (const answer of ["fails", "never answers"] as const)
    test(`${design}: what a queued message needs is asked for again when the first request ${answer}`, async ({
      page,
    }) => {
      const refuse = (path: string, nth: number) => (NEEDED.includes(path) && nth === 1 ? answer : undefined)
      const home = await reopen(page, { on, text: "And what now", refuse })
      await expect.poll(home.sent, { timeout: 20_000 }).toBe(1)
    })

  for (const path of ["/session/status", "/permission", "/question"])
    test(`${design}: a queued message stays while ${path} is not known`, async ({ page }) => {
      const known = { yet: false }
      const refuse = (asked: string) => (asked === path && !known.yet ? ("fails" as const) : undefined)
      const home = await reopen(page, { on, text: "And what now", refuse })
      await expect.poll(() => home.asked(path)).toBeGreaterThan(1)
      // Everything else was read long ago.
      await page.waitForTimeout(1500)
      expect(home.sent()).toBe(0)
      known.yet = true
      await expect.poll(home.sent, { timeout: 20_000 }).toBe(1)
    })
}

test("a queued message stays when the status, read at last, says that Vector works", async ({ page }) => {
  const refuse = (path: string, nth: number) =>
    path === "/session/status" && nth === 1 ? ("fails" as const) : undefined
  const home = await reopen(page, { on: true, text: "And what now", refuse })
  home.status[rootID] = { type: "busy" }
  await expect.poll(() => home.asked("/session/status")).toBeGreaterThan(1)
  await page.waitForTimeout(2000)
  expect(home.sent()).toBe(0)
})

test("a queued command waits for the names of the commands, and never goes out as words", async ({ page }) => {
  const known = { yet: false }
  const refuse = (path: string) => (path === "/command" && !known.yet ? ("fails" as const) : undefined)
  const home = await reopen(page, { on: true, text: "/tidy the docs", refuse })
  await expect.poll(() => home.asked("/command")).toBeGreaterThan(1)
  expect([home.sent(), home.commands()]).toEqual([0, 0])
  known.yet = true
  await expect.poll(home.commands, { timeout: 20_000 }).toBe(1)
  expect(home.sent()).toBe(0)
})
