import { expect, openHome, test } from "../helpers"

test.use({ firstRun: "show" })

// A fresh install whose only provider is the scripted model: the checklist counts the model step done.
test("the first-run checklist says the model is connected", async ({ page }) => {
  await openHome(page)
  await expect(page.getByRole("heading", { name: "1 of 3 first steps" })).toBeVisible()
  await expect(page.getByText("Connect a model", { exact: true })).toBeVisible()
  await expect(
    page.getByText("Connected. Run the safe first task below to see the model answer end to end.", { exact: true }),
  ).toBeVisible()
  await expect(page.getByText("Create or open a repository", { exact: true })).toBeVisible()
})
