// What the two Vectorscope specs share: the screen opened from the sidebar, on fakes, and the places on it.
import { expect, test, type Page } from "@playwright/test"
import { installScenario, NOW } from "../tools/signature-scenarios/base"
import scenario, { RUNS_KEY, type VectorscopeOptions } from "../tools/signature-scenarios/vectorscope"
import { seedSignature } from "./flag"

export async function open(page: Page, options: VectorscopeOptions = {}, size = { width: 1520, height: 900 }) {
  const setup = scenario(options)
  await page.setViewportSize(size)
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  // The recent runs are a few minutes to a day old, so the page starts at the scenario's own time.
  await page.clock.install({ time: new Date(NOW) })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  const { [RUNS_KEY]: kept, ...storage } = setup.storage
  await seedSignature(page, { storage })
  // Only on the first load: what the app keeps of the runs is still there after a reload.
  if (kept)
    await page.addInitScript(
      (entry) => localStorage.getItem(entry.key) ?? localStorage.setItem(entry.key, entry.value),
      { key: RUNS_KEY, value: kept },
    )
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.locator('[data-vxs-part="sidebar-verbs"]')).toBeVisible()
  const from = page.url()
  await page
    .locator('[data-vxs-part="sidebar-verbs"]')
    .getByRole("button", { name: /^Vectorscope/ })
    .click()
  await expect(screen(page)).toBeVisible()
  return { from }
}

export const screen = (page: Page) => page.getByRole("region", { name: "Vectorscope", exact: true }).first()
export const list = (page: Page) => page.getByRole("region", { name: "Changes, pull requests and checks" })
export const card = (page: Page) => page.getByRole("region", { name: "Your changes", exact: true })
export const runs = (page: Page) => page.locator('[data-vxs-part="vs-run"]')
export const calls = (page: Page, name: string) =>
  page.evaluate(
    (wanted) =>
      (window as unknown as { __vectorscope: { calls: { name: string; input?: unknown }[] } }).__vectorscope.calls
        .filter((call) => call.name === wanted)
        .map((call) => call.input),
    name,
  )
/** A reviewer that answers when the test says so. */
export function gate() {
  const answer = Promise.withResolvers<void>()
  const asked = Promise.withResolvers<void>()
  return {
    open: answer.resolve,
    /** Settles when the reviewer has been asked. */
    asked: asked.promise,
    until: () => {
      asked.resolve()
      return answer.promise
    },
  }
}

export const first = {
  summary: "The format change is safe, with two things to look at.",
  findings: [
    { title: "The count is read twice", severity: "blocking" as const, line: 1 },
    { title: "The name repeats the type", severity: "concern" as const, line: 2 },
  ],
}
export const second = {
  summary: "One thing is left.",
  findings: [
    { title: "The name repeats the type", severity: "concern" as const, line: 2 },
    { title: "The added constant is unused", severity: "concern" as const, line: 2 },
  ],
}
