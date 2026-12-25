// Settings › General, Providers, Appearance and Browser (U37): every control by mouse and by keyboard, the setting it
// writes, and that it is still there after a reload. The engine is a fake; no key is typed and no provider is called.
// Needs a development server (the board's sample data).
// Run: bunx playwright test e2e/signature/settings-u37.spec.ts
import { expect, test, type Page } from "@playwright/test"
import accountScenario from "../tools/signature-scenarios/account"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/settings-general"
import { settingsSample } from "../tools/signature-scenarios/settings"
import { seedSignature, signatureStorage } from "./flag"

type Json = Record<string, unknown>

/** As the engine saves it: a list merges key by key, anything else is replaced. */
function merge(target: Json, patch: Json): Json {
  return Object.fromEntries(
    Object.entries({ ...target, ...patch }).map(([key, value]) => {
      const before = target[key]
      if (!(key in patch) || typeof value !== "object" || !value || Array.isArray(value)) return [key, value]
      if (typeof before !== "object" || !before) return [key, value]
      return [key, merge(before as Json, value as Json)]
    }),
  )
}

/** The desktop's own rows (usage counts, the browser's profile), which a browser build draws from the sample only. */
function withUsageSharing(storage: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(storage).map(([key, value]) => {
      const sample = JSON.parse(value) as { settings: object }
      return [
        key,
        JSON.stringify({ ...sample, settings: { ...sample.settings, usageSharing: true, desktopBrowser: true } }),
      ]
    }),
  )
}

type Org = { orgID: string; orgName: string; accountID: string; active: boolean }

/** The engine's organizations; what the app asks to switch to is kept, and answered once `go` is done. */
async function organizations(page: Page, orgs: Org[], input: { fails?: boolean; go?: Promise<void> } = {}) {
  const switched: Json[] = []
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "*",
    "access-control-allow-headers": "*",
  }
  const answer = (body: unknown) => ({
    status: 200,
    headers,
    contentType: "application/json",
    body: JSON.stringify(body),
  })
  await page.route(/\/experimental\/console\/orgs(?:\?|$)/, (route) => route.fulfill(answer({ enabled: true, orgs })))
  await page.route(/\/experimental\/console\/switch(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fulfill(answer(true))
    const body = route.request().postDataJSON() as { orgID: string | null }
    switched.push(body)
    await input.go
    if (input.fails) return route.fulfill({ ...answer({}), status: 500 })
    orgs.forEach((org) => (org.active = org.orgID === body.orgID))
    return route.fulfill(answer(true))
  })
  return switched
}

async function open(page: Page, settings: string, orgs?: Org[]) {
  const engine = {
    config: {
      permission: {
        browser_external: { "*": "ask", "https://vectordev.ai": "allow", "http://localhost": "allow" },
        browser_interact: { "*": "ask", "https://vectordev.ai": "allow", "http://localhost": "allow" },
      },
    } as Json,
    patches: [] as Json[],
    removed: [] as string[],
    /** A provider goes off the list with its key (the sample's); otherwise this computer has it from elsewhere too. */
    goes: false,
  }
  const sample = scenario({ settings, board: "general" })
  // Nothing at work, or a save that reloads the engine asks first (settings-browser-stop.spec.ts).
  const setup = { ...sample, mock: { ...sample.mock, sessionStatus: {}, eventRetry: 100 } }
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "*",
    "access-control-allow-headers": "*",
  }
  await page.route(/\/global\/config(?:\?|$)/, (route) => {
    const request = route.request()
    if (request.method() === "PATCH") {
      engine.patches.push(request.postDataJSON())
      engine.config = merge(engine.config, request.postDataJSON())
    }
    return route.fulfill({ status: 200, headers, contentType: "application/json", body: JSON.stringify(engine.config) })
  })
  await page.route(/\/pty\/shells(?:\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      headers,
      contentType: "application/json",
      body: JSON.stringify([{ path: "/bin/zsh", name: "zsh", acceptable: true }]),
    }),
  )
  await page.route(/\/auth\/[^/?]+(?:\?|$)/, (route) => {
    if (route.request().method() === "DELETE") engine.removed.push(new URL(route.request().url()).pathname)
    if (engine.goes) return route.fallback()
    return route.fulfill({ status: 200, headers, contentType: "application/json", body: "true" })
  })
  const switched = orgs ? await organizations(page, orgs) : []
  // Seeded once: a reload keeps what the page saved.
  await page.addInitScript(
    (entries) => {
      for (const [key, value] of Object.entries(entries))
        if (localStorage.getItem(key) === null) localStorage.setItem(key, value)
    },
    signatureStorage({ storage: { ...setup.storage, ...withUsageSharing(settingsSample("general").storage ?? {}) } }),
  )
  const show = async () => {
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await page.locator("[data-vxs-sidebar]").waitFor({ state: "attached" })
    await page.keyboard.press("F9")
    await expect(page.locator('[data-vxs-settings="root"]')).toBeVisible()
  }
  await page.goto(setup.paths.session)
  await show()
  return {
    engine,
    switched,
    reload: async () => {
      await page.goto(setup.paths.session)
      await show()
    },
  }
}

const toggle = (page: Page, name: string) => page.getByRole("switch", { name })
const select = (page: Page, name: string) => page.getByRole("button", { name })

/** Picks the next option of a row's menu with the keyboard. */
async function keyboardPick(page: Page, name: string, option: string | RegExp, shown = option) {
  await select(page, name).focus()
  await page.keyboard.press("Enter")
  // This row's own menu: the one of the row before can still be fading out.
  const rows = page.getByRole("menu", { name }).getByRole("menuitemradio")
  // The menu moves the focus to a row itself once it is open; a key before that has nothing to move.
  const focused = () => rows.evaluateAll((all) => all.indexOf(document.activeElement as HTMLElement))
  await expect.poll(focused).toBeGreaterThanOrEqual(0)
  await page.keyboard.press("Home")
  await expect.poll(focused).toBe(0)
  // Of its own menu: the one before may still be fading out on the page.
  const wanted = page.getByRole("menu", { name }).getByRole("menuitemradio", { name: option, exact: true })
  const place = await wanted.evaluate((row) =>
    [...row.closest('[role="menu"]')!.querySelectorAll('[role="menuitemradio"]')].indexOf(row),
  )
  for (const row of Array.from({ length: place }, (_, index) => index + 1)) {
    await page.keyboard.press("ArrowDown")
    await expect.poll(focused).toBe(row)
  }
  await expect(wanted).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(select(page, name)).toContainText(shown)
}

async function mousePick(page: Page, name: string, option: string, shown = option) {
  await select(page, name).click()
  await page.getByRole("menuitemradio", { name: option, exact: true }).click()
  await expect(select(page, name)).toContainText(shown)
}

test("General: every control changes its setting and survives a reload", async ({ page }) => {
  const app = await open(page, "general")
  await mousePick(page, "Follow-up behavior", "Queue")
  await mousePick(page, "Stop button", "Stop the main turn and its helpers")
  // The row says the path too, as two shells can have one name.
  await mousePick(page, "Terminal Shell", "zsh /bin/zsh", "zsh")
  await expect.poll(() => app.engine.patches.at(-1)).toEqual({ shell: "zsh" })
  for (const name of ["Share crash diagnostics", "Automatic model routing", "LLM-as-a-judge"]) {
    await expect(toggle(page, name)).not.toBeChecked()
    await toggle(page, name).locator("xpath=..").click()
    await expect(toggle(page, name)).toBeChecked()
  }
  await mousePick(page, "Tasks the judge checks", "Every task that changes files")
  await expect(toggle(page, "Share usage counts")).toBeChecked()
  await toggle(page, "Share usage counts").focus()
  await page.keyboard.press("Space")
  await expect(toggle(page, "Share usage counts")).not.toBeChecked()

  await app.reload()
  await expect(select(page, "Follow-up behavior")).toContainText("Queue")
  await expect(select(page, "Stop button")).toContainText("Stop the main turn and its helpers")
  await expect(select(page, "Terminal Shell")).toContainText("zsh")
  await expect(select(page, "Tasks the judge checks")).toContainText("Every task that changes files")
  for (const name of ["Share crash diagnostics", "Automatic model routing", "LLM-as-a-judge"])
    await expect(toggle(page, name)).toBeChecked()

  await keyboardPick(page, "Follow-up behavior", /^Steer/, "Steer")
  await keyboardPick(page, "Stop button", "Stop the main turn")
  await keyboardPick(page, "Tasks the judge checks", "Large tasks")
  await keyboardPick(page, "Terminal Shell", "Auto (Default)")
  for (const name of ["Share crash diagnostics", "Automatic model routing", "LLM-as-a-judge"]) {
    await toggle(page, name).focus()
    await page.keyboard.press("Space")
    await expect(toggle(page, name)).not.toBeChecked()
  }
})

test("General: Restore default settings works by keyboard and by mouse", async ({ page }) => {
  const app = await open(page, "general")
  const restore = page.getByRole("button", { name: "Restore default settings" })
  await mousePick(page, "Follow-up behavior", "Queue")
  const confirm = page.getByRole("group", { name: "Confirm restore" })
  await restore.press("Enter")
  await expect(confirm).toBeInViewport({ ratio: 1 })
  await confirm.getByRole("button", { name: "Cancel" }).press("Enter")
  await expect(confirm).toHaveCount(0)
  await expect(restore).toBeFocused()
  await expect(select(page, "Follow-up behavior")).toContainText("Queue")
  await restore.press("Enter")
  await confirm.getByRole("button", { name: "Restore", exact: true }).press("Enter")
  await expect(select(page, "Follow-up behavior")).toContainText("Steer")
  await mousePick(page, "Follow-up behavior", "Queue")
  // Crash diagnostics are kept outside the settings store and go back to off with the rest.
  await toggle(page, "Share crash diagnostics").locator("xpath=..").click()
  await expect(toggle(page, "Share crash diagnostics")).toBeChecked()
  await restore.click()
  await confirm.getByRole("button", { name: "Restore", exact: true }).click()
  await expect(select(page, "Follow-up behavior")).toContainText("Steer")
  await expect(toggle(page, "Share crash diagnostics")).not.toBeChecked()
  await app.reload()
  await expect(select(page, "Follow-up behavior")).toContainText("Steer")
})

test("Providers: disconnect removes the saved key, and every Connect opens the new dialog", async ({ page }) => {
  const app = await open(page, "providers")
  const dialog = page.getByRole("dialog")
  const custom = page.locator('[data-component="custom-provider-section"]').getByRole("button", { name: "Connect" })
  const popular = page.locator('[data-section="vxs.settings.providers.popular"]').getByRole("button")
  await expect(popular).toHaveCount(4)
  for (const button of [popular.first(), popular.last(), custom]) {
    await button.click()
    await expect(dialog).toHaveAttribute("data-onboarding", /./)
    await page.keyboard.press("Escape")
    await expect(dialog).toHaveCount(0)
    await button.focus()
    await page.keyboard.press("Enter")
    await expect(dialog).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-vxs-settings="root"]')).toBeVisible()
  }
  const disconnect = page.getByRole("button", { name: "Disconnect" })
  await expect(disconnect).toHaveCount(1)
  await disconnect.click()
  await expect.poll(() => app.engine.removed.length).toBe(1)
  await disconnect.focus()
  await page.keyboard.press("Enter")
  await expect.poll(() => app.engine.removed.length).toBe(2)
  expect(app.engine.removed.every((path) => path.endsWith("/auth/your-api-key"))).toBe(true)
  // The fake engine still lists it (as one set up on the computer would be): the row says so.
  await expect(page.getByText("Removed your saved", { exact: false })).toBeVisible()
})

test("Providers: a disconnected provider keeps its row, with Connect, until the page is left", async ({ page }) => {
  const app = await open(page, "providers")
  app.engine.goes = true
  const rows = page.locator('[data-component="connected-providers-section"]').getByRole("listitem")
  await expect(rows).toHaveCount(3)
  await page.getByRole("button", { name: "Disconnect Your API key" }).focus()
  await page.keyboard.press("Enter")
  await expect(rows.nth(1)).toContainText("Not connected")
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(1)).toContainText("Your API key")
  // The keyboard goes on to what took the button's place, and comes back to it from the dialog.
  const connect = rows.nth(1).getByRole("button", { name: "Connect Your API key" })
  await expect(connect).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog").getByRole("textbox")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(connect).toBeFocused()
  await app.reload()
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: "Not connected" })).toHaveCount(0)
})

// One test for each group of rows: every reload starts the whole app again, and four in one took a slow computer a minute.
test("Appearance: the window's frame and the sidebar's glass change it and survive a reload", async ({ page }) => {
  const app = await open(page, "appearance")
  const root = page.locator("html")
  const frame = (name: string) => page.getByRole("button", { name, exact: true })
  await frame("Inset card").click()
  await expect(root).toHaveAttribute("data-vxs-window", "inset")
  await toggle(page, "Translucent sidebar").locator("xpath=..").click()
  await expect(root).toHaveAttribute("data-vxs-glass", "off")

  await app.reload()
  await expect(root).toHaveAttribute("data-vxs-window", "inset")
  await expect(root).toHaveAttribute("data-vxs-glass", "off")
  await expect(frame("Inset card")).toHaveAttribute("aria-pressed", "true")

  await frame("Inset card").focus()
  await page.keyboard.press("ArrowLeft")
  await page.keyboard.press("Enter")
  await expect(frame("Flush")).toHaveAttribute("aria-pressed", "true")
  await expect(root).not.toHaveAttribute("data-vxs-window", "inset")
  await toggle(page, "Translucent sidebar").focus()
  await page.keyboard.press("Space")
  await expect(root).not.toHaveAttribute("data-vxs-glass", "off")
})

test("Appearance: the density and what stays of a hidden sidebar survive a reload", async ({ page }) => {
  const app = await open(page, "appearance")
  const density = (name: string) => page.getByRole("button", { name, exact: true })
  await density("Compact").click()
  await expect(density("Compact")).toHaveAttribute("aria-pressed", "true")
  await mousePick(page, "When the sidebar is hidden", "Show a slim rail")
  await app.reload()
  await expect(density("Compact")).toHaveAttribute("aria-pressed", "true")
  await expect(select(page, "When the sidebar is hidden")).toContainText("Show a slim rail")
  await density("Comfortable").focus()
  await page.keyboard.press("Enter")
  await expect(density("Comfortable")).toHaveAttribute("aria-pressed", "true")
  await keyboardPick(page, "When the sidebar is hidden", "Hide completely")
})

test("Appearance: open sessions as tabs come and go, and survive a reload", async ({ page }) => {
  const app = await open(page, "appearance")
  const tabs = toggle(page, "Show open sessions as tabs")
  const strip = page.getByRole("navigation", { name: "Open sessions" })
  await expect(strip).toHaveCount(0)
  // Settings takes the whole window, without the strip: it is there on the way back.
  const back = async () => {
    await page.keyboard.press("Escape")
    await expect(page.locator('[data-vxs-settings="root"]')).toHaveCount(0)
  }
  await tabs.press("Space")
  await expect(tabs).toBeChecked()
  await expect(strip).toHaveCount(0)
  await back()
  await expect(strip.getByRole("button", { name: /^Close / })).not.toHaveCount(0)
  await app.reload()
  await expect(tabs).toBeChecked()
  await tabs.locator("xpath=..").click()
  await expect(tabs).not.toBeChecked()
  await back()
  await expect(page.locator('[data-component="prompt-input"]')).toBeVisible()
  await expect(strip).toHaveCount(0)
})

test("Escape leaves Settings also while the menu of a pick is still fading out", async ({ page }) => {
  await open(page, "appearance")
  await page.addStyleTag({ content: '[role="menu"][data-closed] { animation-duration: 20s !important }' })
  await select(page, "When the sidebar is hidden").press("Enter")
  await page.getByRole("menuitemradio", { name: "Show a slim rail", exact: true }).press("Enter")
  await expect(page.locator('[role="menu"][data-closed]')).toHaveCount(1)
  await expect(page.locator('[role="menu"] :focus')).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(page.locator('[data-vxs-settings="root"]')).toHaveCount(0)
})

test("Space on a switch counts also when the menu before it goes while the key is down", async ({ page }) => {
  await open(page, "general")
  await page.addStyleTag({ content: '[role="menu"][data-closed] { animation-duration: 1s !important }' })
  await select(page, "Follow-up behavior").press("Enter")
  await page.getByRole("menuitemradio", { name: "Queue", exact: true }).press("Enter")
  const crash = toggle(page, "Share crash diagnostics")
  await crash.focus()
  await page.keyboard.down("Space")
  await expect(page.locator('[role="menu"][data-closed]')).toHaveCount(1)
  await expect(page.locator('[role="menu"]')).toHaveCount(0)
  await page.waitForTimeout(100)
  await expect(crash).toBeFocused()
  await page.keyboard.up("Space")
  await expect(crash).toBeChecked()
})

test("Browser: each choice is a permission rule that survives a reload", async ({ page }) => {
  const app = await open(page, "browser")
  const rules = () => app.engine.config.permission as Record<string, Record<string, string> | string>
  const use = toggle(page, "Vector can use the browser")
  await use.locator("xpath=..").click()
  await expect.poll(() => rules().browser).toBe("deny")
  await expect(select(page, "New sites")).toBeDisabled()
  await use.focus()
  await page.keyboard.press("Space")
  await expect.poll(() => rules().browser).toBe("allow")

  await mousePick(page, "New sites", "Block")
  await expect.poll(() => rules().browser_external).toMatchObject({ "*": "deny" })
  await mousePick(page, "Access for vectordev.ai", "Read only")
  await expect
    .poll(() => rules().browser_interact)
    .toMatchObject({ "https://vectordev.ai": "deny", "http://localhost": "allow" })
  await expect(select(page, "Access for localhost")).toBeDisabled()

  await app.reload()
  await expect(select(page, "New sites")).toContainText("Block")
  await expect(select(page, "Access for vectordev.ai")).toContainText("Read only")
  await keyboardPick(page, "New sites", "Allow")
  await keyboardPick(page, "Access for vectordev.ai", "Blocked")

  // Remove means "ask again", so it is off while new sites are not asked about.
  await expect(page.getByRole("button", { name: "Remove vectordev.ai" })).toBeDisabled()
  await keyboardPick(page, "New sites", /^Ask/, "Ask")
  await page.getByRole("button", { name: "Remove vectordev.ai" }).click()
  await expect(select(page, "Access for vectordev.ai")).toHaveCount(0)
  await page.getByRole("button", { name: "Remove localhost" }).focus()
  await page.keyboard.press("Enter")
  await expect(page.getByText("No sites yet.")).toBeVisible()
  await app.reload()
  await expect(page.getByText("No sites yet.")).toBeVisible()
})

/** Clicks a link put into a stand-in transcript, with a stand-in for the desktop's browser, and says where it went. */
function clickTranscriptLink(page: Page, modifier: boolean, kind = "external-link") {
  return page.evaluate(
    ({ ctrlKey, kind }) => {
      const seen: string[] = []
      Object.assign(window, {
        api: { runBrowserAgent: async (input: { command: string; url: string }) => void seen.push(input.url) },
      })
      window.open = () => {
        seen.push("default browser")
        return null
      }
      const turn = document.body.appendChild(document.createElement("div"))
      turn.dataset.component = "session-turn"
      const link = turn.appendChild(document.createElement("a"))
      link.href = "https://docs.example.com/page"
      link.className = kind
      // Stops the test browser from leaving the page when nothing else takes the click.
      link.addEventListener("click", (event) => event.preventDefault())
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey }))
      turn.remove()
      return seen
    },
    { ctrlKey: modifier, kind },
  )
}

test("Browser: the profile rows ask before clearing, and links open where chosen", async ({ page }) => {
  const app = await open(page, "browser")
  const remember = toggle(page, "Remember sign-ins between sessions")
  await expect(remember).toBeChecked()
  await remember.focus()
  await page.keyboard.press("Space")
  await expect(remember).not.toBeChecked()
  await expect(page.getByText("What is saved now is cleared the next time Vector starts.")).toBeVisible()
  await remember.locator("xpath=..").click()
  await expect(remember).toBeChecked()

  const clear = page.getByRole("button", { name: "Clear browsing data…" })
  const confirm = page.getByRole("group", { name: "Confirm clear browsing data" })
  await clear.click()
  await confirm.getByRole("button", { name: "Cancel" }).click()
  await expect(confirm).toHaveCount(0)
  await clear.focus()
  await page.keyboard.press("Enter")
  await confirm.getByRole("button", { name: "Clear" }).focus()
  await page.keyboard.press("Enter")
  await expect(confirm).toHaveCount(0)
  await expect(clear).toBeFocused()

  await expect(select(page, "Open external links in")).toContainText("Your default browser")
  // Left alone, a plain click on a message's link is not taken over; a tool output's link, which nothing else would
  // open in the desktop app, goes to the default browser.
  expect(await clickTranscriptLink(page, false)).toEqual([])
  expect(await clickTranscriptLink(page, false, "web-results-link")).toEqual(["default browser"])
  // Ctrl picks Vector for one click, so the click is taken. Settings covers the session here and there is no side panel
  // to show the page in, so it opens elsewhere and never behind the user's back (browser.spec.ts has it with a panel).
  expect(await clickTranscriptLink(page, true)).toEqual(["default browser"])
  await mousePick(page, "Open external links in", "Vector")
  await app.reload()
  await expect(select(page, "Open external links in")).toContainText("Vector")
  // Now a plain click is taken too, which was left alone above.
  expect(await clickTranscriptLink(page, false)).toEqual(["default browser"])
  await keyboardPick(page, "Open external links in", "Your default browser")

  const check = toggle(page, "Check changes in the browser after each edit")
  await expect(check).not.toBeChecked()
  await check.press("Space")
  await expect.poll(() => app.engine.patches.at(-1)).toEqual({ experimental: { browser_check: true } })
  await app.reload()
  await expect(check).toBeChecked()
  await check.locator("xpath=..").click()
  await expect.poll(() => app.engine.patches.at(-1)).toEqual({ experimental: { browser_check: false } })
})

test("Browser: the repository's dev server is listed, stops and starts", async ({ page }) => {
  await open(page, "browser")
  const servers = page.getByRole("list", { name: "Local servers" })
  await expect(servers).toContainText("localhost:4321 · pnpm dev")
  await expect(servers).toContainText("Running")
  // The sample stands in for a server Vector started.
  const stop = servers.getByRole("button", { name: "Stop vectordev.ai web" })
  await stop.focus()
  await page.keyboard.press("Enter")
  await expect(servers).toContainText("Stopped")
  const start = servers.getByRole("button", { name: "Start vectordev.ai web" })
  await expect(start).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(servers).toContainText("Running")
  await expect(stop).toBeFocused()
  await expect(page.getByText("vectordev.ai web started on localhost:4321.")).toBeVisible()
})

/** Picks a row of the open menu by keyboard. A menu that has just opened still takes the focus to its checked row. */
async function keyboardRow(page: Page, name: string) {
  const row = page.getByRole("menuitemradio", { name })
  await expect(async () => {
    await row.focus()
    await page.waitForTimeout(100)
    await expect(row).toBeFocused({ timeout: 100 })
  }).toPass()
  await page.keyboard.press("Enter")
}

/** Settings › Account with the organizations this account belongs to; what the app asks to switch to is kept. */
async function account(page: Page, orgs: Org[], input: { fails?: boolean; go?: Promise<void> } = {}) {
  const setup = accountScenario({ settings: "account" })
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { storage: setup.storage })
  const switched = await organizations(page, orgs, input)
  const show = async () => {
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await page.locator("[data-vxs-sidebar]").waitFor({ state: "attached" })
    await page.keyboard.press("F9")
    await expect(page.getByRole("heading", { level: 1, name: "Account" })).toBeVisible()
  }
  await page.goto(setup.paths.session)
  await show()
  return { switched, show }
}

test("an account in no organization sees no Organization part", async ({ page }) => {
  await account(page, [])
  await expect(page.getByRole("heading", { name: "Delete account" })).toBeVisible()
  await expect(page.getByRole("heading", { name: "Organization" })).toHaveCount(0)
  await expect(page.getByText("Settings from")).toHaveCount(0)
})

test("an account in an organization chooses whose settings it uses", async ({ page }) => {
  const { switched, show } = await account(page, [
    { orgID: "org_1", orgName: "Acme", accountID: "acc_1", active: true },
    { orgID: "org_2", orgName: "Globex", accountID: "acc_1", active: false },
  ])
  const select = page.getByRole("button", { name: /^Settings from/ })
  await expect(select).toContainText("Acme")
  await select.click()
  await page.getByRole("menuitemradio", { name: "Personal" }).click()
  await expect(select).toContainText("Personal")
  await expect(select).toBeEnabled()
  await select.press("Enter")
  await keyboardRow(page, "Globex")
  await expect(select).toContainText("Globex")
  expect(switched.map((body) => body.orgID)).toEqual([null, "org_2"])
  await page.reload()
  await show()
  await expect(page.getByRole("button", { name: /^Settings from/ })).toContainText("Globex")
})

test("a switch the server does not confirm says so and keeps what was active", async ({ page }) => {
  await account(page, [{ orgID: "org_1", orgName: "Acme", accountID: "acc_1", active: true }], {
    fails: true,
  })
  const select = page.getByRole("button", { name: /^Settings from/ })
  await select.click()
  await page.getByRole("menuitemradio", { name: "Personal" }).click()
  await expect(page.getByRole("alert").filter({ hasText: "Vector could not confirm the switch." })).toBeVisible()
  await expect(select).toContainText("Acme")
})

test("Browser: Remember sign-ins claims nothing when its value could not be read", async ({ page }) => {
  await page.addInitScript(() =>
    Object.assign(window, {
      __vectorE2E: {
        computer: {},
        browserProfile: {
          remembers: () => Promise.reject(new Error("unreadable")),
          setRemember: () => Promise.resolve(),
          clear: () => Promise.resolve(),
        },
      },
    }),
  )
  await open(page, "browser")
  const remember = toggle(page, "Remember sign-ins between sessions")
  await expect(
    page.getByText("Vector could not read this setting. Open this page again to try once more."),
  ).toBeVisible()
  await expect(remember).toBeDisabled()
  await expect(remember).not.toBeChecked()
})

const TWO_ORGS = (): Org[] => [
  { orgID: "org_1", orgName: "Acme", accountID: "acc_1", active: true },
  { orgID: "org_2", orgName: "Globex", accountID: "acc_1", active: false },
]

test("another organization cannot be chosen while a switch is on its way", async ({ page }) => {
  const go = Promise.withResolvers<void>()
  const { switched } = await account(page, TWO_ORGS(), { go: go.promise })
  const select = page.getByRole("button", { name: /^Settings from/ })
  await select.press("Enter")
  await keyboardRow(page, "Globex")
  await expect(select).toBeDisabled()
  await expect.poll(() => switched.length).toBe(1)
  go.resolve()
  await expect(select).toContainText("Globex")
  // The keyboard is back on it, and the way back is open.
  await expect(select).toBeEnabled()
  await expect(select).toBeFocused()
  await page.keyboard.press("Enter")
  await keyboardRow(page, "Acme")
  await expect(select).toContainText("Acme")
  expect(switched.map((body) => body.orgID)).toEqual(["org_2", "org_1"])
})

test("a browser, which has no Account page, chooses the organization under the providers", async ({ page }) => {
  // The pages a browser really has, not the board's.
  await page.addInitScript(() => localStorage.setItem("vector.signature.sample.v1", "{}"))
  const { switched } = await open(page, "providers", TWO_ORGS())
  await expect(page.getByRole("heading", { level: 1, name: "Providers" })).toBeVisible()
  const choice = page.getByRole("button", { name: /^Settings from/ })
  await expect(choice).toContainText("Acme")
  await choice.click()
  await page.getByRole("menuitemradio", { name: "Personal" }).click()
  await expect(choice).toContainText("Personal")
  expect(switched.map((body) => body.orgID)).toEqual([null])
  await page.getByRole("searchbox", { name: "Search settings" }).fill("organization")
  await expect(page.getByRole("button", { name: "Providers & keys" })).toBeVisible()
})

test("with an Account page the organization stands only there", async ({ page }) => {
  await account(page, TWO_ORGS())
  await expect(page.getByRole("button", { name: /^Settings from/ })).toBeVisible()
  const search = page.getByRole("searchbox", { name: "Search settings" })
  await search.fill("organization")
  await expect(page.getByRole("button", { name: "Account", exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "Providers & keys" })).toHaveCount(0)
  await search.fill("")
  await page.getByRole("button", { name: "Providers & keys" }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Providers" })).toBeVisible()
  await expect(page.getByRole("heading", { name: "Popular providers" })).toBeVisible()
  await expect(page.getByRole("button", { name: /^Settings from/ })).toHaveCount(0)
})
