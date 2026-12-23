// The person's cloud computer as a host of the sidebar: it is there when their plan has one, says how many jobs run and
// never claims to list them. The service is the stand-in of signature-scenarios/cloud.ts: no computer starts.
// Run: bunx playwright test e2e/signature/sidebar-cloud.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, { RUN, type CloudOptions } from "../tools/signature-scenarios/cloud"
import { seedSignature } from "./flag"

async function open(page: Page, options: CloudOptions) {
  const setup = scenario(options)
  await page.setViewportSize({ width: 1360, height: 1000 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: true, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.locator('[data-vxs-part="tree-host"]').first()).toBeVisible()
}
const cloud = (page: Page) => page.getByRole("group", { name: "Cloud computer", exact: true })

const cases: { name: string; options: CloudOptions; note: string; offline?: boolean }[] = [
  { name: "a job at work", options: { runs: [{ id: RUN, state: "running" }] }, note: "Jobs running: 1" },
  { name: "no job", options: { runs: [] }, note: "Jobs running: 0" },
  { name: "a job that starts", options: { runs: [{ id: RUN, state: "starting" }] }, note: "Starting its first job…" },
  {
    name: "a service that does not answer",
    options: { runs: [], refuse: { status: { status: 500, message: "No answer" } } },
    note: "Takes no jobs right now",
    offline: true,
  },
]
for (const item of cases)
  test(`the cloud computer is a host: ${item.name}`, async ({ page }) => {
    await open(page, item.options)
    await expect(cloud(page).locator('[data-vxs-part="tree-note"]')).toHaveText(item.note)
    await expect(cloud(page).locator('[data-slot="offline"]')).toHaveCount(item.offline ? 1 : 0)
    // New session, Open a folder and Clone work on servers.
    await cloud(page).locator('[data-vxs-part="tree-host-head"]').hover()
    await expect(cloud(page).getByRole("button", { name: /^New session on/ })).toHaveCount(0)
    await cloud(page).locator('[data-component="vxs-tree-host"]').click()
    await expect(cloud(page).locator('[data-vxs-part="tree-note"]')).toHaveCount(0)
  })

test("without a cloud computer there is no such host", async ({ page }) => {
  await open(page, { account: "signed-out" })
  await page.waitForTimeout(2_000)
  await expect(cloud(page)).toHaveCount(0)
})
