// Settings, Environment & servers, Repository trust and Spend limits (U40B): which call every control makes, that each
// setting outlives a reload, and that a server's password is never on the page. The servers, the keychain, WSL and the
// spend ledger are fakes (signature-scenarios/settings-servers.ts). F9 opens Settings.
// Needs a development server. Run: bunx playwright test e2e/signature/settings-servers.spec.ts (CI only).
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
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
  await expect(root(page).getByRole("heading", { level: 1 })).toBeVisible()
}

async function open(page: Page, input: Input = {}) {
  await start(page, input)
  await show(page)
}

async function reopen(page: Page) {
  await page.reload()
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await show(page)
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
  const chip = (page: Page) => page.getByRole("button", { name: "Status", exact: true })
  const manage = (page: Page) => page.getByRole("button", { name: "Manage servers", exact: true })

  test("opens the page and closes the popover", async ({ page }) => {
    await start(page)
    await chip(page).click()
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
    await manage(page).press("Enter")
    await expect(page.locator('[data-door="page:servers"]')).toBeVisible()
    await expect(manage(page)).toHaveCount(0)
    await expect(page.getByRole("dialog")).toHaveCount(0)
  })

  test("with the switch off the popover is today's", async ({ page }) => {
    await installDoorFixtures(page, { settings: ["servers"] })
    await start(page, { on: false })
    await chip(page).click()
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

  test("one server needs no search", async ({ page }) => {
    await open(page, { servers: "single" })
    await expect(root(page).getByRole("listitem")).toHaveCount(1)
    await expect(root(page).getByLabel("Search servers")).toHaveCount(0)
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
    await reopen(page)
    await expect(row(page, "This Mac")).toContainText("Default")
    expect(await defaultServer(page)).toBe(THIS_COMPUTER)
  })

  test("deletes a server by keyboard, and the focus stays on the page", async ({ page }) => {
    await open(page)
    await button(page, "Options for build-box").press("Enter")
    await page.getByRole("menuitem", { name: "Delete", exact: true }).press("Enter")
    await expect(row(page, "build-box")).toHaveCount(0)
    expect((await stored(page)).map((item) => item.http.url)).toEqual([THIS_COMPUTER])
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
    { trust: "guest", title: "Not trusted", text: "until the person who invited you trusts it", can: false },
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
    await button(page, "Trust this repository").click()
    await expect(root(page).getByText("Trusted", { exact: true })).toHaveCount(2)
    expect(sent).toEqual([AGENT_WORKSPACE])
  })
})

test.describe("Spend limits", () => {
  const column = (page: Page, name: "While you watch" | "Left alone") => root(page).getByRole("group", { name })
  const cap = (page: Page, name: "While you watch" | "Left alone", label: string) =>
    column(page, name).getByRole("textbox", { name: label, exact: true })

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

  test("without the desktop's ledger the page says so", async ({ page }) => {
    await open(page, { settings: "spend", spend: "web" })
    await expect(root(page).getByText("Spend limits are kept by the Vector desktop app.")).toBeVisible()
    await expect(root(page).getByRole("textbox")).toHaveCount(0)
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
