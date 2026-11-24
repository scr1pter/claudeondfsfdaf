import { expect, test, type Page } from "@playwright/test"

// v2 item hosted-erase-rebuild-ui. The phone app's real Cloud computer page (e2e/fixtures/hosted-kept-files.jsx) on its
// real API helper, against answers this spec gives for /api/hosted/* (nothing reaches vectordev.ai):
//
// - an ended plan's kept disks (H1c): "Your cloud computer's files" with "Download your files", which asks first, then
//   starts the computer once, and "Open the download" once the files are packed;
// - a computer below the image floor (H2a): the rebuild line, "Delete this computer" confirmed first, vectordev.ai's
//   own words for a refusal, and the erase request.

const fixture = "/e2e/fixtures/hosted-kept-files.html"
const NOW = Date.now()
const DAY = 86_400_000
const DOWNLOAD = `hs_${"d".repeat(26)}`
const LINK = `https://vectordev.ai/api/hosted/sessions/${DOWNLOAD}/download?t=fixture-link`
const REBUILD_LINE =
  "This computer needs to be rebuilt before it can run a job. Delete it to rebuild it; its files are deleted."
const ERASE_CONFIRM = "Delete this computer? Its disk and files are deleted. This cannot be undone."

type Seen = { method: string; path: string; body?: unknown; authorization?: string }
type Answer = { status?: number; json: unknown }

/** Answers the page's /api/hosted/* requests and keeps what it was asked. */
async function hostedApi(page: Page, answer: (seen: Seen) => Answer) {
  const seen: Seen[] = []
  await page.route("**/api/hosted/**", async (route) => {
    const request = route.request()
    const authorization = request.headers().authorization
    const item: Seen = {
      method: request.method(),
      path: new URL(request.url()).pathname,
      ...(request.postData() ? { body: request.postDataJSON() } : {}),
      ...(authorization ? { authorization } : {}),
    }
    seen.push(item)
    const { status = 200, json } = answer(item)
    await route.fulfill({ status, json })
  })
  return seen
}

const posts = (seen: Seen[]) => seen.filter((item) => item.method === "POST")

const downloadSession = (patch: Record<string, unknown> = {}) => ({
  id: DOWNLOAD,
  state: "starting",
  computer: 1,
  size: "standard",
  source: "phone",
  createdAt: NOW,
  deadline: NOW + 3_600_000,
  mode: "download",
  download: { requestedAt: NOW },
  ...patch,
})

test("an ended plan's kept files: Download your files asks first, starts once, then Open the download", async ({ page }) => {
  let started = false
  const seen = await hostedApi(page, (item) => {
    if (item.method === "GET" && item.path === "/api/hosted/status") {
      const packed = downloadSession({
        state: "ended",
        reason: "finished",
        endedAt: NOW + 60_000,
        download: { requestedAt: NOW, readyAt: NOW + 60_000 },
      })
      return {
        json: {
          available: true,
          access: "stop",
          onHold: false,
          sessions: [],
          kept: {
            state: "open",
            until: NOW + 14.5 * DAY,
            disks: [started ? { computer: 1, session: packed } : { computer: 1 }],
          },
        },
      }
    }
    if (item.method === "POST" && item.path === "/api/hosted/sessions") {
      started = true
      return { status: 201, json: { session: downloadSession() } }
    }
    if (item.method === "POST" && item.path === `/api/hosted/sessions/${DOWNLOAD}/download`)
      return { json: { ready: true, url: LINK, expiresAt: NOW + DAY } }
    return { status: 404, json: { error: { code: "NOT_FOUND", message: "Not in this fixture." } } }
  })
  await page.goto(`${fixture}?plan=ended`)

  const card = page.locator('[data-component="phone-kept"]')
  await expect(card).toContainText("Your cloud computer's files")
  await expect(card).toContainText("Kept for download for 14 more days, then deleted.")
  await card.getByRole("button", { name: "Download your files" }).click()
  await expect(card).toContainText("Vector starts the computer once to pack its files for download.")
  // Asking first sends nothing.
  expect(posts(seen)).toEqual([])
  await card.getByRole("button", { name: "Start the computer" }).click()
  await expect(page.getByText("Vector is starting the computer to get its files ready.")).toBeVisible()
  expect(posts(seen)).toEqual([
    {
      method: "POST",
      path: "/api/hosted/sessions",
      body: { mode: "download", computer: 1 },
      authorization: "Bearer fixture-session",
    },
  ])

  // Packed: the status read again offers the download.
  await card.getByRole("button", { name: "Open the download" }).click()
  await expect(card.getByRole("link", { name: "Download the files" })).toHaveAttribute("href", LINK)
  expect(posts(seen).map((item) => item.path)).toEqual([
    "/api/hosted/sessions",
    `/api/hosted/sessions/${DOWNLOAD}/download`,
  ])
  // A plan without the cloud computer never asks for the computers list, so no rebuild shows.
  expect(seen.some((item) => item.path === "/api/hosted/computers")).toBe(false)
  await expect(page.getByText(REBUILD_LINE)).toHaveCount(0)
})

test("a computer to rebuild: the line, Delete this computer confirmed first, the server's words, then the erase", async ({
  page,
}) => {
  let erased = false
  let refusals = 1
  const seen = await hostedApi(page, (item) => {
    if (item.method === "GET" && item.path === "/api/hosted/status")
      return {
        json: {
          available: true,
          access: "start",
          onHold: false,
          plan: { computers: 1, hours: 20, jobMinutes: 240, diskDays: 7, sizes: ["standard"], browser: true },
          hours: { used: 0.25 },
          sessions: [],
        },
      }
    if (item.method === "GET" && item.path === "/api/hosted/computers")
      return {
        json: {
          computers: [{ computer: 1, running: false, included: true, ...(erased ? {} : { rebuild: true }) }],
        },
      }
    if (item.method === "POST" && item.path === "/api/hosted/computers") {
      if (refusals > 0) {
        refusals -= 1
        return {
          status: 409,
          json: {
            error: { code: "HOSTED_SESSION_RUNNING", message: "A session is running on this computer. Stop it first." },
          },
        }
      }
      erased = true
      return { json: { computer: 1, deleted: true } }
    }
    return { status: 404, json: { error: { code: "NOT_FOUND", message: "Not in this fixture." } } }
  })
  await page.goto(`${fixture}?plan=included`)

  const row = page.locator('[data-component="phone-rebuild"]')
  await expect(row).toContainText(REBUILD_LINE)
  await row.getByRole("button", { name: "Delete this computer" }).click()
  await expect(row).toContainText(ERASE_CONFIRM)
  // Cancel sends nothing and takes the question back.
  await row.getByRole("button", { name: "Cancel" }).click()
  await expect(row).not.toContainText(ERASE_CONFIRM)
  expect(posts(seen)).toEqual([])

  // The first try is refused (a session started meanwhile): vectordev.ai's own words, and the line stays.
  await row.getByRole("button", { name: "Delete this computer" }).click()
  await row.getByRole("button", { name: "Delete it" }).click()
  await expect(page.getByText("A session is running on this computer. Stop it first.")).toBeVisible()
  await expect(row).toContainText(REBUILD_LINE)

  await row.getByRole("button", { name: "Delete this computer" }).click()
  await row.getByRole("button", { name: "Delete it" }).click()
  await expect(
    page.getByText("The computer and its files were deleted. Vector makes it again for your next job."),
  ).toBeVisible()
  await expect(page.getByText(REBUILD_LINE)).toHaveCount(0)
  const erase = {
    method: "POST",
    path: "/api/hosted/computers",
    body: { computer: 1, action: "erase" },
    authorization: "Bearer fixture-session",
  }
  expect(posts(seen)).toEqual([erase, erase])
})

test("a computer to rebuild with a session on it: Delete this computer waits", async ({ page }) => {
  const seen = await hostedApi(page, (item) => {
    if (item.method === "GET" && item.path === "/api/hosted/status")
      return {
        json: {
          available: true,
          access: "start",
          onHold: false,
          plan: { computers: 1, hours: 20, jobMinutes: 240, diskDays: 7, sizes: ["standard"], browser: true },
          sessions: [],
        },
      }
    if (item.method === "GET" && item.path === "/api/hosted/computers")
      return { json: { computers: [{ computer: 1, running: true, included: true, rebuild: true }] } }
    return { status: 404, json: { error: { code: "NOT_FOUND", message: "Not in this fixture." } } }
  })
  await page.goto(`${fixture}?plan=included`)
  const row = page.locator('[data-component="phone-rebuild"]')
  await expect(row).toContainText(REBUILD_LINE)
  await expect(row).toContainText("A session is running on it. Stop the session first.")
  await expect(row.getByRole("button", { name: "Delete this computer" })).toBeDisabled()
  expect(posts(seen)).toEqual([])
})
