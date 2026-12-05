import type { Locator, Page } from "@playwright/test"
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

function metric(panel: Locator, label: string) {
  return panel.locator(".settings-usage-metrics > div").filter({ has: panel.page().getByText(label, { exact: true }) })
}

async function usagePanel(page: Page) {
  const settings = await openSettings(page, "Usage & streak")
  const panel = settings.locator(".settings-usage-page")
  await expect(panel.getByRole("heading", { name: "Usage & streaks" })).toBeVisible()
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
  await expect(metric(panel, "Completed chats").locator("strong")).toHaveText(compact.format(before.completedChats))
  await expect(metric(panel, "Lifetime tokens").locator("strong")).toHaveText(compact.format(before.lifetimeTokens))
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
  await expect(metric(again, "Completed chats").locator("strong")).toHaveText(compact.format(after.completedChats))
  await expect(metric(again, "Lifetime tokens").locator("strong")).toHaveText(compact.format(after.lifetimeTokens))
  await expect(metric(again, "Current streak").locator("strong")).toHaveText(`${after.currentStreak} days`)
  await expect(again.locator(".settings-usage-streak-count strong")).toHaveText(String(after.currentStreak))
  await expect(again.getByText("Keep building to extend your streak.")).toBeVisible()
  await expect(again.locator(".settings-usage-streak-day--today")).toHaveClass(/settings-usage-streak-day--active/)
  const favourite = again.locator(".settings-usage-ranking-row").filter({ hasText: "Test Model" })
  await expect(favourite).toContainText("scripted")

  // Today's square names today's tokens and runs; Weekly and Cumulative relabel it with larger or equal totals.
  const todays = after.days.find((day) => day.date === today())!
  const square = again.locator(`.settings-usage-day[aria-label^="${today()},"]`)
  await expect(square).toHaveAttribute("aria-label", new RegExp(`, ${todays.tasks} runs$`))
  await expect(square).not.toHaveAttribute("data-level", "0")
  const tabs = again.getByRole("tablist", { name: "Usage aggregation" })
  await expect(tabs.getByRole("tab", { name: "Daily" })).toHaveAttribute("aria-selected", "true")
  await tabs.getByRole("tab", { name: "Weekly" }).click()
  await expect(tabs.getByRole("tab", { name: "Weekly" })).toHaveAttribute("aria-selected", "true")
  await tabs.getByRole("tab", { name: "Cumulative" }).click()
  await expect(tabs.getByRole("tab", { name: "Cumulative" })).toHaveAttribute("aria-selected", "true")
  await expect(tabs.getByRole("tab", { name: "Daily" })).toHaveAttribute("aria-selected", "false")
  // The running total's last day holds every token of the year, so its square is the darkest.
  await expect(square).toHaveAttribute("data-level", "5")
})
