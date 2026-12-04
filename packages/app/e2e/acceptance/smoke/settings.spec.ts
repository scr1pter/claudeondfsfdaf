import { expect, openProject, openSettings, test } from "../helpers"

// With a project open, so the repository-scoped tabs (Memory, Repository trust) have one to show. The fixture fails the
// test on any uncaught page error.
test("every Settings tab opens without a page error", async ({ page }) => {
  await openProject(page)
  const settings = await openSettings(page)
  const names = await settings.getByRole("tab").filter({ visible: true }).allInnerTexts()
  expect(names).toEqual(expect.arrayContaining(["General", "Providers & keys", "Default models", "Updates & about"]))
  for (const name of names) {
    await settings.getByRole("tab", { name, exact: true }).click()
    await expect(settings.getByRole("tabpanel", { name })).toBeVisible()
  }
  await expect(settings).toBeVisible()
  await expect(page.getByRole("heading", { name: "Something went wrong" })).toHaveCount(0)
})
