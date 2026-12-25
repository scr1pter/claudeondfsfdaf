import type { Locator, Page } from "@playwright/test"
import { signature } from "../../utils/app"
import { composer, expect, newProject, newSession, openProject, sendPrompt, test, waitForReply } from "../helpers"
import { engineJSON, openSessionID, reviewTranscript, shareDialog } from "./support"

// Feature 13: public sharing. "/share" opens "Share session publicly", which prepares the transcript a public copy would
// hold for the user to read, and publishes only once they say they reviewed it. Publishing goes to the Vector service
// (a fixed https://vectordev.ai address, under the user's Vector account), which no test may reach: signed out, as
// here, the engine refuses before any request leaves, so publishing, the public viewer and unsharing are not driven.

test.use({
  allowedErrors: {
    "signed out, the engine refuses to publish": /^engine 4\d\d: POST \/session\/ses_[^/?]+\/share(\?.*)?$/,
    "the browser logs that refusal as a failed resource":
      /^console error: Failed to load resource: .* 4\d\d .*\/session\/ses_[^/?]+\/share(\?.*)?\)$/,
  },
})

type Session = { id: string; share?: unknown }
type Archive = { title: string; messages: unknown[] }

test("the share dialog shows what would be public and publishes only after the review is acknowledged", async ({
  page,
  model,
}) => {
  const project = await newProject("share")
  await model.text("The deploy script lives in scripts/deploy.sh.")
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, "Find where the deploy script lives")
  await waitForReply(page, "The deploy script lives in scripts/deploy.sh.")
  const sessionID = await openSessionID(page)

  await composer(page).click()
  await page.keyboard.type("/share")
  await page.locator('[data-slash-id="session.share"]').click()
  const dialog = shareDialog(page)
  await expect(page.getByRole("dialog").getByText("Share session publicly", { exact: true })).toBeVisible()

  // A week by default. The new design asks for it before the review, today's dialog after it.
  const redesigned = await signature(page)
  if (redesigned) {
    const expiry = dialog.getByRole("button", { name: /^Public copy expiry/ })
    await expect(expiry).toHaveText("7 days")
    await expiry.click()
    await page.getByRole("menuitemradio", { name: "30 days", exact: true }).click()
    await expect(expiry).toHaveText("30 days")
  }

  // The transcript a public copy would hold, for the user to read first.
  await reviewTranscript(dialog)
  const included = dialog.getByLabel("Included transcript")
  await expect(included).toHaveValue(/Find where the deploy script lives/)
  await expect(included).toHaveValue(/The deploy script lives in scripts\/deploy\.sh\./)
  // It is the engine's own preview of the archive.
  const preview = await engineJSON<Archive>(`/session/${sessionID}/share/preview`, project)
  expect(JSON.stringify(preview.messages)).toContain("The deploy script lives in scripts/deploy.sh.")

  // Automatic sharing needs future updates first.
  if (!redesigned) {
    const expiry = dialog.getByLabel("Public copy expiry")
    await expect(expiry).toHaveValue("7")
    await expiry.selectOption("30")
    await expect(expiry).toHaveValue("30")
  }
  const automatic = dialog.getByRole("checkbox", { name: /Also allow automatic public sharing/ })
  await expect(automatic).toBeDisabled()
  await dialog.getByText("Include future updates to this conversation until expiry", { exact: true }).click()
  await expect(automatic).toBeEnabled()
  await dialog.getByText("Include future updates to this conversation until expiry", { exact: true }).click()
  await expect(automatic).toBeDisabled()

  // Publishing waits for the user's acknowledgement.
  const publish = dialog.getByRole("button", { name: /^(Publish|Create) public copy$/ })
  await expect(publish).toBeDisabled()
  await dialog.getByText("I have reviewed the included content and want to make it public", { exact: true }).click()
  await expect(publish).toBeEnabled()
  const refused = page.waitForResponse(
    (response) => response.request().method() === "POST" && /\/session\/ses_[^/]+\/share(\?|$)/.test(response.url()),
  )
  await publish.click()

  // Signed out, the engine refuses before anything leaves, and the dialog says to sign in.
  const response = await refused
  const body = await response.text()
  console.log(`share refusal: ${response.status()} ${body}`)
  expect(response.status()).toBeGreaterThanOrEqual(400)
  expect(body).toContain("SIGN_IN_REQUIRED")
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(/^Sign in to your Vector account/)
  const session = await engineJSON<Session>(`/session/${sessionID}`, project)
  expect(session.share).toBeUndefined()
  // The review is a step of its own in the new design, and Back leads out of it.
  if (redesigned) await dialog.getByRole("button", { name: "Back", exact: true }).click()
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(dialog).toBeHidden()
})

test("signed out, publishing shows the dialog's own sign-in guidance", async ({ page, model }) => {
  const project = await newProject("share-guidance")
  await model.text("The build script lives in scripts/build.sh.")
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, "Find where the build script lives")
  await waitForReply(page, "The build script lives in scripts/build.sh.")
  await composer(page).click()
  await page.keyboard.type("/share")
  await page.locator('[data-slash-id="session.share"]').click()
  const dialog = shareDialog(page)
  // The preview is ready, the review acknowledged, and the engine refused: only the wording is left to check.
  await reviewTranscript(dialog)
  await dialog.getByText("I have reviewed the included content and want to make it public", { exact: true }).click()
  const publish = dialog.getByRole("button", { name: /^(Publish|Create) public copy$/ })
  await expect(publish).toBeEnabled()
  await publish.click()
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(/^Sign in to your Vector account/)
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(
    "Sign in to your Vector account, then review and publish again.",
  )
})
