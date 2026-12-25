import { expect, test } from "../utils/test"
import { openSettings } from "../utils/app"
import { mockVectorServer } from "../utils/mock-server"

// Today's full-screen Settings; the new design's has e2e/signature/settings.spec.ts.
test.use({ design: "old" })

const directory = "C:/Vector/SettingsFocus"

test("today's Settings opens with the focus on the section it shows, not in its search field", async ({ page }) => {
  await mockVectorServer(page, {
    directory,
    project: { id: "project-settings-focus", worktree: directory, vcs: "git", name: "Settings focus" },
    provider: { all: [], connected: [], default: {} },
    sessions: [],
    pageMessages: () => ({ items: [] }),
  })
  await page.addInitScript(() =>
    localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true })),
  )
  await page.goto("/")
  const settings = await openSettings(page)
  await expect(settings.getByRole("tab", { name: "General", exact: true })).toBeFocused()
  // The arrows move between the sections at once, and the search field keeps the focus it is given.
  await page.keyboard.press("ArrowDown")
  await expect(settings.locator(".settings-v2-nav-groups").getByRole("tab", { selected: true })).toBeFocused()
  await expect(settings.getByRole("tab", { name: "General", exact: true })).not.toBeFocused()
  const search = settings.getByRole("searchbox", { name: "Search settings" })
  await search.click()
  await page.keyboard.type("memory")
  await expect(search).toBeFocused()
  await expect(search).toHaveValue("memory")
})
