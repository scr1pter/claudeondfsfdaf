import { settingsAt, settingsRows, signature } from "../../utils/app"
import { engineRequests, expect, openProject, openSettings, settingsTitle, test } from "../helpers"

// Signed out (the run has no Vector account), the engine refuses the Agents tab's Playbooks listing with a 400, "Sign in
// to Vector to see your Playbooks.", which the browser logs as a failed resource and the tab shows as an alert.
const signedOutPlaybooks = "Sign in to Vector to see your Playbooks."
test.use({
  allowedErrors: {
    "signed out, the engine refuses the Playbooks listing":
      /^engine 400: GET \/experimental\/workflow\/playbooks(\?.*)?$/,
    "the browser logs that refusal as a failed resource":
      /^console error: Failed to load resource: .* 400 .*\/experimental\/workflow\/playbooks(\?.*)?\)$/,
  },
})

// With a project open, so the repository-scoped tabs (Memory, Repository trust) have one to show. Besides the checks
// here, the fixtures fail the test on any page error, console error or engine error response.
test("every Settings tab opens and shows its content", async ({ page }) => {
  await openProject(page)
  const engine = engineRequests(page)
  const settings = await openSettings(page)
  const rows = settingsRows(settings)
  // A row of the new design can end with a count, such as Memory's new items.
  const names = await ((await signature(page)) ? rows.locator('[data-slot="label"]') : rows).allInnerTexts()
  expect(names).toEqual(expect.arrayContaining(["General", "Providers & keys", "Default models", "Updates & about"]))
  for (const name of names) {
    const opened = await settingsAt(page, name)
    const place = opened.locator('[data-vxs-settings="content"]')
    const panel = (await place.count()) ? place : opened.getByRole("tabpanel", { name })
    await expect(panel).toBeVisible()
    if (await place.count())
      await expect(panel.getByRole("heading", { level: 1, name: settingsTitle(name), exact: true })).toBeVisible()
    // Settled first, so a failure the engine's answers bring is on screen for the checks below.
    await engine.settled()
    await expect(panel.getByText(/^Loading\b/), `${name} is still loading`).toHaveCount(0)
    const content = panel.getByRole("heading").or(panel.getByText(/\w/)).filter({ visible: true })
    await expect(content.first(), `${name} shows nothing`).toBeVisible()
    await expect(panel, `${name} shows only its name`).not.toHaveText(
      (await place.count()) ? settingsTitle(name) : name,
    )
    const alerts = panel.getByRole("alert").filter({ hasNotText: signedOutPlaybooks })
    await expect(alerts, `${name} shows an alert`).toHaveCount(0)
    // Failure wording, not a bare "Failed", which the Agents tab lists among run states.
    await expect(panel.getByText(/Failed to |Couldn['’]t |Could not /), `${name} reports a failure`).toHaveCount(0)
  }
  await expect(await settingsAt(page)).toBeVisible()
  await expect(page.getByRole("heading", { name: "Something went wrong" })).toHaveCount(0)
})
