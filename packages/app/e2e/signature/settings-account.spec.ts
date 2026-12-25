// Settings > Account in the Signature shell (U38B): every button on the board does what today's page does. The account
// is a stand-in for the desktop's bridge (e2e/tools/signature-scenarios/account.ts): it reaches no host, takes no
// payment and only writes down what it was asked.
// Run: bunx playwright test e2e/signature/settings-account.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario, { type AccountOptions } from "../tools/signature-scenarios/account"
import { installScenario } from "../tools/signature-scenarios/base"
import { settingsSample } from "../tools/signature-scenarios/settings"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"
const EMAIL = "person@example.com"

async function open(page: Page, input: AccountOptions & { width?: number } = {}) {
  const setup = scenario({ ...input, settings: "account" })
  await page.setViewportSize({ width: input.width ?? 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  // The boards' sample without its account, so the heading and the sidebar say what the stand-in bridge says.
  const key = "vector.signature.sample.v1"
  const sample = JSON.parse(settingsSample("general").storage![key]!) as Record<string, unknown>
  await seedSignature(page, {
    storage: {
      ...setup.storage,
      [key]: JSON.stringify({ ...sample, account: undefined }),
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
  await view(page).waitFor()
}

const view = (page: Page) => page.locator('[data-vxs-account="page"]')
const button = (page: Page, name: string) => view(page).getByRole("button", { name, exact: true })
const calls = (page: Page) =>
  page.evaluate(() => (window as unknown as { accountBridge: { calls: unknown[][] } }).accountBridge.calls)
const billed = async (page: Page) => (await calls(page)).filter((call) => call[0] === "billing").map((call) => call[1])

test("plan buttons ask today's billing window for today's requests", async ({ page }) => {
  await open(page)
  await expect(view(page).getByRole("meter")).toHaveAttribute("aria-valuenow", "64")
  await expect(view(page).getByRole("heading", { name: "You · Codium Max" })).toBeVisible()
  await button(page, "Upgrade, Ultra").click()
  await button(page, "Switch at renewal, Plus").click()
  await button(page, "Cancel plan").click()
  await button(page, "Manage billing and invoices").click()
  await expect(view(page).getByRole("status").filter({ hasText: "This continues on vectordev.ai" })).toBeVisible()
  expect(await billed(page)).toEqual([
    { kind: "change", plan: "vector-200" },
    { kind: "change", plan: "vector-10" },
    { kind: "portal", flow: "cancel" },
    { kind: "portal" },
  ])

  await expect(view(page).getByRole("heading", { name: "Monthly plans" })).toBeVisible()
  await button(page, "Change plan").click()
  await expect(view(page).getByRole("heading", { name: "Monthly plans" })).toHaveCount(0)
  await expect(button(page, "Change plan")).toHaveAttribute("aria-expanded", "false")

  await button(page, "View usage").click()
  await expect(page.getByRole("heading", { level: 1, name: "Usage & streak" })).toBeVisible()
})

test("a scheduled change offers Keep my plan, and a paused plan its card or its payment", async ({ page }) => {
  await open(page, { codium: "downgrade" })
  await expect(view(page).getByText("Switches to Pro on Dec 1.")).toBeVisible()
  await expect(view(page).getByText("Starts Dec 1", { exact: true })).toBeVisible()
  await button(page, "Keep my plan").click()
  expect(await billed(page)).toEqual([{ kind: "keep" }])

  await open(page, { codium: "update-card" })
  await button(page, "Update card").click()
  expect(await billed(page)).toEqual([{ kind: "portal", flow: "payment_method_update" }])

  await open(page, { codium: "confirm-payment" })
  await button(page, "Confirm payment").click()
  expect(await billed(page)).toEqual([{ kind: "portal" }])
})

test("without a plan each offer subscribes, and an ending plan cannot be cancelled again", async ({ page }) => {
  await open(page, { codium: "none" })
  await expect(view(page).getByRole("heading", { name: "You · Free" })).toBeVisible()
  await expect(button(page, "Cancel plan")).toHaveCount(0)
  await button(page, "Subscribe, Pro").click()
  expect(await billed(page)).toEqual([{ kind: "checkout", plan: "vector-50" }])

  await open(page, { codium: "ending" })
  await expect(view(page).getByText("Ends", { exact: true })).toBeVisible()
  await expect(button(page, "Cancel plan")).toHaveCount(0)
  await expect(view(page).getByRole("button", { name: /^(Upgrade|Switch at renewal), / })).toHaveCount(0)

  await open(page, { codium: "founding" })
  await expect(view(page).getByText("Founding", { exact: true })).toBeVisible()
  await expect(view(page).getByText("#214", { exact: true })).toBeVisible()
})

test("an open billing window holds the other buttons, and a failed request says why", async ({ page }) => {
  await open(page, { billing: "open" })
  await button(page, "Upgrade, Ultra").click()
  await expect(view(page).getByRole("status").filter({ hasText: "Finish in the Stripe window" })).toBeVisible()
  for (const name of ["Upgrade, Ultra", "Switch at renewal, Plus", "Cancel plan", "Manage billing and invoices"])
    await expect(button(page, name)).toBeDisabled()

  await open(page, { billing: "failed" })
  await button(page, "Manage billing and invoices").click()
  await expect(view(page).getByRole("alert")).toHaveText("The card was declined.")
})

test("a confirmation given earlier still needs the email typed before anything is deleted", async ({ page }) => {
  await open(page, { email: EMAIL })
  await page.evaluate(() => (window as unknown as { accountBridge: { confirm: () => void } }).accountBridge.confirm())
  await expect(button(page, "Delete my account")).toBeDisabled()
  await view(page)
    .getByRole("textbox", { name: `Type ${EMAIL} to confirm` })
    .fill("someone@example.com")
  await expect(button(page, "Delete my account")).toBeDisabled()
  await view(page).getByRole("textbox").fill(EMAIL)
  await expect(button(page, "Delete my account")).toBeEnabled()
  expect(await calls(page)).toEqual([])
})

test("while Codium is not on sale nothing can be bought", async ({ page }) => {
  await open(page, { codium: "soon" })
  const soon = view(page).getByRole("button", { name: /^Coming soon, / })
  await expect(soon).toHaveCount(4)
  for (const item of await soon.all()) await expect(item).toBeDisabled()
  await expect(button(page, "See plans")).toBeVisible()
  for (const name of ["Cancel plan", "Manage billing and invoices", "Refresh"])
    await expect(button(page, name)).toHaveCount(0)
})

test("deleting asks for the email, then a fresh sign-in, then once more", async ({ page }) => {
  await open(page, { email: EMAIL })
  await expect(view(page).getByText(EMAIL, { exact: true })).toBeVisible()
  await button(page, "Delete account…").click()
  const confirm = view(page).getByRole("group", { name: "Confirm account deletion" })
  const field = confirm.getByRole("textbox", { name: `Type ${EMAIL} to confirm` })
  const signIn = button(page, "Confirm with your Vector sign-in")
  await expect(signIn).toBeDisabled()
  await field.fill("someone@example.com")
  await expect(signIn).toBeDisabled()
  await field.fill(` ${EMAIL.toUpperCase()} `)
  await signIn.click()
  await expect(confirm.getByRole("status")).toContainText("Finish signing in to vectordev.ai")
  await expect(button(page, "Delete my account")).toHaveCount(0)
  expect(await calls(page)).toEqual([["confirmDeletion"]])

  await page.evaluate(() => (window as unknown as { accountBridge: { confirm: () => void } }).accountBridge.confirm())
  await expect(confirm.getByText(`Confirmed. Delete ${EMAIL} now? This cannot be undone.`)).toBeVisible()
  await button(page, "Delete my account").click()
  await expect(view(page).getByRole("heading", { name: "Your Vector account was deleted" })).toBeVisible()
  await expect(button(page, "Delete account…")).toHaveCount(0)
  expect((await calls(page)).at(-1)).toEqual(["deleteAccount", ` ${EMAIL.toUpperCase()} `.trim()])
})

test("Keep my account, or pressing Delete account… again, drops a deletion", async ({ page }) => {
  await open(page, { email: EMAIL })
  const group = view(page).getByRole("group", { name: "Confirm account deletion" })
  await button(page, "Delete account…").click()
  await button(page, "Keep my account").click()
  await expect(group).toHaveCount(0)
  await expect(button(page, "Delete account…")).toBeFocused()
  // While the browser sign-in is pending, too.
  await button(page, "Delete account…").click()
  await group.getByRole("textbox").fill(EMAIL)
  await button(page, "Confirm with your Vector sign-in").click()
  await button(page, "Keep my account").click()
  await expect(group).toHaveCount(0)
  await button(page, "Delete account…").click()
  await button(page, "Delete account…").click()
  await expect(group).toHaveCount(0)
  expect(await calls(page)).toEqual([["cancelDeletion"], ["confirmDeletion"], ["cancelDeletion"], ["cancelDeletion"]])
})

test("signed out offers Sign in to Vector, which can be cancelled, and nothing to delete", async ({ page }) => {
  await open(page, { who: "signed-out" })
  await expect(view(page).getByRole("heading", { name: "Not signed in" })).toBeVisible()
  await expect(button(page, "Delete account…")).toHaveCount(0)
  await button(page, "Sign in to Vector").click()
  await expect(view(page).getByRole("status")).toContainText("Finish signing in in your browser")
  await button(page, "Cancel sign-in").click()
  await expect(button(page, "Sign in to Vector")).toBeVisible()
  expect(await calls(page)).toEqual([["start"], ["cancel"]])
})

for (const width of [1132, 900]) {
  test(`the page fits in a window of ${width} px`, async ({ page }) => {
    await open(page, { width, codium: "founding", reports: true, email: EMAIL })
    await button(page, "Delete account…").click()
    const content = page.locator('[data-vxs-settings="content"]')
    await expect.poll(() => content.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
    const clipped = await view(page).evaluate((root) => {
      const edge = root.getBoundingClientRect()
      return [...root.querySelectorAll("button, input, dd, [data-part=state], [data-part=commit]")]
        .map((node) => ({ node, box: node.getBoundingClientRect() }))
        .filter((item) => item.box.left < edge.left - 0.5 || item.box.right > edge.right + 0.5)
        .map((item) => item.node.textContent)
    })
    expect(clipped).toEqual([])
  })
}

test("a plain browser says where the account is instead of checking for ever", async ({ page }) => {
  await open(page, { browser: true })
  await expect(view(page).getByRole("status")).toHaveText("Your Vector account is in the desktop app.")
  await expect(view(page).getByRole("button", { name: "Sign in to Vector" })).toHaveCount(0)
})

test("signing out, in and cancelling by keyboard leave the focus on the button that took its place", async ({
  page,
}) => {
  await open(page)
  await button(page, "Sign out").focus()
  await page.keyboard.press("Enter")
  await expect(button(page, "Sign in to Vector")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(button(page, "Cancel sign-in")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(button(page, "Sign in to Vector")).toBeFocused()
})
