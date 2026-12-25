import { expect, test, type Page } from "../utils/test"
import { signature } from "../utils/app"
import { fixture } from "../performance/timeline/session-timeline-stress.fixture"
import {
  installStressTasks,
  installTimelineSettings,
  mockStressTimeline,
  stressDraftHref,
} from "../performance/timeline/timeline-test-helpers"

type TrustStatus = { trusted: boolean; ignored: boolean; settings: boolean; approvable?: boolean }

const ignoredSettings = { trusted: false, ignored: true, settings: true }

// The engine's trust API, held in the test so a reload sees what the last approval left behind.
async function mockTrust(page: Page, initial: TrustStatus) {
  const state = { status: { workspace: fixture.directory, ...initial }, reads: 0, approvals: 0 }
  await page.route(
    (url) => url.pathname === "/config/trust",
    (route) => {
      if (route.request().method() !== "POST") {
        state.reads += 1
        return route.fulfill({ json: state.status })
      }
      state.approvals += 1
      state.status = { ...state.status, trusted: true, ignored: false }
      return route.fulfill({ json: state.status })
    },
  )
  return state
}

async function openDraft(page: Page, initial: TrustStatus) {
  await mockStressTimeline(page)
  await installTimelineSettings(page)
  await installStressTasks(page, { draftID: "draft_project_trust" })
  const trust = await mockTrust(page, initial)
  await page.goto(stressDraftHref("draft_project_trust"))
  return trust
}

function storedAnswers(page: Page) {
  return page.evaluate(() => localStorage.getItem("vector.global.dat:project-trust") ?? "")
}

// Absence needs a settled page: the status has been read and the app had a moment to act on it.
async function expectNoTrustDialog(page: Page, trust: { reads: number }, after: number) {
  await expect.poll(() => trust.reads).toBeGreaterThan(after)
  await page.waitForTimeout(750)
  await expect(page.getByRole("dialog")).toHaveCount(0)
}

test("asks once to trust a repository with its own settings and remembers Not now", async ({ page }) => {
  const trust = await openDraft(page, ignoredSettings)

  const dialog = page.getByRole("dialog", { name: "Trust this repository?" })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText("Trusting SmokeProject lets Vector load the settings it comes with")
  await expect(page.locator('[data-component="project-trust-notice"]')).toHaveCount(0)

  await dialog.getByRole("button", { name: "Not now" }).click()
  await expect(dialog).toHaveCount(0)
  expect(trust.approvals).toBe(0)
  await expect.poll(() => storedAnswers(page)).toContain("dismissed")

  const reads = trust.reads
  await page.reload()
  await expectNoTrustDialog(page, trust, reads)
  expect(trust.approvals).toBe(0)
})

test("Trust this repository approves through the engine and asks again only after the settings change", async ({
  page,
}) => {
  const trust = await openDraft(page, ignoredSettings)

  const dialog = page.getByRole("dialog", { name: "Trust this repository?" })
  await dialog.getByRole("button", { name: "Trust this repository" }).click()
  await expect(dialog).toHaveCount(0)
  expect(trust.approvals).toBe(1)
  await expect.poll(() => storedAnswers(page)).toContain("trusted")

  const reads = trust.reads
  await page.reload()
  await expectNoTrustDialog(page, trust, reads)

  // The engine stops trusting a repository whose settings changed after the approval.
  trust.status = { ...trust.status, ...ignoredSettings }
  await page.reload()
  const changed = page.getByRole("dialog", { name: "Trust this repository's new settings?" })
  await expect(changed).toBeVisible()
  await expect(changed).toContainText("SmokeProject's Vector settings changed after you trusted it")
})

test("never asks about a repository with no Vector settings of its own", async ({ page }) => {
  const trust = await openDraft(page, { trusted: false, ignored: true, settings: false })
  await expectNoTrustDialog(page, trust, 0)
  expect(trust.approvals).toBe(0)
})

test("tells who is not the owner that the owner decides instead of asking a question they cannot answer", async ({
  page,
}) => {
  // The server refuses anybody else's approval, so asking would end in "try again", which never works for them.
  const trust = await openDraft(page, { ...ignoredSettings, approvable: false })
  await expect(page.getByText("Only the owner can trust this repository")).toBeVisible()
  await expect(page.getByText("until the owner of this Vector trusts it")).toBeVisible()
  await expectNoTrustDialog(page, trust, 0)
  expect(trust.approvals).toBe(0)
  expect(await storedAnswers(page)).not.toContain("dismissed")
})

test("the release notes never take the question's answer: it stays, or is asked again", async ({ page }) => {
  // Release notes after an update open on their own. In the old design they replace whatever dialog is showing; the
  // question they replace was never answered, so it must come back once they close. In the new design they wait until
  // it is answered. Nothing may be remembered for it in either.
  await page.addInitScript(() => localStorage.setItem("highlights.v1", JSON.stringify({ version: "0.0.1" })))
  const changelog = { release: () => {} }
  const held = new Promise<void>((resolve) => (changelog.release = resolve))
  await page.route("https://vectordev.ai/changelog.json", async (route) => {
    await held
    await route.fulfill({
      json: {
        releases: [
          {
            tag: "v99.0.0",
            highlights: [{ source: "desktop", title: "Something new", description: "A change worth reading." }],
          },
          { tag: "v0.0.1", highlights: [] },
        ],
      },
    })
  })
  const trust = await openDraft(page, ignoredSettings)

  const question = page.getByRole("dialog", { name: "Trust this repository?" })
  await expect(question).toBeVisible()
  const read = page.waitForResponse("https://vectordev.ai/changelog.json")
  changelog.release()
  const notes = page.getByRole("dialog").filter({ hasText: "Something new" })
  const waits = await signature(page)
  if (waits) {
    await (await read).finished()
    await page.waitForTimeout(1_000)
  }
  if (!waits) {
    await expect(notes).toBeVisible()
    await expect(question).toHaveCount(0)
    await page.keyboard.press("Escape")
  }
  await expect(question).toBeVisible()
  await expect(page.getByRole("dialog")).toHaveCount(1)
  expect(await storedAnswers(page)).not.toContain("dismissed")
  expect(trust.approvals).toBe(0)

  await question.getByRole("button", { name: "Trust this repository" }).click()
  await expect(question).toHaveCount(0)
  expect(trust.approvals).toBe(1)
  if (waits) await expect(notes).toBeVisible()
})

test("an engine reply without a trust status leaves the app working and asks nothing", async ({ page }) => {
  // An older or proxied engine can answer /config/trust with something that is not a status.
  await mockStressTimeline(page)
  await installTimelineSettings(page)
  await installStressTasks(page, { draftID: "draft_project_trust" })
  const trust = { reads: 0 }
  await page.route(
    (url) => url.pathname === "/config/trust",
    (route) => {
      trust.reads += 1
      return route.fulfill({ json: {} })
    },
  )
  await page.goto(stressDraftHref("draft_project_trust"))
  await expectNoTrustDialog(page, trust, 0)
  await expect(page.getByText("Something went wrong")).toHaveCount(0)
})
