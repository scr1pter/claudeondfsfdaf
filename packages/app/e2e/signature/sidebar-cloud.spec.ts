// The person's cloud computer as a host of the sidebar: it is there when their plan has one, says how many jobs run and
// never claims to list them. The service is the stand-in of signature-scenarios/cloud.ts: no computer starts.
// Run: bunx playwright test e2e/signature/sidebar-cloud.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, { RUN, type CloudOptions, type FakeCloud } from "../tools/signature-scenarios/cloud"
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
  {
    name: "a job that waits for the person",
    options: { runs: [{ id: RUN, state: "running", handoff: { reason: "captcha", since: Date.now() } }] },
    note: "1 needs you",
  },
  {
    name: "a service that says no",
    options: { runs: [], refuse: { status: { code: "LOCAL_OFF", message: "Vector Local is on" } } },
    note: "Takes no jobs right now",
  },
  { name: "a job that starts", options: { runs: [{ id: RUN, state: "starting" }] }, note: "Starting a job…" },
  {
    name: "a service that does not answer",
    options: { runs: [], refuse: { status: { status: 500, message: "No answer" } } },
    note: "Offline. Its jobs show again when it reconnects.",
    offline: true,
  },
]
for (const item of cases)
  test(`the cloud computer is a host: ${item.name}`, async ({ page }) => {
    await open(page, item.options)
    await expect(cloud(page).locator('[data-vxs-part="tree-note"]')).toHaveText(item.note)
    await expect(cloud(page).locator('[data-slot="offline"]')).toHaveCount(item.offline ? 1 : 0)
    // View and "+" work on servers. The row is the only button, and its tip says what the note says.
    await cloud(page).locator('[data-vxs-part="tree-host-head"]').hover()
    await expect(cloud(page).getByRole("button")).toHaveCount(1)
    await expect(cloud(page).getByRole("button")).toHaveAttribute("title", `Cloud computer · ${item.note}`)
    await cloud(page).locator('[data-component="vxs-tree-host"]').click()
    await expect(cloud(page).locator('[data-vxs-part="tree-note"]')).toHaveCount(0)
  })

test("a sidebar hidden and shown again has the cloud computer in its place, and asks nothing more", async ({
  page,
}) => {
  await open(page, { runs: [{ id: RUN, state: "running" }] })
  await expect(cloud(page)).toBeVisible()
  const asked = () =>
    page.evaluate(
      () => (window as unknown as { __cloud: FakeCloud }).__cloud.calls.filter((call) => call.kind === "status").length,
    )
  const before = await asked()
  const mod = await page.evaluate(() => (/(Mac|iPhone|iPad)/.test(navigator.platform) ? "Meta" : "Control"))
  await page.keyboard.press(`${mod}+b`)
  await expect(page.locator("[data-vxs-sidebar]")).toHaveCount(0)
  await page.evaluate(() => {
    const seen = { late: false }
    Object.assign(window, { seen })
    // The first frame that has the hosts must have this one too.
    const look = () => {
      const hosts = [...document.querySelectorAll('[data-vxs-part="tree-host"]')]
      if (!hosts.length) return void requestAnimationFrame(look)
      seen.late = !hosts.some((host) => host.getAttribute("aria-label") === "Cloud computer")
    }
    look()
  })
  await page.keyboard.press(`${mod}+b`)
  await expect(cloud(page)).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { seen: { late: boolean } }).seen.late)).toBe(false)
  expect(await asked()).toBe(before)
})

test("without a cloud computer there is no such host", async ({ page }) => {
  await open(page, { account: "signed-out" })
  await page.waitForTimeout(2_000)
  await expect(cloud(page)).toHaveCount(0)
})
