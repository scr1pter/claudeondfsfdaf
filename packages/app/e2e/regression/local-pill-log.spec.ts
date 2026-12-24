// The network log and Settings opened from the composer's Vector Local pill, by keyboard, in both designs: closing them
// gives the keyboard back. The Local API is answered from memory (signature-scenarios/settings-local.ts).
import { expect, test } from "@playwright/test"
import { seedSignature } from "../signature/flag"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/settings-local"

for (const on of [true, false])
  test(`${on ? "new" : "old"} design: the network log and Settings give the keyboard back`, async ({ page }) => {
    const setup = scenario()
    await page.setViewportSize({ width: 1360, height: 860 })
    await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
    await seedSignature(page, { on, storage: setup.storage })
    await page.goto(setup.paths.session)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    const pill = page.locator('[data-action="prompt-local-pill"]').filter({ visible: true })
    await pill.press("Enter")
    await page
      .locator('[data-component="local-popover"]')
      .getByRole("button", { name: "What Vector sent" })
      .press("Enter")
    const log = page.getByRole("dialog", { name: "What Vector sent" })
    await expect(log).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(log).toHaveCount(0)
    await expect(pill).toBeFocused()

    await page.keyboard.press("Enter")
    await page.locator('[data-component="local-popover"]').getByRole("button", { name: "Settings" }).press("Enter")
    const settings = page.locator('.settings-v2-workspace, [data-vxs-settings="root"]')
    await expect(settings).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(settings).toHaveCount(0)
    // The new design's Settings takes the session's place, and a session that comes back has the message box ready.
    await expect(on ? page.locator('[data-component="prompt-input"]') : pill).toBeFocused()
  })
