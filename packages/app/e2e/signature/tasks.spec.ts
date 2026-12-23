// The Signature Tasks pane (U19): today's pane, same id and hooks, drawn the board's way. Docked, popped out and
// expanded keep one element; Hands, a cloud computer and a subagent's question are acted on from their cards; Escape
// closes and hands focus back. With the flag off, today's pane shows untouched.
// Run: bunx playwright test e2e/signature/tasks.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, { tasksSample, type TasksOptions } from "../tools/signature-scenarios/tasks"
import { calls } from "../utils/fake-computer"
import { seedSignature } from "./flag"

type Layout = { open?: boolean; floating?: boolean; expanded?: boolean }

async function open(
  page: Page,
  input: TasksOptions & {
    on?: boolean
    layout?: Layout
    width?: number
    sidebar?: number
    cloud?: Parameters<typeof tasksSample>[0]
  } = {},
) {
  const setup = scenario(input)
  await page.setViewportSize({ width: input.width ?? 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on ?? true,
    storage: {
      ...setup.storage,
      "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "expanded", width: input.sidebar ?? 383 }),
      "vector.signature.sample.v1": JSON.stringify({ tasks: tasksSample(input.cloud ?? "off", input.empty) }),
      "vector.backgroundTasks.pane.v2": JSON.stringify({ open: true, floating: false, expanded: false, ...input.layout }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const pane = page.locator("#vector-bg-tasks")
  await expect(pane).toBeVisible()
  return pane
}

const card = (page: Page, title: string) => page.locator(".vxs-tasks-card", { hasText: title })

test("flag on: sections in the board's order, and a restart's helper is listed once", async ({ page }) => {
  const pane = await open(page)
  await expect(card(page, "Release checklist")).toBeVisible()
  expect((await pane.locator(".vxs-tasks-section-head h3").allInnerTexts()).map((text) => text.replace(/\s+/g, " "))).toEqual([
    "Running",
    "Background commands",
    "Interrupted when Vector restarted",
    "Finished 3",
  ])
  await pane.getByRole("button", { name: "Finished 3" }).click()
  await expect(pane.locator("#vector-bg-tasks-finished .vxs-tasks-card")).toHaveCount(3)
  await expect(card(page, "Swarm worker 3")).toHaveCount(1)
})

test("flag on: dock, expand and pop out move one pane and keep what is open", async ({ page }) => {
  const pane = await open(page)
  expect((await pane.boundingBox())?.width).toBe(320)
  const phase = pane.getByRole("button", { name: /^Double-check/ })
  await phase.click()
  await expect(phase).toHaveAttribute("aria-expanded", "true")

  await pane.getByRole("button", { name: "Expand panel" }).click()
  await expect.poll(async () => (await pane.boundingBox())?.width).toBe(699)
  await pane.getByRole("button", { name: "Pop out background tasks" }).click()
  await expect(pane).toHaveAttribute("data-floating", "")
  await expect.poll(async () => (await pane.boundingBox())?.width).toBe(320)
  await expect(pane.getByRole("button", { name: "Expand panel" })).toHaveCount(0)
  await expect(phase).toHaveAttribute("aria-expanded", "true")
  await pane.getByRole("button", { name: "Dock background tasks" }).click()
  await expect(pane).toHaveAttribute("data-docked", "")
})

for (const sidebar of [228, 460])
  test(`flag on: the docked pane stays whole beside a ${sidebar} px sidebar`, async ({ page }) => {
    const pane = await open(page, { sidebar, width: 1280 })
    await expect(card(page, "Release checklist")).toBeVisible()
    const box = (await pane.boundingBox())!
    expect(box.x + box.width).toBe(1280)
    expect(box.width).toBe(320)
    expect(await pane.locator(".vxs-tasks-scroll").evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  })

test("flag on: Escape closes the pane and gives focus back to its button", async ({ page }) => {
  const pane = await open(page)
  await pane.getByRole("button", { name: "Close background tasks" }).focus()
  await page.keyboard.press("Escape")
  await expect(pane).toHaveCount(0)
  await expect(page.locator('[data-vxs-tool="tasks"]')).toBeFocused()
})

test("flag on: a plain question is answered on the card", async ({ page }) => {
  const pane = await open(page)
  const sent: unknown[] = []
  await page.route(/\/question\/que_sub\/reply/, (route) => {
    sent.push(route.request().postDataJSON())
    return route.fulfill({ status: 200, contentType: "application/json", body: "true" })
  })
  const answer = pane.locator(".vxs-tasks-answer").getByRole("button", { name: "Answer" })
  await answer.click()
  await expect(answer).toHaveAttribute("aria-expanded", "true")
  await pane.getByRole("button", { name: "Desktop app only" }).click()
  await expect.poll(() => sent).toEqual([{ answers: [["Desktop app only"]] }])
  await expect(pane.locator(".vxs-tasks-question")).toHaveCount(0)
})

test("flag on: Hands in another conversation is named, and its card's controls reach the computer", async ({ page }) => {
  const pane = await open(page)
  const hands = pane.locator('[data-computer-card="holder"]')
  await expect(hands).toContainText("From Recheck keyboard focus across menu reads")
  await hands.getByRole("button", { name: "Take over" }).click()
  await hands.getByRole("button", { name: "Stop", exact: true }).click()
  expect((await calls(page)).filter((call) => call.method === "command")).toEqual([
    { method: "command", command: "takeover" },
    { method: "command", command: "stop" },
  ])
  await hands.getByRole("button", { name: "Open that task" }).click()
  await expect(page).toHaveURL(/ses_recheck/)
})

test("flag on: Allow once waits, then answers this app ask once", async ({ page }) => {
  const sent: unknown[] = []
  await page.addInitScript(() => {
    // Notes the button's first state: it must arrive disabled.
    new MutationObserver(() => {
      const button = document.querySelector<HTMLButtonElement>("[data-arm]")
      if (button && !document.documentElement.dataset.firstArm) document.documentElement.dataset.firstArm = String(button.disabled)
    }).observe(document, { childList: true, subtree: true })
  })
  const pane = await open(page, { hands: "needs" })
  await page.route(/\/permission\/per_hands\/reply/, (route) => {
    sent.push(route.request().postDataJSON())
    return route.fulfill({ status: 200, contentType: "application/json", body: "true" })
  })
  const allow = pane.getByRole("button", { name: "Allow once" })
  await expect(allow).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.dataset.firstArm)).toBe("true")
  await allow.click()
  await expect(allow).toBeDisabled()
  await expect.poll(() => sent).toEqual([{ reply: "once" }])
})

test("flag on: a cloud computer stops only on the second press", async ({ page }) => {
  const pane = await open(page, { cloud: "working" })
  const cloud = pane.locator('[data-component="vxs-tasks-cloud"]')
  await expect(cloud).toContainText("Cloud computer 1")
  await cloud.getByRole("button", { name: "Stop", exact: true }).click()
  const sure = cloud.getByRole("button", { name: "Stop now" })
  await expect(sure).toBeFocused()
  await cloud.getByRole("button", { name: "Files" }).focus()
  await expect(sure).toHaveCount(0)
  await cloud.getByRole("button", { name: "Stop", exact: true }).click()
  await sure.click()
  await expect(cloud).toContainText("saving the computer's disk")
})

test("flag on: nothing running says so", async ({ page }) => {
  const pane = await open(page, { empty: true })
  await expect(pane.getByRole("status")).toContainText("No background tasks")
  await expect(pane.locator(".vxs-tasks-limits")).toHaveCount(0)
})

test("flag off: today's pane, and none of the Signature one", async ({ page }) => {
  const pane = await open(page, { on: false })
  await expect(pane).toHaveClass(/vector-bg-tasks/)
  await expect(pane.locator(".vector-bg-tasks-card").first()).toBeVisible()
  await expect(page.locator("[data-vxs-tasks], .vxs-tasks-card")).toHaveCount(0)
})
