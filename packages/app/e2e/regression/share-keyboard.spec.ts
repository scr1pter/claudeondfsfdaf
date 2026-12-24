import { expect, test } from "../utils/test"
import { composer, rootID, setup } from "../utils/multiagent"

// Today's Share dialog. The new design's has its own (e2e/signature/session-dialogs.spec.ts).
test.use({ design: "old" })

test("the Share dialog keeps the keyboard while it refreshes, and hands it back when it closes", async ({ page }) => {
  const app = await setup(page)
  await page.route(new RegExp(`/session/${rootID}/share/preview(?:\\?|$)`), (route) =>
    route.fulfill({
      json: {
        version: 1,
        engine: "v2",
        title: "Port the parser",
        messages: [{ id: "msg_a", role: "user", createdAt: 1, parts: [{ type: "text", text: "Port the parser." }] }],
      },
    }),
  )
  await app.open()
  const share = page.getByRole("dialog", { name: "Share session publicly" })
  const refresh = share.getByRole("button", { name: "Refresh included transcript" })
  const options = page.getByRole("button", { name: "More options", exact: true }).last()
  const pick = async () => {
    await options.click()
    await page.getByRole("menuitem", { name: "Share publicly…", exact: true }).click()
    await expect(refresh).toBeEnabled()
  }

  await pick()
  await refresh.focus()
  await page.keyboard.press("Enter")
  await expect(share.getByText("Preparing the full visible transcript…")).toHaveCount(0)
  await expect(refresh).toBeFocused()
  await share.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(share).toHaveCount(0)
  await expect(options).toBeFocused()

  await pick()
  await share.getByRole("button", { name: "Close", exact: true }).click()
  await expect(share).toHaveCount(0)
  await expect(options).toBeFocused()

  // Asked for in the message box, the keyboard goes back there.
  const box = composer(page)
  await box.click()
  await page.keyboard.type("/share")
  await expect(page.locator('[data-slash-id="session.share"]')).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(refresh).toBeEnabled()
  await page.keyboard.press("Escape")
  await expect(share).toHaveCount(0)
  await expect(box).toBeFocused()
})
