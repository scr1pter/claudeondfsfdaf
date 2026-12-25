// Forking a session (audit 254): the fork opens on the session's own server, whichever one the window is on, and never
// pulls back someone who went on while the server answered. Both servers are fakes.
// Run: bunx playwright test e2e/signature/fork-server.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"
import { seedSignature } from "./flag"

const directory = "/work/vector"
const remote = "http://127.0.0.1:4197"
const project = { id: "project-same-path", worktree: directory, vcs: "git", time: { created: 1, updated: 1 } }
const text = "Say which file the crash comes from"
const session = (id: string, title: string) => ({
  id,
  title,
  directory,
  projectID: project.id,
  version: "1",
  time: { created: 1, updated: 1 },
})
const asked = (sessionID: string) => ({
  info: {
    id: `msg_${sessionID}`,
    sessionID,
    role: "user",
    time: { created: 1 },
    agent: "build",
    model: { providerID: "vector-plan", modelID: "vector/codium-auto" },
  },
  parts: [{ id: `prt_${sessionID}`, sessionID, messageID: `msg_${sessionID}`, type: "text", text }],
})
const at = (id: string) => `/server/${base64Encode(remote)}/session/${id}`
const box = (page: Page) => page.locator('[data-component="prompt-input"]')

/** On a session of the other server, with its fork asked for and not answered yet. */
async function forking(page: Page, on: boolean) {
  const config = {
    directory,
    project,
    provider: { all: [], connected: [], default: {} },
    agents: [{ name: "build", mode: "primary", permission: [], options: {} }],
    baseURL: test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
  }
  await mockVectorServer(page, {
    ...config,
    serverPort: process.env.PLAYWRIGHT_SERVER_PORT ?? "4096",
    sessions: [session("ses_here", "Session here")],
    pageMessages: () => ({ items: [] }),
  })
  await mockVectorServer(page, {
    ...config,
    serverPort: "4197",
    sessions: [
      session("ses_there", "Session there"),
      session("ses_next", "Session next to it"),
      session("ses_fork", "Session there (fork #1)"),
    ],
    pageMessages: (id) => ({ items: id === "ses_there" ? [asked(id)] : [] }),
  })
  const answer = Promise.withResolvers<void>()
  await page.route(/\/session\/ses_there\/fork(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    await answer.promise
    return route.fulfill({
      headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
      json: session("ses_fork", "Session there (fork #1)"),
    })
  })
  await page.setViewportSize({ width: 1360, height: 860 })
  await seedSignature(page, {
    on,
    storage: {
      "vector.onboarding.v1": JSON.stringify({ tour: true, dismissed: true }),
      "vector.global.dat:server": JSON.stringify({
        list: [{ type: "http", displayName: "build-box", http: { url: remote } }],
        projects: {
          local: [{ worktree: directory, expanded: true }],
          [remote]: [{ worktree: directory, expanded: true }],
        },
        lastProject: { local: directory, [remote]: directory },
      }),
    },
  })
  await page.goto(at("ses_there"))
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.getByText(text).first()).toBeVisible()
  await box(page).click()
  await page.keyboard.type("/fork")
  await expect(page.locator('[data-slash-id="session.fork"], [data-command="session.fork"]').first()).toBeVisible()
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  const sent = page.waitForRequest((request) => request.method() === "POST" && request.url().includes("/fork"))
  if (on) await dialog.getByRole("button", { name: "Fork", exact: true }).click()
  if (!on) await dialog.getByText(text).click()
  await sent
  return { dialog, answer: answer.resolve }
}

for (const design of [
  { name: "the new design", on: true },
  { name: "the old design", on: false },
]) {
  test(`${design.name}: the fork opens on the session's own server, with the message in its box`, async ({ page }) => {
    const fork = await forking(page, design.on)
    fork.answer()
    await expect(page).toHaveURL(new RegExp(`${at("ses_fork")}$`))
    await expect(fork.dialog).toHaveCount(0)
    await expect(box(page)).toHaveText(text)
  })

  test(`${design.name}: whoever went on while the server answered stays there`, async ({ page }) => {
    const fork = await forking(page, design.on)
    await page.keyboard.press("Escape")
    await expect(fork.dialog).toHaveCount(0)
    await page.evaluate((href) => {
      history.pushState(null, "", href)
      dispatchEvent(new PopStateEvent("popstate"))
    }, at("ses_next"))
    await expect(page).toHaveURL(new RegExp(`${at("ses_next")}$`))
    await expect(page.getByText(text)).toHaveCount(0)
    const answered = page.waitForResponse(/\/session\/ses_there\/fork/)
    fork.answer()
    await answered
    await page.waitForTimeout(500)
    await expect(page).toHaveURL(new RegExp(`${at("ses_next")}$`))
    // The message waits in the fork's box.
    await page.goto(at("ses_fork"))
    await expect(box(page)).toHaveText(text)
  })
}
