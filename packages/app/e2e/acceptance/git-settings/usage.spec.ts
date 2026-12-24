import type { Locator, Page } from "@playwright/test"
import { signature } from "../../utils/app"
import { expect, newSession, openProject, openSettings, sendPrompt, test, waitForReply } from "../helpers"
import { engineJSON } from "./support"

// Feature 80: Settings > Usage & streak. The page reads the engine's local usage summary
// (/experimental/session/usage): lifetime tokens, completed chats, the daily streak, favourite models and a year of
// activity squares by day, week or running total; Refresh reads it again. The engine's data folder lasts the whole
// run, so the spec compares the page with what the engine reports before and after one chat of its own, whose reply
// the scripted model bills at 12 prompt and 8 completion tokens.

type Usage = {
  lifetimeTokens: number
  completedChats: number
  currentStreak: number
  longestStreak: number
  activeDays: number
  days: { date: string; tokens: number; tasks: number }[]
  favoriteModels: { modelID: string; providerID: string; tokens: number }[]
}

const usage = () => engineJSON<Usage>("/experimental/session/usage")
// The page's own number style (usage.tsx `number`), for the browser's en-US locale.
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })

/** The number over, or under, its name. */
function metric(panel: Locator, label: string) {
  return panel
    .locator('.settings-usage-metrics > div, [data-part="metrics"] > div')
    .filter({ has: panel.page().getByText(label, { exact: true }) })
    .locator("strong, dd")
}

async function usagePanel(page: Page) {
  const settings = await openSettings(page, "Usage & streak")
  const panel = settings
    .locator(".settings-usage-page")
    .or(settings.locator('[data-vxs-settings="content"]').filter({ has: page.locator('[data-part="activity"]') }))
  await expect(panel.getByRole("heading", { name: /^Usage & streaks?$/ })).toBeVisible()
  return panel
}

const today = () => {
  const now = new Date()
  return `${now.getFullYear()}-${`${now.getMonth() + 1}`.padStart(2, "0")}-${`${now.getDate()}`.padStart(2, "0")}`
}

test("a chat shows in Usage & streak after Refresh: tokens, chats, the streak, the model and today's square", async ({
  page,
  model,
}) => {
  await model.text("Counted in the usage.")
  await openProject(page)
  const before = await usage()
  const panel = await usagePanel(page)
  await expect(metric(panel, "Completed chats")).toHaveText(compact.format(before.completedChats))
  await expect(metric(panel, "Lifetime tokens")).toHaveText(compact.format(before.lifetimeTokens))
  await page.keyboard.press("Escape")

  await newSession(page)
  await sendPrompt(page, "Say something worth counting")
  await waitForReply(page, "Counted in the usage.")

  // The engine counts the chat and its tokens, and today is an active day.
  const after = await usage()
  expect(after.completedChats).toBe(before.completedChats + 1)
  expect(after.lifetimeTokens - before.lifetimeTokens).toBeGreaterThanOrEqual(20)
  expect(after.currentStreak).toBeGreaterThanOrEqual(1)
  expect(after.days.find((day) => day.date === today())?.tasks).toBeGreaterThanOrEqual(1)
  expect(after.favoriteModels.map((entry) => `${entry.providerID}/${entry.modelID}`)).toContain("scripted/test-model")

  // Refresh shows the new numbers.
  const again = await usagePanel(page)
  await again.getByRole("button", { name: "Refresh" }).click()
  await expect(metric(again, "Completed chats")).toHaveText(compact.format(after.completedChats))
  await expect(metric(again, "Lifetime tokens")).toHaveText(compact.format(after.lifetimeTokens))
  const design = await signature(page)
  await expect(metric(again, "Current streak")).toHaveText(
    design && after.currentStreak === 1 ? "1 day" : `${after.currentStreak} days`,
  )
  await expect(
    again.locator('.settings-usage-streak-count strong, [data-part="streak"] [data-part="name"]'),
  ).toHaveText(design ? `${after.currentStreak} day streak` : String(after.currentStreak))
  await expect(again.getByText(/Keep building to extend your streak\.|Today already counts\./)).toBeVisible()
  await expect(
    again.locator(".settings-usage-streak-day--today.settings-usage-streak-day--active, [data-today][data-active]"),
  ).toHaveCount(1)
  const favourite = again
    .locator('.settings-usage-ranking-row, [data-vxs-settings="card-row"]')
    .filter({ hasText: "Test Model" })
  await expect(favourite).toContainText("scripted")

  // Today's square names today's tokens and runs; Weekly and Cumulative relabel it with larger or equal totals.
  const todays = after.days.find((day) => day.date === today())!
  const square = again.locator(
    `.settings-usage-day[aria-label^="${today()},"], [data-part="map"] [data-date="${today()}"]`,
  )
  if (design)
    await expect(square).toHaveAttribute(
      "title",
      new RegExp(` · ${todays.tasks === 1 ? "1 chat" : `${todays.tasks} chats`} · `),
    )
  else await expect(square).toHaveAttribute("aria-label", new RegExp(`, ${todays.tasks} runs$`))
  await expect(square).not.toHaveAttribute("data-level", "0")
  // Tabs in the old design, one switch of three in the new one.
  const chosen = design ? "aria-pressed" : "aria-selected"
  const views = design
    ? again.getByRole("group", { name: "Each square counts", exact: true })
    : again.getByRole("tablist", { name: "Usage aggregation" })
  const view = (name: string, own: string) =>
    views.getByRole(design ? "button" : "tab", { name: design ? own : name, exact: true })
  await expect(view("Daily", "Its day")).toHaveAttribute(chosen, "true")
  await view("Weekly", "Its week").click()
  await expect(view("Weekly", "Its week")).toHaveAttribute(chosen, "true")
  await view("Cumulative", "All so far").click()
  await expect(view("Cumulative", "All so far")).toHaveAttribute(chosen, "true")
  await expect(view("Daily", "Its day")).toHaveAttribute(chosen, "false")
  // The running total's last day holds every token of the year, so its square is the darkest.
  await expect(square).toHaveAttribute("data-level", design ? "4" : "5")
})
