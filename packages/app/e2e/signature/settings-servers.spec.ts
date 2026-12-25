// Settings, Environment & servers, Repository trust and Spend limits (U40B): which call every control makes, that each
// setting outlives a reload, and that a server's password is never on the page. The servers, the keychain, WSL and the
// spend ledger are fakes (signature-scenarios/settings-servers.ts). F9 opens Settings.
// Needs a development server. Run: bunx playwright test e2e/signature/settings-servers.spec.ts (CI only).
import { base64Encode } from "@vectordevai/core/util/encode"
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, {
  AGENT_WORKSPACE,
  BUILD_BOX,
  BUILD_BOX_ONLINE,
  SAVED,
  SPARE_BOX,
  THIS_COMPUTER,
  TRUST_WORKSPACE,
  type SettingsServersOptions,
} from "../tools/signature-scenarios/settings-servers"
import { installDoorFixtures } from "./doors-fixture"
import { signatureStorage } from "./flag"

type Input = SettingsServersOptions & {
  settings?: "servers" | "trust" | "spend"
  on?: boolean
  width?: number
  sidebar?: number
}

/** Starts the app with the fakes, on the session (on Home when no repository was ever opened). */
async function start(page: Page, input: Input = {}) {
  const setup = scenario({ ...input, settings: input.settings ?? "servers" })
  await page.setViewportSize({ width: input.width ?? 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  // Written once per tab, so a reload finds what the app saved and not the seed again.
  await page.addInitScript(
    (entries) => {
      if (sessionStorage.getItem("vector.e2e.seeded")) return
      sessionStorage.setItem("vector.e2e.seeded", "1")
      Object.entries(entries).forEach((entry) => localStorage.setItem(entry[0], entry[1]))
    },
    signatureStorage({
      on: input.on ?? true,
      // The status chip is off until a person asks for it.
      settings: { general: { showStatus: true } },
      storage: {
        ...setup.storage,
        "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "expanded", width: input.sidebar ?? 383 }),
      },
    }),
  )
  await page.goto(input.trust === "no-repository" ? setup.paths.home : setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

async function show(page: Page) {
  await page.locator("[data-vxs-sidebar]").waitFor({ state: "attached" })
  await page.keyboard.press("F9")
  await expect(root(page).getByRole("heading", { level: 1 })).toBeVisible()
}

async function open(page: Page, input: Input = {}) {
  await start(page, input)
  await show(page)
}

/** Settings has the whole window and its own address, so a reload comes back to the same page. */
async function reopen(page: Page) {
  await page.reload()
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(root(page).getByRole("heading", { level: 1 })).toBeVisible()
}

const root = (page: Page) => page.locator('[data-vxs-settings="content"]')
const button = (page: Page, name: string) => root(page).getByRole("button", { name, exact: true })
const row = (page: Page, name: string) => root(page).getByRole("listitem").filter({ hasText: name })
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true })
const field = (page: Page, name: string) => page.getByRole("dialog").getByLabel(name, { exact: true })

async function pick(page: Page, server: string, item: string) {
  await button(page, `Options for ${server}`).click()
  await page.getByRole("menuitem", { name: item, exact: true }).click()
}

const calls = (page: Page, name: string) =>
  page.evaluate(
    (name) =>
      (window as unknown as { settingsFake: { calls: unknown[][] } }).settingsFake.calls
        .filter((call) => call[0] === name)
        .map((call) => call.slice(1)),
    name,
  )

type Saved = { displayName?: string; http: { url: string; username?: string; password?: string } }
const stored = (page: Page) =>
  page.evaluate(
    () => (JSON.parse(localStorage.getItem("vector.global.dat:server") ?? "{}") as { list: unknown[] }).list,
  ) as Promise<Saved[]>
const server = async (page: Page, url: string) => (await stored(page)).find((item) => item.http.url === url)
const defaultServer = (page: Page) => page.evaluate(() => localStorage.getItem("vector.settings.dat:defaultServerUrl"))

const column = (page: Page, name: "While you watch" | "Left alone") => root(page).getByRole("group", { name })
const cap = (page: Page, name: "While you watch" | "Left alone", label: string) =>
  column(page, name).getByRole("textbox", { name: label, exact: true })

/** Everything a person, a screen reader or a log could read. The words of a field count, whatever its type. */
function watchSecrets(page: Page) {
  const seen: string[] = []
  page.on("console", (message) => seen.push(message.text()))
  page.on("pageerror", (error) => seen.push(String(error)))
  page.on("request", (request) => seen.push(request.url()))
  return async (secret: string) => {
    const shown = await page.evaluate(() => [
      document.documentElement.outerHTML,
      location.href,
      document.title,
      ...[...document.querySelectorAll("input, textarea")].map((item) => (item as HTMLInputElement).value),
    ])
    expect([...seen, ...shown].filter((text) => text.includes(secret))).toEqual([])
  }
}

test.describe("Manage servers in the status chip", () => {
  const chip = (page: Page) => page.getByRole("button", { name: /^Status: / })
  const manage = (page: Page) => page.getByRole("button", { name: "Manage servers", exact: true })

  test("opens the page and closes the popover", async ({ page }) => {
    await start(page)
    await chip(page).click()
    await page.getByRole("tab", { name: "Servers", exact: true }).click()
    await manage(page).click()
    await expect(page).toHaveURL(/\/place\/settings\/servers$/)
    await expect(root(page).getByRole("heading", { level: 1, name: "Servers", exact: true })).toBeVisible()
    await expect(manage(page)).toHaveCount(0)
  })

  // The same with a stand-in for the page, so the chip is proved apart from it.
  test("goes through the door, by keyboard", async ({ page }) => {
    await installDoorFixtures(page, { settings: ["servers"] })
    await start(page)
    await chip(page).press("Enter")
    await page.getByRole("tab", { name: "MCP", exact: true }).press("ArrowLeft")
    await expect(page.getByRole("tab", { name: "Servers", exact: true })).toBeFocused()
    await manage(page).press("Enter")
    await expect(page.locator('[data-door="page:servers"]')).toBeVisible()
    await expect(manage(page)).toHaveCount(0)
    await expect(page.getByRole("dialog")).toHaveCount(0)
  })

  test("with the switch off the popover is today's", async ({ page }) => {
    await installDoorFixtures(page, { settings: ["servers"] })
    await start(page, { on: false })
    await page.getByRole("button", { name: "Status", exact: true }).click()
    await expect(page.getByRole("tab", { name: /MCP$/ })).toBeVisible()
    await expect(page.getByRole("tab")).toHaveCount(3)
    await expect(manage(page)).toHaveCount(0)
  })
})

test.describe("Environment & servers", () => {
  test("lists the servers with their health, and searches them", async ({ page }) => {
    await open(page)
    await expect(row(page, "This Mac")).toContainText("v2.0.0 · vector")
    await expect(row(page, "This Mac")).toContainText("Default")
    await expect(row(page, "build-box")).toContainText("Offline")
    await root(page).getByLabel("Search servers").fill("build")
    await expect(root(page).getByRole("listitem")).toHaveCount(1)
    await root(page).getByLabel("Search servers").fill("nothing like it")
    await expect(root(page).getByText("No results found")).toBeVisible()
  })

  test("one server keeps the search, as on the board", async ({ page }) => {
    await open(page, { servers: "single" })
    await expect(root(page).getByRole("listitem")).toHaveCount(1)
    await expect(root(page).getByLabel("Search servers")).toBeVisible()
  })

  test("the default server is set, taken away and kept", async ({ page }) => {
    // It loads the app three times.
    test.slow()
    await open(page)
    await pick(page, "build-box", "Set as default")
    await expect(row(page, "build-box")).toContainText("Default")
    expect(await defaultServer(page)).toBe(BUILD_BOX)
    await pick(page, "build-box", "Remove default")
    await expect(root(page).getByText("Default", { exact: true })).toHaveCount(0)
    expect(await defaultServer(page)).toBeNull()
    await reopen(page)
    await expect(root(page).getByText("Default", { exact: true })).toHaveCount(0)
    await pick(page, "This Mac", "Set as default")
    await expect(row(page, "This Mac")).toContainText("Default")
    await reopen(page)
    await expect(row(page, "This Mac")).toContainText("Default")
    expect(await defaultServer(page)).toBe(THIS_COMPUTER)
  })

  test("deletes a server by keyboard, and the focus stays on the page", async ({ page }) => {
    await open(page)
    await button(page, "Options for build-box").press("Enter")
    await page.getByRole("menuitem", { name: "Delete", exact: true }).press("Enter")
    await expect(row(page, "build-box")).toHaveCount(0)
    await expect.poll(async () => (await stored(page)).map((item) => item.http.url)).toEqual([THIS_COMPUTER])
    await expect.poll(() => root(page).evaluate((node) => node.contains(document.activeElement))).toBe(true)
    await reopen(page)
    await expect(row(page, "This Mac")).toBeVisible()
    await expect(row(page, "build-box")).toHaveCount(0)
  })

  test("adds a server after checking it", async ({ page }) => {
    await open(page)
    await button(page, "Add server").click()
    await expect(field(page, "Server address")).toBeFocused()
    await field(page, "Server address").press("Enter")
    await expect(dialog(page, "Add server")).toContainText("Enter a server address to continue")
    await field(page, "Server address").fill("http://build-box.local:5000")
    await expect(dialog(page, "Add server")).toContainText("Could not connect to server")
    await field(page, "Server address").fill(SPARE_BOX)
    await expect(dialog(page, "Add server")).toContainText("Server is reachable")
    await field(page, "Server name (optional)").fill("Spare")
    await field(page, "Server name (optional)").press("Enter")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(row(page, "Spare")).toContainText("v2.0.0")
    // Without a password the username is not saved, as today.
    expect(await server(page, SPARE_BOX)).toEqual({ type: "http", displayName: "Spare", http: { url: SPARE_BOX } })
    await reopen(page)
    await expect(row(page, "Spare")).toBeVisible()
  })

  test("Cancel and Escape save nothing and give the focus back", async ({ page }) => {
    await open(page)
    await button(page, "Add server").click()
    await field(page, "Server address").fill(SPARE_BOX)
    await dialog(page, "Add server").getByRole("button", { name: "Cancel", exact: true }).click()
    await expect(button(page, "Add server")).toBeFocused()
    await pick(page, "build-box", "Edit")
    await field(page, "Server name (optional)").fill("Renamed")
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(button(page, "Options for build-box")).toBeFocused()
    // Escape closed the dialog alone, not Settings.
    await expect(root(page)).toBeVisible()
    expect(await stored(page)).toHaveLength(2)
    expect((await server(page, BUILD_BOX))?.displayName).toBe("build-box")
  })

  // Both presses start before the first is answered: no letter waits for the menu to be gone.
  for (const how of ["Enter", "a click"] as const)
    test(`letters typed right behind ${how} on Edit are all in the address`, async ({ page }) => {
      await open(page)
      const address = (await server(page, BUILD_BOX))!.http.url
      await button(page, "Options for build-box").click()
      await page.getByRole("menuitem", { name: "Edit", exact: true }).hover()
      const pick = how === "Enter" ? page.keyboard.press("Enter") : page.mouse.down().then(() => page.mouse.up())
      if (how === "a click") await pick
      // "D" and "R" are rows of the menu too. A space presses the button that has the focus.
      await Promise.all([pick, page.keyboard.type("Do Remote")])
      const typed = field(page, "Server address")
      await expect(typed).toBeFocused()
      expect((await typed.inputValue()).replace("Do Remote", "")).toBe(address)
      expect(await typed.inputValue()).toContain("Do Remote")
      await page.keyboard.press("Escape")
      await expect(page.getByRole("dialog")).toHaveCount(0)
      await expect(button(page, "Options for build-box")).toBeFocused()
      expect(await stored(page)).toHaveLength(2)
    })

  test("WSL servers keep their rows and their actions", async ({ page }) => {
    await open(page, { wsl: true })
    await expect(row(page, "Ubuntu")).toContainText("WSL")
    await pick(page, "Ubuntu", "Retry start")
    await expect.poll(() => calls(page, "wsl.startServer")).toEqual([["wsl:Ubuntu"]])
    await row(page, "Debian")
      .getByRole("button", { name: /Update Vector/ })
      .click()
    await expect.poll(() => calls(page, "wsl.installVector")).toEqual([["Debian"]])
    await pick(page, "Ubuntu", "Delete")
    await expect.poll(() => calls(page, "wsl.removeServer")).toEqual([["wsl:Ubuntu"]])
    await expect(row(page, "Ubuntu")).toHaveCount(0)
    await button(page, "Add server").click()
    await expect(page.getByRole("menuitem", { name: "Add WSL server", exact: true })).toBeVisible()
  })

  test("with the switch off the menus of today's page open above its window", async ({ page }) => {
    await start(page, { on: false, wsl: true })
    await page.getByRole("button", { name: "Settings", exact: true }).first().click()
    const settings = page.getByRole("dialog")
    await settings.getByRole("tab", { name: "Environment & servers" }).click()
    await settings.getByRole("button", { name: "Add server", exact: true }).click()
    await page.getByRole("menuitem", { name: "Add WSL server", exact: true }).click()
    const add = page.getByRole("dialog", { name: "Add WSL server" })
    await expect(add).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(add).toHaveCount(0)
    await settings
      .locator(".settings-v2-servers-row", { hasText: "Ubuntu" })
      .getByRole("button", { name: "More options" })
      .click()
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click()
    await expect.poll(() => calls(page, "wsl.removeServer")).toEqual([["wsl:Ubuntu"]])
  })
})

test.describe("a server's password", () => {
  const password = (page: Page) => field(page, "Password (optional)")
  const save = (page: Page) => dialog(page, "Edit server").getByRole("button", { name: "Save", exact: true }).click()
  const choice = (page: Page, name: string) => dialog(page, "Edit server").getByRole("button", { name, exact: true })

  test("a saved one is said to be there, not shown, and kept when left alone", async ({ page }) => {
    const hidden = watchSecrets(page)
    await open(page, { servers: "online" })
    await hidden(SAVED.password)
    await pick(page, "build-box", "Edit")
    await expect(choice(page, "Password set")).toHaveAttribute("aria-pressed", "true")
    await expect(password(page)).toHaveValue("")
    await expect(password(page)).toHaveAttribute("type", "password")
    // Said in the field itself or in the text that describes it.
    const said = await password(page).evaluate((node) =>
      [
        node.getAttribute("placeholder"),
        ...(node.getAttribute("aria-describedby") ?? "")
          .split(" ")
          .map((id) => document.getElementById(id)?.textContent),
      ].join(" "),
    )
    expect(said).toMatch(/password is saved/i)
    await expect(dialog(page, "Edit server").getByRole("button", { name: /show|reveal/i })).toHaveCount(0)
    await hidden(SAVED.password)
    await field(page, "Server name (optional)").fill("Build box")
    // build-box answers to the saved password only, so this save also proves which one was sent.
    await save(page)
    await expect(row(page, "Build box")).toContainText("v2.0.0")
    expect(await server(page, BUILD_BOX_ONLINE)).toMatchObject({ displayName: "Build box", http: SAVED })
    await hidden(SAVED.password)
  })

  test("typed and cleared again, the saved one is kept", async ({ page }) => {
    await open(page, { servers: "online" })
    await pick(page, "build-box", "Edit")
    await password(page).fill("changed my mind")
    await password(page).fill("")
    await field(page, "Server name (optional)").fill("Build box")
    await save(page)
    await expect(row(page, "Build box")).toBeVisible()
    expect((await server(page, BUILD_BOX_ONLINE))?.http.password).toBe(SAVED.password)
  })

  test("a new one replaces it and is not shown either", async ({ page }) => {
    const hidden = watchSecrets(page)
    const next = "typed-Pa55-build-box"
    await open(page, { servers: "lenient" })
    await pick(page, "build-box", "Edit")
    await password(page).fill(next)
    await save(page)
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect.poll(async () => (await server(page, BUILD_BOX_ONLINE))?.http.password).toBe(next)
    await hidden(next)
    await pick(page, "build-box", "Edit")
    await expect(password(page)).toHaveValue("")
    await hidden(next)
  })

  test("No password removes it", async ({ page }) => {
    await open(page, { servers: "lenient" })
    await pick(page, "build-box", "Edit")
    await choice(page, "No password").click()
    await expect(password(page)).toHaveCount(0)
    await save(page)
    await expect(page.getByRole("dialog")).toHaveCount(0)
    expect((await server(page, BUILD_BOX_ONLINE))?.http.password).toBeUndefined()
    await reopen(page)
    await pick(page, "build-box", "Edit")
    await expect(choice(page, "No password")).toHaveAttribute("aria-pressed", "true")
  })

  test("a refused one leaves the error, never the password", async ({ page }) => {
    const hidden = watchSecrets(page)
    const wrong = "wrong-Pa55-build-box"
    await open(page, { servers: "online" })
    await pick(page, "build-box", "Edit")
    await password(page).fill(wrong)
    await save(page)
    await expect(dialog(page, "Edit server")).toContainText("Could not connect to server")
    expect((await server(page, BUILD_BOX_ONLINE))?.http.password).toBe(SAVED.password)
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await hidden(wrong)
    await hidden(SAVED.password)
  })

  /** The password in each request the fake servers were sent, by host. */
  const watchLogins = (page: Page) => {
    const seen: { host: string; password: string | undefined }[] = []
    page.on("request", (request) => {
      const host = new URL(request.url()).host
      if (!host.includes("-box.local")) return
      const token = request.headers().authorization?.replace("Basic ", "")
      seen.push({ host, password: token && Buffer.from(token, "base64").toString().split(":").slice(1).join(":") })
    })
    return (host: string) => seen.filter((item) => item.host === host)
  }

  test("at another address the saved one is neither checked nor saved, and is asked for again", async ({ page }) => {
    const hidden = watchSecrets(page)
    const logins = watchLogins(page)
    const spare = new URL(SPARE_BOX).host
    const next = "typed-Pa55-spare-box"
    await open(page, { servers: "online" })
    await pick(page, "build-box", "Edit")
    await expect(password(page)).toHaveAttribute("placeholder", "A password is saved")
    // The same server at another path keeps it.
    await field(page, "Server address").fill(`${BUILD_BOX_ONLINE}/`)
    await expect(password(page)).toHaveAttribute("placeholder", "A password is saved")
    await field(page, "Server address").fill(SPARE_BOX)
    await expect(password(page)).toHaveAttribute("placeholder", "Enter it again")
    await expect(password(page)).toHaveAccessibleDescription(/not sent to this one\. Enter the password again/)
    await expect(dialog(page, "Edit server")).toContainText("Server is reachable")
    await save(page)
    await expect(password(page)).toBeFocused()
    expect(await server(page, SPARE_BOX)).toBeUndefined()
    expect(logins(spare).length).toBeGreaterThan(0)
    expect(logins(spare).map((item) => item.password)).toEqual(logins(spare).map(() => undefined))
    // Another port and another scheme are other servers too, and going back brings the saved one back.
    for (const other of [BUILD_BOX_ONLINE.replace("4096", "4097"), BUILD_BOX]) {
      await field(page, "Server address").fill(other)
      await expect(password(page)).toHaveAttribute("placeholder", "Enter it again")
    }
    await field(page, "Server address").fill(BUILD_BOX_ONLINE)
    await expect(password(page)).toHaveAttribute("placeholder", "A password is saved")
    await expect(dialog(page, "Edit server")).toContainText("Server is reachable")
    await field(page, "Server address").fill(SPARE_BOX)
    await password(page).fill(next)
    await save(page)
    await expect(page.getByRole("dialog")).toHaveCount(0)
    expect(await server(page, SPARE_BOX)).toMatchObject({ http: { username: SAVED.username, password: next } })
    expect(await server(page, BUILD_BOX_ONLINE)).toBeUndefined()
    expect(new Set(logins(spare).map((item) => item.password))).toEqual(new Set([undefined, next]))
    expect(logins(new URL(BUILD_BOX_ONLINE).host.replace("4096", "4097")).filter((item) => item.password)).toEqual([])
    await hidden(SAVED.password)
    await hidden(next)
  })

  test("at another address No password saves the server without one", async ({ page }) => {
    const logins = watchLogins(page)
    await open(page, { servers: "online" })
    await pick(page, "build-box", "Edit")
    await field(page, "Server address").fill(SPARE_BOX)
    await choice(page, "No password").click()
    // Changing one's mind does not bring the saved one to the other address.
    await choice(page, "Password set").click()
    await expect(password(page)).toHaveAttribute("placeholder", "Enter it again")
    await choice(page, "No password").click()
    await save(page)
    await expect(page.getByRole("dialog")).toHaveCount(0)
    expect(await server(page, SPARE_BOX)).toEqual({ type: "http", displayName: "build-box", http: { url: SPARE_BOX } })
    expect(logins(new URL(SPARE_BOX).host).filter((item) => item.password)).toEqual([])
  })

  test("in the desktop's keychain it is kept, and removed, there", async ({ page }) => {
    const hidden = watchSecrets(page)
    await open(page, { servers: "lenient", keychain: true })
    await pick(page, "build-box", "Edit")
    await expect(choice(page, "Password set")).toHaveAttribute("aria-pressed", "true")
    await field(page, "Server name (optional)").fill("Build box")
    await save(page)
    await expect.poll(async () => (await calls(page, "keychain.set")).at(-1)).toEqual([BUILD_BOX_ONLINE, SAVED])
    await expect.poll(async () => (await server(page, BUILD_BOX_ONLINE))?.http.password).toBeUndefined()
    expect(await calls(page, "keychain.delete")).toEqual([])
    await hidden(SAVED.password)
    await pick(page, "Build box", "Edit")
    await choice(page, "No password").click()
    await save(page)
    await expect.poll(() => calls(page, "keychain.delete")).toEqual([[BUILD_BOX_ONLINE]])
  })
})

test.describe("Repository trust", () => {
  const approvals = (page: Page, route = /\/config\/trust(?:\?|$)/) => {
    const sent: string[] = []
    page.on("request", (request) => {
      if (request.method() !== "POST" || !route.test(request.url())) return
      // The client names the folder in a header, and in the address only when it reads.
      sent.push(decodeURIComponent(request.headers()["x-vector-directory"] ?? ""))
    })
    return sent
  }

  test("trusts the repository once, and it stays trusted", async ({ page }) => {
    const sent = approvals(page)
    await open(page, { settings: "trust" })
    await expect(root(page).getByText("Not trusted", { exact: true })).toBeVisible()
    await expect(root(page).getByText("~/code/vector", { exact: true })).toBeVisible()
    expect(sent).toHaveLength(0)
    await button(page, "Trust this repository").press("Enter")
    await expect(root(page).getByText("Trusted", { exact: true })).toBeVisible()
    await expect(button(page, "Trust this repository")).toHaveCount(0)
    expect(sent).toEqual(["/Users/you/vector"])
    await reopen(page)
    await expect(root(page).getByText("Trusted", { exact: true })).toBeVisible()
  })

  test("Stop trusting takes it back, by keyboard, and the focus stays on the card", async ({ page }) => {
    const sent = approvals(page, /\/config\/trust\/revoke(?:\?|$)/)
    await open(page, { settings: "trust", trust: "trusted" })
    await button(page, "Stop trusting").press("Enter")
    await expect(root(page).getByText("Not trusted", { exact: true })).toBeVisible()
    await expect(button(page, "Trust this repository")).toBeFocused()
    expect(sent).toEqual(["/Users/you/vector"])
    await reopen(page)
    await expect(root(page).getByText("Not trusted", { exact: true })).toBeVisible()
    await button(page, "Trust this repository").press("Enter")
    await expect(button(page, "Stop trusting")).toBeFocused()
  })

  test("Stop trusting that does not take says why", async ({ page }) => {
    await open(page, { settings: "trust", trust: "revoke-fails" })
    await button(page, "Stop trusting").click()
    await expect(root(page).getByRole("alert")).toHaveText(
      "Vector could not stop trusting vector. Try again in a moment.",
    )
    await expect(root(page).getByText("Trusted", { exact: true })).toBeVisible()
  })

  // The words of each state are today's (project-trust-model.ts), with the boards' curly apostrophes.
  for (const state of [
    { trust: "tools", title: "Not trusted", text: "until you trust it your language servers", can: true },
    { trust: "trusted", title: "Trusted", text: "own settings as they were when you trusted it", can: false },
    { trust: "trusted-later", title: "Trusted", text: "once the work running in it ends", can: false },
    { trust: "withdrawn", title: "Not trusted", text: "is no longer trusted", can: true },
    { trust: "none", title: "Nothing to trust", text: "Vector has nothing to hold back", can: false },
    { trust: "pure", title: "Repository settings off", text: "running with --pure", can: false },
    { trust: "guest", title: "Not trusted", text: "until the owner", can: false },
    { trust: "error", title: "Status unavailable", text: "Vector could not read whether it trusts", can: false },
    { trust: "loading", title: undefined, text: "Checking this repository…", can: false },
    { trust: "no-repository", title: "No repository open", text: "Open a repository, then come back here", can: false },
  ] as const) {
    test(`state: ${state.trust}`, async ({ page }) => {
      await open(page, { settings: "trust", trust: state.trust })
      await expect(root(page).getByText(state.text)).toBeVisible()
      if (state.title) await expect(root(page).getByText(state.title, { exact: true })).toBeVisible()
      await expect(button(page, "Trust this repository")).toHaveCount(state.can ? 1 : 0)
      await expect(button(page, "Stop trusting")).toHaveCount(state.title === "Trusted" ? 1 : 0)
    })
  }

  for (const state of [
    { trust: "approve-fails", text: "Vector could not save the approval. Try again in a moment." },
    { trust: "approve-refused", text: "settings changed after Vector read them, so nothing was trusted" },
  ] as const) {
    test(`trusting that does not take says why: ${state.trust}`, async ({ page }) => {
      await open(page, { settings: "trust", trust: state.trust })
      await button(page, "Trust this repository").click()
      await expect(root(page).getByRole("alert")).toContainText(state.text)
      await expect(button(page, "Trust this repository")).toBeEnabled()
      await expect(root(page).getByText("Not trusted", { exact: true })).toBeVisible()
    })
  }

  test("an agent's own folder is trusted apart from its repository", async ({ page }) => {
    const sent = approvals(page)
    await open(page, { settings: "trust", trust: "two-folders" })
    await expect(root(page).getByText("This session’s folder")).toBeVisible()
    await expect(root(page).getByText(AGENT_WORKSPACE.replace("/Users/you", "~"), { exact: true })).toBeVisible()
    await expect(root(page).getByText(TRUST_WORKSPACE.replace("/Users/you", "~"), { exact: true })).toBeVisible()
    await button(page, "Trust this repository, workspace").click()
    await expect(root(page).getByText("Trusted", { exact: true })).toHaveCount(2)
    expect(sent).toEqual([AGENT_WORKSPACE])
  })
})

test.describe("Spend limits", () => {
  test("saves one column at a time, and the limits outlive a reload", async ({ page }) => {
    await open(page, { settings: "spend" })
    await expect(cap(page, "While you watch", "Per run")).toHaveValue("$2.00")
    await expect(cap(page, "While you watch", "Per month")).toHaveValue("")
    await cap(page, "While you watch", "Per month").fill("50")
    await cap(page, "While you watch", "Per month").press("Enter")
    // A new cap takes its column's Warn at.
    const watched = {
      perRun: { usd: 2, warnAt: 0.8 },
      perDay: { usd: 10, warnAt: 0.8 },
      perMonth: { usd: 50, warnAt: 0.8 },
    }
    await expect.poll(() => calls(page, "spend.setLimits")).toEqual([[{ interactive: watched }]])
    await cap(page, "Left alone", "Per day").fill("")
    await cap(page, "Left alone", "Per day").blur()
    await expect
      .poll(async () => (await calls(page, "spend.setLimits")).at(-1))
      .toEqual([{ unattended: { perRun: { usd: 1, warnAt: 0.8 }, perMonth: { usd: 40, warnAt: 0.8 } } }])
    await cap(page, "Left alone", "Warn at").fill("60%")
    await cap(page, "Left alone", "Warn at").press("Enter")
    await expect
      .poll(async () => (await calls(page, "spend.setLimits")).at(-1))
      .toEqual([{ unattended: { perRun: { usd: 1, warnAt: 0.6 }, perMonth: { usd: 40, warnAt: 0.6 } } }])
    await reopen(page)
    await expect(cap(page, "While you watch", "Per month")).toHaveValue("$50.00")
    await expect(cap(page, "While you watch", "Warn at")).toHaveValue("80%")
    await expect(cap(page, "Left alone", "Per day")).toHaveValue("")
    await expect(cap(page, "Left alone", "Per month")).toHaveValue("$40.00")
    await expect(cap(page, "Left alone", "Warn at")).toHaveValue("60%")
  })

  test("a bad number says so and is not saved", async ({ page }) => {
    await open(page, { settings: "spend" })
    for (const bad of ["abc", "0", "-3"]) {
      await cap(page, "While you watch", "Per run").fill(bad)
      await cap(page, "While you watch", "Per run").press("Enter")
      await expect(root(page).getByRole("alert")).toHaveText(
        "Enter a dollar amount above zero, or leave the field empty for no limit.",
      )
    }
    await cap(page, "While you watch", "Warn at").fill("140")
    await cap(page, "While you watch", "Warn at").press("Enter")
    await expect(root(page).getByRole("alert")).toHaveText(
      "Enter a percentage between 1 and 100, or leave the field empty for 80%.",
    )
    expect(await calls(page, "spend.setLimits")).toEqual([])
    await cap(page, "While you watch", "Per run").fill("3")
    await cap(page, "While you watch", "Per run").press("Enter")
    await expect(root(page).getByRole("alert")).toHaveCount(0)
    expect(await calls(page, "spend.setLimits")).toHaveLength(1)
  })

  test("a bad number does not stay behind once another field is saved", async ({ page }) => {
    await open(page, { settings: "spend" })
    await cap(page, "While you watch", "Per run").fill("abc")
    await cap(page, "While you watch", "Per day").fill("12.345")
    await cap(page, "While you watch", "Per day").press("Enter")
    await expect(root(page).getByRole("alert")).toHaveCount(0)
    await expect(cap(page, "While you watch", "Per run")).toHaveValue("$2.00")
    // Every digit that is saved is shown.
    await expect(cap(page, "While you watch", "Per day")).toHaveValue("$12.345")
    expect(await calls(page, "spend.setLimits")).toEqual([
      [{ interactive: { perRun: { usd: 2, warnAt: 0.8 }, perDay: { usd: 12.345, warnAt: 0.8 } } }],
    ])
  })

  test("a ledger that cannot be read is said, and nothing can be saved over it", async ({ page }) => {
    await open(page, { settings: "spend", spend: "read-fails" })
    await expect(root(page).getByText("Vector could not read the totals.")).toBeVisible()
    await expect(root(page).getByRole("alert")).toHaveText("Vector could not read the spend limits.")
    await expect(root(page).getByText("Vector could not read the runs.")).toBeVisible()
    await expect(cap(page, "While you watch", "Per run")).toBeDisabled()
  })

  test("a Warn at typed before any cap goes with the first one", async ({ page }) => {
    await open(page, { settings: "spend", spend: "empty" })
    await cap(page, "While you watch", "Warn at").fill("50")
    await cap(page, "While you watch", "Warn at").press("Enter")
    await cap(page, "While you watch", "Per day").fill("4.50")
    await cap(page, "While you watch", "Per day").press("Enter")
    await expect
      .poll(() => calls(page, "spend.setLimits"))
      .toEqual([[{ interactive: { perDay: { usd: 4.5, warnAt: 0.5 } } }]])
  })

  test("a save the ledger refuses is said", async ({ page }) => {
    await open(page, { settings: "spend", spend: "save-fails" })
    await cap(page, "Left alone", "Per run").fill("7")
    await cap(page, "Left alone", "Per run").press("Enter")
    await expect(root(page).getByRole("alert")).toHaveText("Vector could not write the limits.")
  })

  test("Codium reads Codium, without a price or tokens", async ({ page }) => {
    await open(page, { settings: "spend" })
    await expect(root(page).getByText("$0.38 + Codium", { exact: true })).toBeVisible()
    await expect(root(page).getByText("$4.12 + Codium", { exact: true })).toBeVisible()
    const runs = root(page).getByRole("listitem")
    await expect(runs).toHaveCount(4)
    await expect(runs.nth(0)).toHaveText(/^Codium Auto\s*Codium · Chat · Nov 20, 2:14\sPM$/)
    await expect(runs.nth(1)).toContainText("$0.21 · Chat · Nov 20, 11:02")
    await expect(runs.nth(3)).toHaveText(/^Codium Auto\s*Codium · Parallel agent · Nov 19, 4:40\sPM$/)
    expect(await root(page).innerText()).not.toMatch(/[\d,]+\s*tokens\b/)
    expect(await calls(page, "spend.recent")).toEqual([[20]])
  })

  test("no runs yet", async ({ page }) => {
    await open(page, { settings: "spend", spend: "empty" })
    await expect(root(page).getByText("No runs recorded yet.")).toBeVisible()
  })

  test("unmeasured runs are counted and explained", async ({ page }) => {
    await open(page, { settings: "spend", spend: "unmeasured" })
    await expect(root(page).getByText("3 runs unmeasured")).toBeVisible()
    await expect(root(page).getByText("Unmeasured runs reported no usage.")).toBeVisible()
  })

  test("while the ledger is read the fields wait", async ({ page }) => {
    await open(page, { settings: "spend", spend: "loading" })
    await expect(root(page).getByText("Loading totals…")).toBeVisible()
    await expect(cap(page, "While you watch", "Per run")).toBeDisabled()
  })

  test("without the desktop's ledger there is no such page", async ({ page }) => {
    await open(page, { settings: "spend", spend: "web" })
    await expect(root(page).getByRole("heading", { level: 1 })).toHaveText("General")
    await expect(page.getByRole("button", { name: "Environment & servers", exact: true })).toBeVisible()
    await expect(page.getByRole("button", { name: "Spend limits", exact: true })).toHaveCount(0)
  })
})

test.describe("what the review found", () => {
  const save = (page: Page, name: "Add server" | "Edit server") =>
    dialog(page, name).getByRole("button", { name: name === "Add server" ? name : "Save", exact: true })
  /** The passwords the fake servers were sent, with the address each went to. */
  const watchPasswords = (page: Page) => {
    const sent: string[] = []
    page.on("request", (request) => {
      const url = new URL(request.url())
      const token = request.headers().authorization?.replace("Basic ", "")
      const password = token && Buffer.from(token, "base64").toString().split(":").slice(1).join(":")
      if (url.host.includes("spare-box.local") && password) sent.push(`${url.host} ${password}`)
    })
    return sent
  }
  /** From now on a server's health takes `delay` to come. */
  const slowHealth = (page: Page, delay = 1500) =>
    page.route(/-box\.local.*\/global\/health/, async (route) => {
      await new Promise((done) => setTimeout(done, delay))
      await route.fallback()
    })
  const names = (page: Page) =>
    // Not by role: an open menu hides the page behind it from assistive technology.
    root(page)
      .locator('[data-vxs-settings="card-row"]')
      .evaluateAll((rows) => rows.map((item) => (item.textContent?.includes("build-box") ? "build-box" : "This Mac")))

  for (const first of ["Trust this repository", "Stop trusting"] as const)
    test(`the second click of a double click on ${first} does not undo it`, async ({ page }) => {
      const posts: string[] = []
      page.on("request", (request) => {
        if (request.method() === "POST" && request.url().includes("/config/trust")) posts.push(request.url())
      })
      await open(page, { settings: "trust", trust: first === "Stop trusting" ? "trusted" : "untrusted" })
      const other = first === "Stop trusting" ? "Trust this repository" : "Stop trusting"
      // The text above the button changes its height, so this is a point both buttons cover.
      const box = (await button(page, first).boundingBox())!
      const at = [box.x + 20, box.y + (first === "Stop trusting" ? 22 : 6)] as const
      await page.mouse.click(...at)
      await expect(button(page, other)).toBeVisible()
      await page.mouse.click(...at)
      await page.waitForTimeout(700)
      expect(posts).toHaveLength(1)
      await page.mouse.click(...at)
      await expect(button(page, first)).toBeVisible()
      // The keyboard is not made to wait.
      await button(page, first).press("Enter")
      await expect(button(page, other)).toBeVisible()
      await button(page, other).press("Enter")
      await expect(button(page, first)).toBeVisible()
      expect(posts).toHaveLength(4)
    })

  test("while it stops trusting it says so, once, without a question", async ({ page }) => {
    const sent: string[] = []
    await open(page, { settings: "trust", trust: "trusted" })
    await page.route(/\/config\/trust\/revoke/, async (route) => {
      if (route.request().method() !== "POST") return route.fallback()
      sent.push(route.request().url())
      await new Promise((done) => setTimeout(done, 800))
      await route.fallback()
    })
    await button(page, "Stop trusting").press("Enter")
    await expect(button(page, "Stopping…")).toBeFocused()
    await button(page, "Stopping…").press("Enter")
    await button(page, "Stopping…").click({ force: true })
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(root(page).getByText("Not trusted", { exact: true })).toBeVisible()
    await expect(button(page, "Trust this repository")).toBeFocused()
    expect(sent).toHaveLength(1)
  })

  test("a failed Stop trusting can be tried again", async ({ page }) => {
    await open(page, { settings: "trust", trust: "trusted" })
    const failing = { on: true }
    await page.route(/\/config\/trust\/revoke/, (route) =>
      failing.on && route.request().method() === "POST" ? route.fulfill({ status: 500, body: "{}" }) : route.fallback(),
    )
    await button(page, "Stop trusting").press("Enter")
    await expect(root(page).getByRole("alert")).toHaveText(
      "Vector could not stop trusting vector. Try again in a moment.",
    )
    await expect(root(page).getByText("Trusted", { exact: true })).toBeVisible()
    await expect(button(page, "Stop trusting")).toBeFocused()
    failing.on = false
    await button(page, "Stop trusting").press("Enter")
    await expect(root(page).getByText("Not trusted", { exact: true })).toBeVisible()
    await expect(root(page).getByRole("alert")).toHaveCount(0)
  })

  test("a guest is not offered Stop trusting", async ({ page }) => {
    await open(page, { settings: "trust", trust: "trusted-guest" })
    await expect(root(page).getByText("Trusted", { exact: true })).toBeVisible()
    await expect(root(page).getByRole("button")).toHaveCount(0)
  })

  test("with two folders each button names its own", async ({ page }) => {
    await open(page, { settings: "trust", trust: "two-folders" })
    await expect(button(page, "Trust this repository, workspace")).toBeVisible()
    await expect(button(page, "Stop trusting, vector")).toBeVisible()
  })

  for (const keychain of ["fails", "waits"] as const)
    test(`a saved password the keychain does not give (${keychain}) survives a new name`, async ({ page }) => {
      await open(page, { servers: "lenient", keychain })
      await pick(page, "build-box", "Edit")
      await expect(
        dialog(page, "Edit server").getByRole("button", { name: "Password set", exact: true }),
      ).toHaveAttribute("aria-pressed", "true")
      await expect(field(page, "Password (optional)")).toHaveAccessibleDescription(
        keychain === "fails" ? /could not be read/ : /has not been read yet/,
      )
      await field(page, "Server name (optional)").fill("Build machine")
      await save(page, "Edit server").click()
      await expect(page.getByRole("dialog")).toHaveCount(0)
      expect((await server(page, BUILD_BOX_ONLINE))?.displayName).toBe("Build machine")
      expect(await calls(page, "keychain.delete")).toEqual([])
      // Taking it away on purpose still does.
      await pick(page, "Build machine", "Edit")
      await dialog(page, "Edit server").getByRole("button", { name: "No password", exact: true }).click()
      await save(page, "Edit server").click()
      await expect(page.getByRole("dialog")).toHaveCount(0)
      expect(await calls(page, "keychain.delete")).toEqual([[BUILD_BOX_ONLINE]])
    })

  test("today's form keeps a password that could not be read, too", async ({ page }) => {
    await start(page, { on: false, servers: "lenient", keychain: "fails" })
    await page.getByRole("button", { name: "Settings", exact: true }).first().click()
    await page.getByRole("dialog").getByRole("tab", { name: "Environment & servers" }).click()
    await page.getByRole("dialog").getByRole("button", { name: "More options" }).last().click()
    await page.getByRole("menuitem", { name: "Edit", exact: true }).click()
    const form = page.getByRole("dialog").last()
    await expect(form.locator("input").first()).toHaveValue(BUILD_BOX_ONLINE)
    await form.locator("input").nth(1).fill("Build machine")
    await form.locator("input").nth(1).press("Enter")
    await expect.poll(async () => (await server(page, BUILD_BOX_ONLINE))?.displayName).toBe("Build machine")
    expect(await calls(page, "keychain.delete")).toEqual([])
  })

  for (const way of ["Cancel", "Escape"] as const)
    test(`${way} while a save checks the server saves nothing`, async ({ page }) => {
      test.slow()
      await open(page, { servers: "lenient" })
      await slowHealth(page)
      const leave = async (name: "Add server" | "Edit server") => {
        if (way === "Escape") return page.keyboard.press("Escape")
        await dialog(page, name).getByRole("button", { name: "Cancel", exact: true }).click()
      }
      await button(page, "Add server").click()
      await field(page, "Server address").fill(SPARE_BOX)
      await save(page, "Add server").click()
      await leave("Add server")
      await expect(page.getByRole("dialog")).toHaveCount(0)
      await pick(page, "build-box", "Edit")
      await field(page, "Server name (optional)").fill("Renamed")
      await save(page, "Edit server").click()
      await leave("Edit server")
      await expect(page.getByRole("dialog")).toHaveCount(0)
      await page.waitForTimeout(3500)
      expect(await server(page, SPARE_BOX)).toBeUndefined()
      expect((await server(page, BUILD_BOX_ONLINE))?.displayName).toBe("build-box")
    })

  test("an address that is in the list already is refused", async ({ page }) => {
    await open(page, { servers: "lenient" })
    const before = await stored(page)
    await button(page, "Add server").click()
    await field(page, "Server address").fill(`${BUILD_BOX_ONLINE}/`)
    await field(page, "Server name (optional)").fill("Another")
    await save(page, "Add server").click()
    await expect(field(page, "Server address")).toHaveAccessibleDescription("This server is already in the list.")
    await page.keyboard.press("Escape")
    await pick(page, "build-box", "Edit")
    await field(page, "Server address").fill(THIS_COMPUTER)
    await dialog(page, "Edit server").getByRole("button", { name: "No password", exact: true }).click()
    await save(page, "Edit server").click()
    await expect(field(page, "Server address")).toHaveAccessibleDescription("This server is already in the list.")
    expect(await stored(page)).toEqual(before)
  })

  test("rows keep their places under an open menu and while one has the focus", async ({ page }) => {
    await open(page, { servers: "online" })
    await expect(row(page, "build-box")).toContainText("v2.0.0")
    expect(await names(page)).toEqual(["This Mac", "build-box"])
    await button(page, "Options for build-box").click()
    await page.route(`${THIS_COMPUTER}/global/health`, (route) => route.fulfill({ status: 503, body: "{}" }))
    const other = root(page).locator('[data-vxs-settings="card-row"]').filter({ hasText: "This Mac" })
    await expect(other).toContainText("Offline", { timeout: 25_000 })
    expect(await names(page)).toEqual(["This Mac", "build-box"])
    await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(button(page, "Options for build-box")).toBeFocused()
    expect(await names(page)).toEqual(["This Mac", "build-box"])
    await button(page, "Add server").focus()
    await expect.poll(() => names(page)).toEqual(["build-box", "This Mac"])
  })

  test("a double click on Set as default sets it", async ({ page }) => {
    await open(page)
    await button(page, "Options for build-box").click()
    await page.getByRole("menuitem", { name: "Set as default", exact: true }).dblclick()
    await expect(row(page, "build-box")).toContainText("Default")
    await page.waitForTimeout(500)
    expect(await defaultServer(page)).toBe(BUILD_BOX)
  })

  test("the server in use can change its address and go, and the page stays", async ({ page }) => {
    await open(page, { servers: "lenient" })
    // An added server is the one in use.
    await button(page, "Add server").click()
    await field(page, "Server address").fill(SPARE_BOX)
    await field(page, "Server name (optional)").fill("spare")
    await save(page, "Add server").click()
    await expect(row(page, "spare")).toBeVisible()
    await pick(page, "spare", "Set as default")
    await pick(page, "spare", "Edit")
    const next = SPARE_BOX.replace("4096", "4097")
    await field(page, "Server address").fill(next)
    await save(page, "Edit server").click()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(page).toHaveURL(/\/place\/settings\/servers/)
    await expect(button(page, "Options for spare")).toBeFocused()
    // The default goes with it.
    await expect(row(page, "spare")).toContainText("Default")
    expect(await defaultServer(page)).toBe(next)
    await pick(page, "spare", "Delete")
    await expect(row(page, "spare")).toHaveCount(0)
    await expect(page).toHaveURL(/\/place\/settings\/servers/)
    await expect(page.locator("[data-server]:focus")).toHaveCount(1)
  })

  test("closing Settings over a chat of a deleted server ends at Home", async ({ page }) => {
    await open(page)
    // The chat behind Settings is build-box's.
    await page.evaluate(
      (path) => {
        history.pushState({}, "", path)
        dispatchEvent(new PopStateEvent("popstate"))
      },
      `/server/${base64Encode(BUILD_BOX)}/session/ses_other`,
    )
    await expect(page.locator('[data-vxs-settings="root"]')).toHaveCount(0)
    await page.keyboard.press("F9")
    await pick(page, "build-box", "Delete")
    await expect(row(page, "build-box")).toHaveCount(0)
    await page.locator('[data-vxs-settings="root"]').getByRole("button", { name: "Back to Vector" }).click()
    await expect(page.locator('[data-vxs-settings="root"]')).toHaveCount(0)
    await expect.poll(() => new URL(page.url()).pathname).not.toMatch(/^\/server\//)
    await expect(page.getByText(/not in your server list/)).toHaveCount(0)
  })

  test("a typed password waits for the whole address", async ({ page }) => {
    const sent = watchPasswords(page)
    await open(page, { servers: "online" })
    await button(page, "Add server").click()
    await dialog(page, "Add server").getByRole("button", { name: "Password set", exact: true }).click()
    await field(page, "Password (optional)").fill("typed-Pa55")
    for (const address of ["https://spare-box.local", "https://spare-box.local:40", SPARE_BOX]) {
      await field(page, "Server address").fill(address)
      await page.waitForTimeout(600)
    }
    expect(sent).toEqual([])
    await field(page, "Server address").press("Tab")
    await expect.poll(() => sent).toEqual([`${new URL(SPARE_BOX).host} typed-Pa55`])
    // The same while a server is edited.
    await page.keyboard.press("Escape")
    sent.length = 0
    await pick(page, "build-box", "Edit")
    await expect(field(page, "Server address")).toBeFocused()
    await field(page, "Password (optional)").fill("other-Pa55")
    await field(page, "Server address").fill("https://spare-box.local:40")
    await page.waitForTimeout(600)
    expect(sent).toEqual([])
  })

  test("today's form does not send it to a half-typed address either", async ({ page }) => {
    const sent = watchPasswords(page)
    await start(page, { on: false, servers: "online" })
    await page.getByRole("button", { name: "Settings", exact: true }).first().click()
    await page.getByRole("dialog").getByRole("tab", { name: "Environment & servers" }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Add server" }).click()
    const form = page.getByRole("dialog").last()
    await form.locator('[data-slot="server-form-auth-toggle"]').click()
    await form.locator('input[type="password"]').fill("typed-Pa55")
    const address = form.locator("input").first()
    for (const text of ["https://spare-box.local:40", SPARE_BOX]) {
      await address.fill(text)
      await page.waitForTimeout(600)
    }
    expect(sent).toEqual([])
    await address.press("Tab")
    await expect.poll(() => sent).toEqual([`${new URL(SPARE_BOX).host} typed-Pa55`])
  })

  test("a limit typed on while the last one is saved stays as it is", async ({ page }) => {
    await open(page, { settings: "spend", spend: "slow" })
    const field = cap(page, "While you watch", "Per run")
    await field.fill("5")
    await field.press("Enter")
    await field.fill("50")
    await page.waitForTimeout(1400)
    await expect(field).toHaveValue("50")
    await field.press("Tab")
    await expect(field).toHaveValue("$50.00")
    expect((await calls(page, "spend.setLimits")).at(-1)).toMatchObject([{ interactive: { perRun: { usd: 50 } } }])
  })

  test("limits saved one over the other are all kept", async ({ page }) => {
    await open(page, { settings: "spend", spend: "slow" })
    await cap(page, "While you watch", "Per run").fill("3")
    await page.keyboard.press("Tab")
    await cap(page, "While you watch", "Per day").fill("12")
    await page.keyboard.press("Tab")
    await cap(page, "While you watch", "Per month").fill("90")
    await page.keyboard.press("Tab")
    await expect.poll(async () => (await calls(page, "spend.setLimits")).length).toBe(3)
    await page.waitForTimeout(300)
    await reopen(page)
    await expect(cap(page, "While you watch", "Per run")).toHaveValue("$3.00")
    await expect(cap(page, "While you watch", "Per day")).toHaveValue("$12.00")
    await expect(cap(page, "While you watch", "Per month")).toHaveValue("$90.00")
  })

  test("a comma that could mean two amounts, and a share under 1%, are refused", async ({ page }) => {
    await open(page, { settings: "spend" })
    const day = cap(page, "While you watch", "Per day")
    for (const text of ["1,5", "1.234,50"]) {
      await day.fill(text)
      await day.press("Enter")
      await expect(root(page).getByRole("alert")).toContainText("Use a point for cents")
      await expect(day).toHaveAttribute("aria-invalid", "true")
    }
    await cap(page, "Left alone", "Warn at").fill("0.4")
    await page.keyboard.press("Enter")
    await expect(root(page).getByRole("alert")).toContainText("between 1 and 100")
    expect(await calls(page, "spend.setLimits")).toEqual([])
    await day.fill("1,000.50")
    await day.press("Enter")
    await expect(day).toHaveValue("$1,000.50")
  })

  test("the app's own server has no Delete", async ({ page }) => {
    await open(page)
    await button(page, "Options for This Mac").click()
    await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toBeDisabled()
  })

  test("the fields wait for a save, and a failed one leaves the focus where it was", async ({ page }) => {
    await open(page, { servers: "lenient" })
    await slowHealth(page, 1000)
    await pick(page, "build-box", "Edit")
    await field(page, "Server name (optional)").fill("Renamed")
    await field(page, "Server name (optional)").press("Enter")
    for (const name of ["Server address", "Server name (optional)", "Username (optional)", "Password (optional)"])
      await expect(field(page, name)).toBeDisabled()
    await page.keyboard.type("lost")
    await expect(field(page, "Server name (optional)")).toHaveValue("Renamed")
    await expect(field(page, "Server name (optional)")).toBeFocused()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    // A save takes an answer that is on its way or just came, so the server is down once the app has asked again.
    const down = page.waitForResponse(
      (response) => /build-box\.local.*\/global\/health/.test(response.url()) && response.status() === 503,
    )
    await page.route(/-box\.local.*\/global\/health/, (route) => route.fulfill({ status: 503, body: "{}" }))
    await down
    await pick(page, "Renamed", "Edit")
    // Another person's name: the app uses a server's last answer for a moment, and that one was good.
    await field(page, "Username (optional)").fill("someone")
    await field(page, "Server name (optional)").fill("Again")
    await save(page, "Edit server").click()
    await expect(field(page, "Server address")).toHaveAttribute("aria-invalid", "true")
    await expect(save(page, "Edit server")).toBeFocused()
    await expect(field(page, "Server name (optional)")).toBeEnabled()
  })
})

for (const settings of ["servers", "trust", "spend"] as const)
  for (const sidebar of [228, 460])
    test(`${settings} fits with the sidebar at ${sidebar} px`, async ({ page }) => {
      await open(page, { settings, sidebar, width: 1280 })
      // Nothing reaches past the page's column, whether or not anything would scroll to show it.
      const overflow = await root(page).evaluate((node) => {
        const column = node.querySelector('[data-part="column"]')!.getBoundingClientRect()
        return [...node.querySelectorAll('[data-part="column"] *')]
          .filter((item) => item.getBoundingClientRect().right > column.right + 1)
          .map((item) => item.getAttribute("data-part") ?? item.tagName)
      })
      expect(overflow).toEqual([])
    })
