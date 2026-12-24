import { expect, openHome, test } from "../helpers"

test.use({ firstRun: "show" })

// A fresh install whose only provider is the scripted model: the model step counts as done. The old design lists the
// steps on Home, the new one on a card over the message box.
test.describe("the old design", () => {
  test.use({ design: "old" })

  test("the first-run checklist says the model is connected", async ({ page }) => {
    await openHome(page)
    await expect(page.getByRole("heading", { name: "1 of 3 first steps" })).toBeVisible()
    await expect(page.getByText("Connect a model", { exact: true })).toBeVisible()
    await expect(
      page.getByText("Connected. Run the safe first task below to see the model answer end to end.", { exact: true }),
    ).toBeVisible()
    await expect(page.getByText("Create or open a repository", { exact: true })).toBeVisible()
  })
})

test.describe("the new design", () => {
  test.use({ design: "new" })

  test("the setup card says the model is connected, and which", async ({ page }) => {
    await openHome(page)
    const card = page.getByRole("region", { name: "Get set up" })
    await expect(card.getByText("1 of 3", { exact: true })).toBeVisible()
    const steps = card.getByRole("list", { name: "Setup steps" }).getByRole("listitem")
    await expect(steps).toHaveText([
      /^Connect a model, done\s*Test Model, on a server you host\.$/,
      /^2\s*Open a repository(?!, done)/,
      /^3\s*Try a safe first task(?!, done)/,
    ])
    await expect(steps.getByRole("button", { name: "Open a folder…", exact: true })).toBeEnabled()
  })
})
