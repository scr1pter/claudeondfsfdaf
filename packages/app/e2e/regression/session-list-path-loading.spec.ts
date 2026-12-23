import { expect, test } from "../utils/test"
import { fixture, pageMessages } from "../smoke/session-timeline.fixture"
import { mockVectorServer } from "../utils/mock-server"
import { expectAppVisible } from "../utils/waits"

test("shows loaded sessions before the directory path request resolves", async ({ page }) => {
  await mockVectorServer(page, {
    sessions: fixture.sessions,
    provider: fixture.provider,
    directory: fixture.directory,
    project: fixture.project,
    pageMessages,
  })

  let releasePath!: () => void
  const pathBlocked = new Promise<void>((resolve) => {
    releasePath = resolve
  })
  const asked = { path: false, answered: false }
  await page.route("**/path?*", async (route) => {
    if (!new URL(route.request().url()).searchParams.has("directory")) return route.fallback()
    asked.path = true
    await pathBlocked
    asked.answered = true
    return route.fallback()
  })

  await page.addInitScript((directory) => {
    localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
    localStorage.setItem(
      "vector.global.dat:server",
      JSON.stringify({
        projects: { local: [{ worktree: directory, expanded: true }] },
        lastProject: { local: directory },
      }),
    )
  }, fixture.directory)

  await page.goto("/")
  try {
    const session = page.getByText(fixture.expected.sourceTitle).first()
    // The new design folds a repository's older sessions into one row, which counts the ones that are loaded.
    const folded = page.getByRole("navigation", { name: "Vector sidebar" }).getByRole("button", {
      name: `Show ${fixture.sessions.length} sessions`,
      exact: true,
    })
    await expectAppVisible(session.or(folded).first())
    if (await folded.isVisible()) await folded.click()
    await expectAppVisible(session)
    expect(asked).toEqual({ path: true, answered: false })
  } finally {
    releasePath()
  }
})
