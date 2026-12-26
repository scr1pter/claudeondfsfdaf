// Settings, Vector everywhere (U42B), on a stand-in desktop (fixtures/signature-everywhere.tsx): what shows while no
// plan offers it, what the owner could change, and the jobs. No real account, engine or job.
// Needs a development server. Run: bunx playwright test e2e/signature/settings-everywhere.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { mockVectorServer } from "../utils/mock-server"

const directory = "/vector/fixture"
const job = {
  id: "ses_everywhere_done",
  title: "Fix the flaky import test",
  directory: "/data/everywhere-worktree/fixture/ses_everywhere_done",
  projectID: "fixture",
  time: { created: 1, updated: Date.parse("2026-12-08T10:00:00.000Z") },
  metadata: { "vector.unattended": { by: "everywhere", jid: "vej_0000000000abcdefghjkmn", platform: "slack" } },
}

async function open(page: Page, query = "", saved?: Record<string, unknown>) {
  const creates: unknown[] = []
  await mockVectorServer(page, {
    directory,
    project: { id: "fixture", worktree: directory, vcs: "git", name: "Fixture" },
    provider: { all: [], connected: [], default: {} },
    sessions: [job],
    pageMessages: () => ({ items: [] }),
    globalConfig: {},
  })
  await page.route(/\/experimental\/session(?:\?|$)/, (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: [job] }) : route.fallback(),
  )
  await page.route(/\/experimental\/shell\/unattended(?:\?|$)/, (route) => route.fulfill({ json: { shell: "none" } }))
  await page.route(/\/local(?:\?|$)/, (route) => route.fulfill({ json: { policy: { enabled: false } } }))
  await page.route(/\/session\/status(?:\?|$)/, (route) => route.fulfill({ json: {} }))
  await page.route(/\/session(?:\?|$)/, (route) => {
    const request = route.request()
    if (request.method() !== "POST" || new URL(request.url()).pathname !== "/session") return route.fallback()
    creates.push(request.postDataJSON())
    return route.fulfill({ json: { id: "ses_everywhere_continued" } })
  })
  if (saved)
    await page.addInitScript((everywhere) => {
      if (sessionStorage.getItem("everywhere-fixture")) return
      sessionStorage.setItem("everywhere-fixture", JSON.stringify({ revision: 0, everywhere, locked: [] }))
    }, saved)
  await page.goto(`/e2e/fixtures/signature-everywhere.html${query}`)
  await expect(page.getByRole("heading", { level: 1, name: "Vector everywhere" })).toBeVisible()
  return creates
}
const writes = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { everywhereWrites: { settings: unknown }[] }).everywhereWrites.map((item) => item.settings),
  )

test("while the plan does not offer it, the settings are read-only", async ({ page }) => {
  await open(page)
  await expect(page.getByText("This computer takes no jobs.")).toBeVisible()
  await expect(page.getByText("US dollars per job")).toBeVisible()
  await expect(page.getByRole("switch")).toHaveCount(0)
  await expect(page.getByRole("textbox")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Choose a folder" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Save settings" })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("everywhere-off.png"), fullPage: true })
})

test("a computer that already takes jobs can still stop, with no plan offering it", async ({ page }) => {
  await open(page, "", { enabled: true })
  const take = page.getByRole("switch", { name: "Allow this computer to take jobs" })
  await expect(take).toBeChecked()
  await expect(page.getByText("Needs setup")).toBeVisible()
  await take.press("Space")
  await expect(take).toHaveCount(0)
  expect(await writes(page)).toEqual([{ enabled: false }])
})

test("offered, every setting saves together and survives a reload", async ({ page }) => {
  await open(page, "?offered")
  await page.getByRole("switch", { name: "Allow this computer to take jobs" }).press("Space")
  await expect(page.getByRole("switch", { name: "Allow this computer to take jobs" })).toBeChecked()
  await page.getByRole("spinbutton", { name: "Minutes per job" }).fill("25")
  await page.getByRole("switch", { name: "Wait for my computer" }).press("Space")
  const wait = await page.getByRole("switch", { name: "Wait for my computer" }).isChecked()
  await page.getByRole("button", { name: "Save settings" }).click()
  await expect.poll(async () => (await writes(page)).length).toBe(2)
  expect((await writes(page))[1]).toMatchObject({ enabled: true, minutes: 25, wait_for_computer: wait })
  // The button is on again once the save has its answer.
  await expect(page.getByRole("button", { name: "Save settings" })).toBeEnabled()
  await page.reload()
  await expect(page.getByRole("spinbutton", { name: "Minutes per job" })).toHaveValue("25")
  await expect(page.getByRole("switch", { name: "Wait for my computer" })).toBeChecked({ checked: wait })
})

test("a folder is chosen, allowed and removed", async ({ page }) => {
  await open(page, "?offered")
  await page.getByRole("button", { name: "Choose a folder" }).click()
  const repository = page.getByRole("textbox", { name: "GitHub repository" })
  await repository.fill("acme/wrong")
  await page.getByRole("button", { name: "Cancel" }).click()
  await page.getByRole("button", { name: "Choose a folder" }).click()
  // A cancelled folder's name does not carry over.
  await expect(repository).toHaveValue("")
  await repository.fill("acme/widgets")
  await page.getByRole("button", { name: "Allow this folder" }).click()
  await expect(page.getByText("acme/widgets", { exact: true })).toBeVisible()
  await expect(page.getByText("Not open in Vector.")).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("everywhere-offered.png"), fullPage: true })
  await page.getByRole("button", { name: "Remove acme/widgets" }).click()
  await expect(page.getByText("No folders are listed.")).toBeVisible()
  expect(await writes(page)).toEqual([
    { projects: [{ directory: "/vector/other", repository: "acme/widgets" }] },
    { projects: [] },
  ])
})

test("a finished job opens, or continues in a new session", async ({ page }) => {
  const creates = await open(page)
  await page.getByRole("button", { name: `Continue in a new session on this branch: ${job.title}` }).click()
  await expect(page.getByLabel("Fixture route")).toHaveText(/\/session\/ses_everywhere_continued$/)
  expect(creates).toEqual([{ title: `Continue: ${job.title}` }])
})

test("a web build says where these settings are", async ({ page }) => {
  await open(page, "?web")
  await expect(page.getByText("Vector everywhere is part of the Vector desktop app.")).toBeVisible()
  await expect(page.getByRole("switch")).toHaveCount(0)
})

// Audit 4: 142. A save reads the preferences again; the page stays, and so does the focus.
test("saving keeps the page and the focus", async ({ page }) => {
  await open(page, "?offered")
  const take = page.getByRole("switch", { name: "Allow this computer to take jobs" })
  await take.press("Space")
  await expect(take).toBeChecked()
  await expect(take).toBeFocused()
})
