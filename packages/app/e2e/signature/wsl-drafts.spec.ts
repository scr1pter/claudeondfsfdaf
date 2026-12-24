// The tabs and drafts of a server under WSL while it is not running: the desktop lists it only once it is ready.
// Run: bunx playwright test e2e/signature/wsl-drafts.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/settings-servers"
import { seedSignature } from "./flag"

const TABS = "vector.window.browser.dat:tabs"
const tab = (server: string, draftID: string) => ({ type: "draft", server, draftID, directory: "/work/vector" })

async function open(page: Page, on: boolean) {
  const setup = scenario({ wsl: true } as Parameters<typeof scenario>[0])
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on,
    storage: {
      ...setup.storage,
      [TABS]: JSON.stringify([tab("wsl:Debian", "draft-debian"), tab("wsl:Gone", "draft-gone")]),
    },
  })
  await page.goto("/new-session?draftId=draft-debian")
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}
const kept = (page: Page) =>
  page.evaluate(
    (key) => (JSON.parse(localStorage.getItem(key) ?? "[]") as { draftID?: string }[]).map((item) => item.draftID),
    TABS,
  )

for (const on of [true, false])
  test(`${on ? "in the new design" : "with the switch off"}, a draft waits for its WSL server and never moves to another`, async ({
    page,
  }) => {
    await open(page, on)
    await expect(page.getByText("The server of this draft is not running.")).toBeVisible()
    await expect(page.locator('[data-component="prompt-input"]').filter({ visible: true })).toHaveCount(0)
    // One that is no longer set up goes, as ever.
    await expect.poll(() => kept(page)).toEqual(["draft-debian"])
  })
