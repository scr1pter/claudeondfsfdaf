// The person's cloud computer as a host of the sidebar: it is there when their plan has one, says how many jobs run and
// never claims to list them. The service is the stand-in of signature-scenarios/cloud.ts: no computer starts.
// Run: bunx playwright test e2e/signature/sidebar-cloud.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, {
  CLOUD_ID,
  CLOUD_TITLE,
  OTHER_RUN,
  RUN,
  type CloudOptions,
  type FakeCloud,
} from "../tools/signature-scenarios/cloud"
import { seedSignature } from "./flag"

async function open(page: Page, options: CloudOptions, servers: string[] = []) {
  const setup = scenario(options)
  const list = JSON.parse(setup.storage["vector.global.dat:server"] ?? "{}") as object
  await page.setViewportSize({ width: 1360, height: 1000 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: true,
    storage: { ...setup.storage, "vector.global.dat:server": JSON.stringify({ ...list, list: servers }) },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.locator('[data-vxs-part="tree-host"]').first()).toBeVisible()
}
const cloud = (page: Page) => page.getByRole("group", { name: "Cloud computer", exact: true })

const cases: { name: string; options: CloudOptions; note: string; counts: string; offline?: boolean }[] = [
  { name: "a job at work", options: { runs: [{ id: RUN, state: "running" }] }, note: "Jobs running: 1", counts: "1" },
  { name: "no job", options: { runs: [] }, note: "Jobs running: 0", counts: "0" },
  {
    name: "a job that waits for the person",
    options: { runs: [{ id: RUN, state: "running", handoff: { reason: "captcha", since: Date.now() } }] },
    note: "1 needs you",
    // One needs you, of one at work, as other hosts count.
    counts: "11",
  },
  {
    name: "a service that says no",
    options: { runs: [], refuse: { status: { code: "LOCAL_OFF", message: "Vector Local is on" } } },
    note: "Takes no jobs right now",
    counts: "0",
  },
  {
    name: "a job that starts",
    options: { runs: [{ id: RUN, state: "starting" }] },
    note: "Starting a job…",
    counts: "0",
  },
  {
    name: "a service that does not answer",
    options: { runs: [], refuse: { status: { status: 500, message: "No answer" } } },
    note: "Offline. Its jobs show again when it reconnects.",
    counts: "0",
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
    await expect(cloud(page).locator('[data-vxs-part="tree-counts"]')).toHaveText(item.counts)
  })

test("the Hosts menu says that a cloud computer takes no jobs, and does not call it ready", async ({ page }) => {
  const refuse = { status: { code: "LOCAL_OFF", message: "Vector Local is on" } }
  await open(page, { runs: [], refuse }, ["http://127.0.0.1:9", "http://127.0.0.1:10"])
  await page.locator('[data-component="vxs-tree-host"]').first().click()
  const item = page.getByRole("menuitemradio", { name: /^Cloud computer/ })
  await expect(item).toHaveAccessibleName("Cloud computer, Takes no jobs right now")
  await expect(item.locator('[data-vxs-part="tree-dot"]')).toHaveAttribute("data-offline")
  await expect(item.locator('[data-slot="offline"]')).toHaveCount(0)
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

const strip = (page: Page) => page.locator('[data-vxs-part="live"]')
const inLive = (page: Page, title: string) =>
  strip(page).locator('[data-vxs-part="tree-row"]').filter({ hasText: title })
const jobs = (page: Page) => page.getByRole("dialog", { name: "Done by Morning" })
/** The runs whose own window was opened, to watch only. */
const watched = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __cloud: FakeCloud }).__cloud.calls.flatMap((call) =>
      call.kind === "window" && call.mode === "view" ? [call.id] : [],
    ),
  )
const OTHER = "Nightly dependency update"

test("Live has the run of a known conversation on that conversation's row, once, and it opens it", async ({ page }) => {
  await open(page, { runs: [{ id: RUN, state: "running", title: "The run's own title" }] })
  await expect(inLive(page, CLOUD_TITLE)).toHaveCount(1)
  await expect(strip(page)).not.toContainText("The run's own title")
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "New session" }).first().click()
  await expect(page).not.toHaveURL(new RegExp(CLOUD_ID))
  await inLive(page, CLOUD_TITLE).getByRole("button").first().click()
  await expect(page).toHaveURL(new RegExp(CLOUD_ID))
  await expect(jobs(page)).toHaveCount(0)
})

test("Live has only runs at work, and a job for the morning opens the jobs", async ({ page }) => {
  await open(page, {
    linked: [],
    morning: [RUN],
    runs: [
      { id: RUN, state: "running", title: OTHER },
      { id: OTHER_RUN, state: "starting", title: "A run that starts" },
      { id: `hs_${"d".repeat(26)}`, state: "running", mode: "download", title: "Files that are packed" },
    ],
  })
  const row = inLive(page, OTHER).getByRole("button").first()
  await expect(row).toBeVisible()
  await expect(strip(page)).not.toContainText("A run that starts")
  await expect(strip(page)).not.toContainText("Files that are packed")
  await row.focus()
  await page.keyboard.press("Enter")
  await expect(jobs(page)).toBeVisible()
  await expect(jobs(page).locator('[data-slot="job"]')).toContainText(OTHER)
  expect(await watched(page)).toEqual([])
  await page.keyboard.press("Escape")
  await expect(jobs(page)).toHaveCount(0)
  await expect(row).toBeFocused()
})

test("a run that waits for the person is before those that work, with Review", async ({ page }) => {
  await open(page, {
    linked: [],
    runs: [
      { id: OTHER_RUN, state: "running", title: "Another run" },
      { id: RUN, state: "running", title: OTHER, handoff: { reason: "captcha", since: Date.now() } },
    ],
  })
  const titles = () => strip(page).locator('[data-vxs-part="tree-row"]').allTextContents()
  const at = async (title: string) => (await titles()).findIndex((text) => text.includes(title))
  await expect(inLive(page, "Another run")).toBeVisible()
  expect(await at(OTHER)).toBeLessThan(await at("Another run"))
  await strip(page)
    .getByRole("button", { name: new RegExp(`Review.*${OTHER}`) })
    .click()
  await expect.poll(() => watched(page)).toEqual([RUN])
})

for (const refuse of [undefined, { jobs: { status: 500, message: "No answer" } }])
  test(`a run started on another computer opens its own screen, jobs ${refuse ? "unread" : "read"}`, async ({
    page,
  }) => {
    await open(page, { linked: [], refuse, runs: [{ id: RUN, state: "running", title: OTHER }] })
    await inLive(page, OTHER).getByRole("button").first().click()
    await expect.poll(() => watched(page)).toEqual([RUN])
    await expect(jobs(page)).toHaveCount(0)
  })

test("the jobs open from Live over Settings too, and the focus comes back to the Live pill", async ({ page }) => {
  await open(page, { linked: [], morning: [RUN], runs: [{ id: RUN, state: "running", title: OTHER }] })
  await expect(inLive(page, OTHER)).toHaveCount(1)
  await page.keyboard.press("Meta+,")
  await expect(page).toHaveURL(/place\/settings/)
  const pill = page.locator('[data-vxs-part="live-pill"]')
  await pill.click()
  await page.locator('[data-vxs-part="live-row"]').filter({ hasText: OTHER }).click()
  await expect(jobs(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(jobs(page)).toHaveCount(0)
  await expect(page).toHaveURL(/place\/settings/)
  await expect(pill).toBeFocused()
})

test("Find lists the run among Live's and opens it", async ({ page }) => {
  await open(page, {
    linked: [],
    runs: ["a", "b", "c", "d", "e"].map((id, index) => ({
      id: `hs_${id.repeat(26)}`,
      state: "running" as const,
      title: `Run number ${index + 1}`,
    })),
  })
  await strip(page).locator('[data-component="vxs-live-more"]').last().click()
  await page.getByRole("option", { name: /Run number 5/ }).click()
  await expect.poll(() => watched(page)).toEqual([`hs_${"e".repeat(26)}`])
})
