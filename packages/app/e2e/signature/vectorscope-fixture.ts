// What the two Vectorscope specs share: the screen opened from the sidebar, on fakes, and the places on it.
import { expect, test, type Page } from "@playwright/test"
import { installScenario, NOW, projects } from "../tools/signature-scenarios/base"
import scenario, { RUNS_KEY, type VectorscopeOptions } from "../tools/signature-scenarios/vectorscope"
import { seedSignature } from "./flag"

type More = {
  /** The address the screen is opened over; without it the scenario's session. */
  path?: string
  storage?: Record<string, string>
  /** Changes the scenario before the page has it. */
  change?: (setup: ReturnType<typeof scenario>) => void
  /** Runs last before the page loads: its routes come first. */
  before?: () => Promise<unknown>
}

export async function open(
  page: Page,
  options: VectorscopeOptions = {},
  size = { width: 1520, height: 900 },
  more: More = {},
) {
  const setup = scenario(options)
  more.change?.(setup)
  await page.setViewportSize(size)
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  // The recent runs are a few minutes to a day old, so the page starts at the scenario's own time.
  await page.clock.install({ time: new Date(NOW) })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  const { [RUNS_KEY]: kept, ...storage } = setup.storage
  await seedSignature(page, { storage: { ...storage, ...more.storage } })
  // Only on the first load: what the app keeps of the runs is still there after a reload.
  if (kept)
    await page.addInitScript(
      (entry) => localStorage.getItem(entry.key) ?? localStorage.setItem(entry.key, entry.value),
      { key: RUNS_KEY, value: kept },
    )
  await more.before?.()
  await page.goto(more.path ?? setup.paths.session)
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

export const WORKTREE = "/Users/you/vector-fix-limit"
/** The session runs in a worktree of the open repository. */
export const inWorktree = (page: Page, sessionID: string): More => ({
  change: (setup) => {
    const rows = setup.mock.sessions as { id: string; directory: string }[]
    rows.find((row) => row.id === sessionID)!.directory = WORKTREE
  },
  before: () =>
    page.route(/\/project(?:\?|$)/, (route) =>
      route.fulfill({
        json: projects.map((item, index) => ({
          id: item.id,
          worktree: item.directory,
          vcs: "git",
          name: item.name,
          time: { created: 1, updated: 1 },
          sandboxes: index ? [] : [WORKTREE],
        })),
        headers: { "access-control-allow-origin": "*" },
      }),
    ),
})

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

// ---- The page of one review: pull request #2184 with its two runs ----

export const RENDER = "packages/engine/src/cli/cmd/review.render.ts"
export const review = (page: Page) => page.getByRole("region", { name: "AI review", exact: true })
export const finding = (page: Page, name: string | RegExp) => page.getByRole("article", { name })
export const crash = (page: Page) => finding(page, /^Vectorscope finding, Blocking: The CLI report reads evidence/)
export const tone = (page: Page) => finding(page, /^Vectorscope finding, Concern: Stale evidence prints/)
export const active = (page: Page) => page.locator('[data-vxs-part="vr-finding"]:not([data-dismissed])')

export async function openReview(
  page: Page,
  options: VectorscopeOptions = {},
  size?: { width: number; height: number },
  more?: More,
) {
  const opened = await open(page, { review: true, ...options }, size, more)
  await list(page)
    .getByRole("button", { name: /Warn on review/ })
    .click()
  await expect(review(page)).toBeVisible()
  return opened
}

/** The page is at the Overview again after a reload, and the run is kept. */
export async function reopen(page: Page) {
  await page.reload()
  await list(page)
    .getByRole("button", { name: /Warn on review/ })
    .click({ timeout: 30_000 })
  await expect(review(page)).toBeVisible()
}

export async function dismiss(page: Page, card: ReturnType<typeof finding>, why: string) {
  await card.getByRole("button", { name: "Dismiss" }).click()
  await page.getByRole("menu", { name: "Dismiss with a reason" }).getByRole("menuitem", { name: why }).click()
}

type Answer = { value?: unknown; error?: string; wait?: boolean }

/**
 * Replaces what one call of the desktop app answers with, from now on: "pullRequests.view", for example. An object is
 * laid over the fake's own answer. With `wait` the answer comes when the test calls `release`.
 */
export const answer = (page: Page, name: string, plan: Answer) =>
  page.evaluate(
    ([name, plan]) => {
      const held = window as unknown as {
        api: Record<string, Record<string, (...input: unknown[]) => Promise<unknown>>>
        __held?: (() => void)[]
        __real?: Record<string, (...input: unknown[]) => Promise<unknown>>
      }
      const [group, method] = name.split(".") as [string, string]
      const before = ((held.__real ??= {})[name] ??= held.api[group]![method]!)
      held.api[group]![method] = async (...input) => {
        const value = await before(...input)
        if (plan.wait) await new Promise<void>((resolve) => (held.__held ??= []).push(resolve))
        if (plan.error) throw new Error(plan.error)
        if (plan.value === undefined) return value
        return typeof value === "object" ? { ...value, ...(plan.value as object) } : plan.value
      }
    },
    [name, plan] as const,
  )

/** Lets the held answers go. A button is off before its call has reached the fake, so this waits for the call. */
export const release = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(() => {
        const held = (window as unknown as { __held?: (() => void)[] }).__held?.splice(0) ?? []
        held.forEach((resolve) => resolve())
        return held.length
      }),
    )
    .toBeGreaterThan(0)

/** Which button or link the keyboard is on, or the part of the screen it is in. */
export const focused = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement
    if (!at || at === document.body) return "nowhere"
    return at.getAttribute("aria-label") ?? at.textContent?.trim() ?? at.tagName
  })

/** What the disk held before this page was opened. */
export const keep = (page: Page, list: unknown[]) =>
  page.addInitScript((entry) => localStorage.getItem(entry.key) ?? localStorage.setItem(entry.key, entry.value), {
    key: RUNS_KEY,
    value: JSON.stringify({ list }),
  })
