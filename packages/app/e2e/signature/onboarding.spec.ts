// The first run with the flag on (U30A): the sidebar without a repository, signing in, and the dialogs that connect a
// model, open a folder, clone from GitHub and ask for trust. Fakes only (signature-scenarios/onboarding.ts): the keys
// typed here are made up and every request is answered by the test.
// Run: bunx playwright test e2e/signature/onboarding.spec.ts (CI only).
import { expect, test, type Page, type Request } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, {
  bridgeCalls,
  PROVIDERS,
  REPOSITORY,
  setAccount,
  SIGN_IN,
  type OnboardingOptions,
} from "../tools/signature-scenarios/onboarding"
import { seedSignature } from "./flag"

const KEY = "made-up-key-for-this-test"

/** Opens the first run; `writes` collects every request that changes something in the engine. */
async function open(page: Page, options: OnboardingOptions = {}, storage: Record<string, string> = {}) {
  const setup = scenario(options)
  const writes: { method: string; path: string; body: string }[] = []
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(String(error)))
  page.on("request", (request: Request) => {
    if (request.method() === "GET" || !["fetch", "xhr"].includes(request.resourceType())) return
    writes.push({ method: request.method(), path: new URL(request.url()).pathname, body: request.postData() ?? "" })
  })
  await page.setViewportSize({ width: 1360, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { storage: { ...setup.storage, ...storage } })
  await page.goto(setup.paths["new-session"])
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  // By its part: a dialog that is already open hides the rest of the page from its role.
  await expect(page.locator('[data-vxs-part="setup"]')).toBeVisible()
  return { writes, errors }
}

const card = (page: Page) => page.getByRole("region", { name: "Get set up" })
const button = (page: Page, name: string) => card(page).getByRole("button", { name })
const dialog = (page: Page, name: string | RegExp) => page.getByRole("dialog", { name })
const tree = (page: Page) => page.locator("[data-vxs-sidebar]")
const toast = (page: Page) => page.locator('[data-component="toast"], [data-component="toast-v2"], [data-vxs="toast"]')

/** Answers every request to one path, the reads as `read` says when they differ. */
async function engine(page: Page, path: RegExp, status: number, body: unknown, read?: unknown) {
  await page.route(path, (route) => {
    const reading = read !== undefined && route.request().method() === "GET"
    return route.fulfill({
      status: reading ? 200 : status,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(reading ? read : body),
    })
  })
}

/** Holds every request to one path until `release`, then answers it. */
async function hold(page: Page, path: RegExp, status: number, body: unknown) {
  const gate = Promise.withResolvers<void>()
  const asked = Promise.withResolvers<void>()
  await page.route(path, async (route) => {
    asked.resolve()
    await gate.promise
    await route.fulfill({
      status,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(body),
    })
  })
  return { asked: asked.promise, release: () => gate.resolve() }
}

/** Every place on the page a typed key could be read from again. */
const readable = (page: Page) =>
  page.evaluate(() =>
    [
      document.documentElement.outerHTML,
      ...[...document.querySelectorAll<HTMLInputElement>("input, textarea")].map((field) => field.value),
      ...[
        ...document.querySelectorAll('[data-component="toast"], [data-component="toast-v2"], [data-vxs="toast"]'),
      ].map((item) => item.textContent),
      JSON.stringify({ ...localStorage }),
      JSON.stringify({ ...sessionStorage }),
    ].join("\n"),
  )

async function connect(page: Page) {
  await button(page, "Use my own API key").click()
  await expect(dialog(page, "Connect a model")).toBeVisible()
  return dialog(page, "Connect a model")
}

test.describe("sidebar", () => {
  test("without a repository it offers a folder and a clone, by keyboard", async ({ page }) => {
    await open(page)
    await expect(tree(page).getByText("No repositories yet")).toBeVisible()
    await expect(tree(page).getByText("No sessions yet")).toHaveCount(0)

    const folder = tree(page).getByRole("button", { name: "Open a folder…" })
    await folder.focus()
    await page.keyboard.press("Enter")
    await expect(dialog(page, "Open a folder")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(folder).toBeFocused()

    // The computer's "+" is for the first repository too, without a menu between.
    const plus = tree(page).getByRole("button", { name: /^Add a repository to / })
    await plus.focus()
    await page.keyboard.press("Enter")
    await expect(dialog(page, "Open a folder")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(plus).toBeFocused()
    await folder.focus()

    // A web build cannot clone onto this computer, and says so.
    await page.keyboard.press("Tab")
    await expect(tree(page).getByRole("button", { name: "Clone from GitHub…" })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(toast(page)).toContainText("Clone from GitHub")
  })

  test("MCP and Settings do not take the server's own folder for a repository", async ({ page }) => {
    const { writes } = await open(page)
    const asked: string[] = []
    await page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: "More" }).click()
    await page.getByRole("menuitem", { name: "MCP", exact: true }).click()
    await expect(toast(page)).toContainText("Open a repository first")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(page.getByText("Open a repository to see its MCP servers, plugins and workflows.")).toBeVisible()

    page.on("request", (request) => {
      const folder = new URL(request.url()).searchParams.get("directory") ?? request.headers()["x-vector-directory"]
      if (folder && ["fetch", "xhr"].includes(request.resourceType())) asked.push(request.url())
    })
    await tree(page).getByRole("button", { name: "Settings", exact: true }).click()
    const settings = page.locator('[data-vxs-settings="root"]')
    const pages = [
      ["Permissions", "Open a repository to see its permissions."],
      ["Repository trust", "No repository open"],
      ["GitHub", "Open a repository to set up its GitHub workflow."],
    ] as const
    for (const [name, words] of pages) {
      await settings.locator("nav").getByRole("button", { name, exact: true }).click()
      await expect(settings.getByText(words)).toBeVisible()
    }
    expect(asked).toEqual([])
    expect(writes.filter((item) => item.path === "/config/trust")).toEqual([])
  })

  test("a repository without a session says so, once its sessions were read", async ({ page }) => {
    await open(page)
    const list = await hold(page, /\/session\?/, 200, [])
    await tree(page).getByRole("button", { name: "Open a folder…" }).click()
    const picker = dialog(page, "Open a folder")
    await picker.getByLabel("Folder", { exact: true }).fill("~/code/vector")
    await picker.getByRole("button", { name: "Open", exact: true }).click()
    const repository = tree(page).getByText("vector", { exact: true })
    const none = tree(page).getByText("No sessions yet")
    await expect(repository).toBeVisible()
    await list.asked
    await expect(none).toHaveCount(0)
    list.release()
    await expect(none).toBeVisible()
    // Nothing is live, so there is no Live either.
    await expect(page.locator('[data-vxs-part="live"]')).toHaveCount(0)
    // It goes with the repository's other lines when that is folded away.
    await repository.click()
    await expect(none).toHaveCount(0)
  })

  test("a folder chosen there opens, and the usual tree is back", async ({ page }) => {
    await open(page)
    await tree(page).getByRole("button", { name: "Open a folder…" }).click()
    const picker = dialog(page, "Open a folder")
    await picker.getByLabel("Folder", { exact: true }).fill("~/code/vector")
    await picker.getByRole("button", { name: "Open", exact: true }).click()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(tree(page).getByText("No repositories yet")).toHaveCount(0)
    await expect(tree(page).getByRole("button", { name: "Open a folder…" })).toHaveCount(0)
    await expect(tree(page).getByText("vector", { exact: true })).toBeVisible()
    await expect(tree(page).getByRole("button", { name: "Sign in to Vector" })).toHaveCount(0)
  })

  test("a repository that is open on a Windows computer is not listed twice when its folder is chosen", async ({
    page,
  }) => {
    await open(page, { codium: true, repository: true, windows: true })
    const saved = () =>
      page.evaluate(() =>
        (
          JSON.parse(localStorage.getItem("vector.global.dat:server")!) as {
            projects: { local: { worktree: string }[] }
          }
        ).projects.local.map((project) => project.worktree),
      )
    expect(await saved()).toEqual(["C:\\Users\\you\\code\\vector"])
    await expect(tree(page).getByText("vector", { exact: true })).toHaveCount(1)
    const choose = async (path: string) => {
      await tree(page)
        .getByRole("button", { name: /^New session on / })
        .first()
        .click()
      await page.getByRole("menuitem", { name: "Open a folder…" }).click()
      const picker = dialog(page, "Open a folder")
      await picker.getByLabel("Folder", { exact: true }).fill(path)
      await picker.getByRole("button", { name: "Open", exact: true }).click()
      await expect(page.getByRole("dialog")).toHaveCount(0)
    }
    await choose("~\\code\\vector")
    await expect(tree(page).getByText("vector", { exact: true })).toHaveCount(1)
    expect(await saved()).toEqual(["C:\\Users\\you\\code\\vector"])
    // One that is not open yet is kept the way Windows writes it.
    await choose("C:/Users/you/code/notes")
    await expect.poll(saved).toContain("C:\\Users\\you\\code\\notes")
  })

  test("signing in: the account row, the card and Cancel are one sign-in", async ({ page }) => {
    await open(page, { desktop: { account: "out" } })
    const row = tree(page).locator("[data-vector-account-chip]")
    await expect(row).toHaveAccessibleName("Sign in to Vector")
    await row.focus()
    await page.keyboard.press("Enter")
    await expect(row).toHaveAccessibleName("Finish signing in in your browser")
    await expect(card(page)).toContainText("Finish signing in in your browser, then return to Vector.")
    expect(await bridgeCalls(page)).toEqual([["sign-in"]])

    await button(page, "Cancel").click()
    await expect(row).toHaveAccessibleName("Sign in to Vector")
    await expect(button(page, "Sign in to Vector")).toBeVisible()
    expect(await bridgeCalls(page)).toEqual([["sign-in"], ["cancel"]])

    await setAccount(page, { authenticated: true, pending: false, name: "Robin" })
    await expect(row).toContainText("Robin")
    await expect(tree(page).getByText("No repositories yet")).toBeVisible()
  })

  test("with a repository open the row keeps its circle and opens the account's page", async ({ page }) => {
    await open(page, { desktop: { account: "out" }, repository: true })
    const row = tree(page).locator("[data-vector-account-chip]")
    await expect(row).toHaveAccessibleName("Sign in to Vector")
    const circle = (await row.locator('[data-slot="ring"]').boundingBox())!
    expect([circle.width, circle.height]).toEqual([24, 24])
    await row.focus()
    await page.keyboard.press("Enter")
    await expect(page).toHaveURL(/\/place\/settings\/account/)
    expect(await bridgeCalls(page)).toEqual([])
  })

  test("on a web build Sign in to Vector says where to sign in", async ({ page }) => {
    await open(page)
    await tree(page).getByRole("button", { name: "Sign in to Vector" }).click()
    await expect(toast(page)).toContainText("Sign in to Vector")
  })

  test("a web build whose engine has Vector's models is not asked to sign in", async ({ page }) => {
    await open(page, { codium: true })
    await expect(card(page)).toContainText("1 of 3")
    await expect(tree(page).getByText("No repositories yet")).toBeVisible()
    await expect(tree(page).getByText("Vector workspace")).toBeVisible()
    await expect(tree(page).getByRole("button", { name: "Sign in to Vector" })).toHaveCount(0)
    await expect(tree(page).getByRole("button", { name: "Clone from GitHub…" })).not.toHaveAttribute("aria-haspopup")
  })

  test("the engine offline: the tree says so and offers nothing it cannot do", async ({ page }) => {
    const { errors } = await open(page, { offline: true })
    await expect(page.locator('[data-vxs-part="new-offline"]')).toContainText("Vector runtime is offline")
    await expect(tree(page).getByText("No repositories yet")).toHaveCount(0)
    await expect(tree(page).getByRole("button", { name: "Open a folder…" })).toHaveCount(0)
    await expect(tree(page).getByRole("button", { name: "Settings", exact: true })).toBeVisible()
    expect(errors).toEqual([])
  })
})

test.describe("connect a model", () => {
  test("with Vector Local on only models someone hosts are offered", async ({ page }) => {
    await open(page, { desktop: { account: "out" }, local: true })
    const model = card(page).getByRole("listitem").filter({ hasText: "Connect a model" })
    await expect(model).toContainText(/Models on this (Mac|computer) or your network/)
    await expect(model).not.toContainText("free models")
    await expect(model.getByRole("button")).toHaveText(["Models I host"])
    await model.getByRole("button").click()
    const setup = dialog(page, "Set up Vector Local")
    await expect(setup).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(setup).toHaveCount(0)

    // The chip under the message box leads there too.
    await page.locator('[data-chip="model"]').click()
    await expect(setup).toBeVisible()
    await expect(dialog(page, "Connect a model")).toHaveCount(0)
  })

  test("the list: search, more providers, and Escape gives the keyboard back", async ({ page }) => {
    await open(page, { providers: true })
    const opener = button(page, "Use my own API key")
    await opener.focus()
    await page.keyboard.press("Enter")
    const list = dialog(page, "Connect a model")
    const search = list.getByRole("searchbox", { name: "Search providers" })
    await expect(search).toBeFocused()
    for (const item of PROVIDERS.slice(0, 3))
      await expect(list.getByRole("button", { name: `Connect ${item.name}` })).toBeVisible()
    await expect(list.getByRole("button", { name: "Connect Acme" })).toHaveCount(0)

    await list.getByRole("button", { name: "Show more providers" }).focus()
    await page.keyboard.press("Enter")
    await expect(list.getByRole("button", { name: "Connect Acme" })).toBeFocused()
    await expect(list.getByRole("button", { name: "Show more providers" })).toHaveCount(0)

    await search.fill("zen")
    await expect(list.getByRole("button", { name: /^Connect / })).toHaveCount(1)
    await expect(list.getByRole("button", { name: "Connect Zenith" })).toBeVisible()
    await search.fill("nothing like this")
    await expect(list.getByText("No providers found")).toBeVisible()

    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(opener).toBeFocused()
  })

  test("a typed key goes to the engine once and is not kept or shown anywhere", async ({ page }) => {
    const { writes, errors } = await open(page, { providers: true })
    await (await connect(page)).getByRole("button", { name: "Connect Provider C" }).click()
    const step = dialog(page, "Connect Provider C")
    const field = step.getByLabel("Provider C API key")
    await expect(field).toBeFocused()

    await page.keyboard.press("Enter")
    await expect(step.getByRole("alert")).toHaveText("API key is required")
    await expect(field).toHaveAttribute("aria-invalid", "true")
    // Asked for and in focus: its border stays the red of the sentence under it.
    await expect(field).toBeFocused()
    await expect(field).toHaveCSS(
      "border-top-color",
      await step.getByRole("alert").evaluate((alert) => getComputedStyle(alert).color),
    )
    expect(writes.filter((item) => item.path.startsWith("/auth"))).toEqual([])

    // The engine refuses it and repeats it; the dialog does not.
    await page.route(/\/auth\/vercel(?:\?|$)/, (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ message: `bad key ${KEY}` }),
      }),
    )
    await field.fill(KEY)
    await expect(step.getByRole("alert")).toHaveCount(0)
    await step.getByRole("button", { name: "Continue" }).click()
    await expect(step.getByRole("alert")).toHaveText("Vector could not save the key. Enter it again.")
    // A typed key is never shown again: the field is empty and has the keyboard.
    await expect(field).toHaveValue("")
    await expect(field).toBeFocused()
    expect(await readable(page)).not.toContain(KEY)
    await page.unroute(/\/auth\/vercel(?:\?|$)/)
    await page.route(/\/auth\/vercel(?:\?|$)/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: "true",
      }),
    )
    await field.fill(KEY)
    await step.getByRole("button", { name: "Continue" }).click()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(toast(page)).toContainText("Provider C connected")

    const sent = writes.filter((item) => item.path === "/auth/vercel")
    expect(sent.map((item) => JSON.parse(item.body))).toEqual([
      { type: "api", key: KEY },
      { type: "api", key: KEY },
    ])
    expect(writes.filter((item) => item.path !== "/auth/vercel" && item.body.includes(KEY))).toEqual([])
    expect(await readable(page)).not.toContain(KEY)
    expect(errors).toEqual([])
  })

  test("connected with a key and no model picked yet, the card says where to pick one", async ({ page }) => {
    await open(page, { providers: true })
    // The engine has the provider's models once its key is saved. Vector never picks one of this provider's by itself.
    const known = scenario({ codium: true }).mock.provider as {
      all: { models: Record<string, Record<string, unknown>> }[]
    }
    const model = { ...Object.values(known.all[0]!.models)[0]!, id: "one", providerID: "openrouter", name: "Model One" }
    await engine(page, /\/auth\/openrouter(?:\?|$)/, 200, true)
    await engine(page, /\/provider(?:\?|$)/, 200, {
      all: PROVIDERS.map((item) =>
        item.id === "openrouter"
          ? { ...item, source: "api", env: [], options: {}, models: { one: model } }
          : { ...item, source: "custom", env: [], options: {}, models: {} },
      ),
      connected: ["openrouter"],
      default: {},
    })
    await (await connect(page)).getByRole("button", { name: "Connect Provider B" }).click()
    const step = dialog(page, "Connect Provider B")
    await step.getByLabel("Provider B API key").fill(KEY)
    await step.getByRole("button", { name: "Continue" }).click()
    await expect(card(page)).toContainText("1 of 3")
    await expect(card(page)).toContainText(
      "Connected with your own API key. Pick one of its models in the model picker.",
    )
  })

  test("Codium connected and no model picked yet: the card does not speak of a key", async ({ page }) => {
    await open(page, { codium: true }, { "vector.global.dat:model": "{}" })
    await expect(card(page)).toContainText("1 of 3")
    await expect(card(page)).toContainText("Connected. Pick a model in the model picker.")
  })

  test("two ways in: the method is asked, and Back walks up to the list", async ({ page }) => {
    const { writes } = await open(page, { providers: true })
    await (await connect(page)).getByRole("button", { name: "Connect Provider V1" }).click()
    const step = dialog(page, "Connect Provider V1")
    await expect(step.getByRole("group", { name: "Login methods" }).getByRole("button")).toHaveText([
      "API key",
      "Browser",
    ])
    await expect(step.getByRole("button", { name: "API key" })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(step.getByLabel("Provider V1 API key")).toBeFocused()
    await step.getByRole("button", { name: "Navigate back" }).click()

    await step.getByRole("button", { name: "Browser" }).click()
    const code = step.getByRole("textbox", { name: "Confirmation code" })
    await expect(code).toHaveValue(SIGN_IN.code)
    await expect(code).toHaveAttribute("readonly", "")
    await expect(step.getByRole("status")).toHaveText("Waiting for authorization...")
    await expect(step.getByRole("link", { name: "this link" })).toHaveAttribute("href", SIGN_IN.url)
    expect(writes.filter((item) => item.path.includes("/oauth/")).map((item) => item.path)).toEqual([
      "/provider/google/oauth/authorize",
      "/provider/google/oauth/callback",
    ])
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
    await step.getByRole("button", { name: "Copy the confirmation code" }).click()
    await expect(step.getByText("Copied", { exact: true })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(SIGN_IN.code)

    await step.getByRole("button", { name: "Navigate back" }).click()
    await step.getByRole("button", { name: "Navigate back" }).click()
    await expect(dialog(page, "Connect a model")).toBeVisible()
    await dialog(page, "Connect a model").getByRole("button", { name: "Close Connect a model" }).click()
    await expect(page.getByRole("dialog")).toHaveCount(0)
  })

  test("a custom provider: what is missing is said, and what was typed is saved", async ({ page }) => {
    const { writes } = await open(page, { providers: true })
    await (await connect(page)).getByRole("button", { name: "Connect a custom provider" }).click()
    const form = dialog(page, "Custom provider")
    await expect(form.getByLabel("Provider ID")).toBeFocused()
    await expect(form.getByRole("button", { name: "Identify" })).toBeDisabled()
    await form.getByRole("button", { name: "Submit" }).click()
    for (const words of ["Provider ID is required", "Display name is required", "Base URL is required"])
      await expect(form.getByText(words)).toBeVisible()
    expect(writes.filter((item) => item.path.startsWith("/auth"))).toEqual([])

    await form.getByRole("button", { name: "Add model" }).click()
    await expect(form.getByPlaceholder("model-id")).toHaveCount(2)
    await form.getByRole("button", { name: "Remove model" }).last().click()
    await expect(form.getByPlaceholder("model-id")).toHaveCount(1)
    await form.getByRole("button", { name: "Add header" }).click()
    await expect(form.getByPlaceholder("Header-Name")).toHaveCount(2)
    await form.getByRole("button", { name: "Remove header" }).last().click()

    const images = form.getByRole("checkbox", { name: "Reads images" })
    await expect(form.getByRole("checkbox", { name: "Calls tools" })).toBeChecked()
    await images.focus()
    await page.keyboard.press("Space")
    await expect(images).toBeChecked()

    // No key is saved under this name yet.
    await page.route(/\/auth\/mine(?:\/|\?|$)/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: "false",
      }),
    )
    await form.getByLabel("Provider ID").fill("mine")
    await form.getByLabel("Display name").fill("Mine")
    await form.getByLabel("Base URL").fill("https://example.com/v1")
    await form.getByPlaceholder("model-id").fill("one")
    await form.getByPlaceholder("Display Name").fill("One")
    await form.getByRole("button", { name: "Submit" }).click()
    await expect
      .poll(() =>
        writes
          .filter((item) => /config/.test(item.path))
          .map((item) => item.body)
          .join(),
      )
      .toContain("https://example.com/v1")
  })

  const custom = async (page: Page) => {
    await (await connect(page)).getByRole("button", { name: "Connect a custom provider" }).click()
    const form = dialog(page, "Custom provider")
    await form.getByLabel("Provider ID").fill("mine")
    await form.getByLabel("Display name").fill("Mine")
    await form.getByLabel("Base URL").fill("https://example.com/v1")
    await form.getByPlaceholder("model-id").fill("one")
    await form.getByPlaceholder("Display Name").fill("One")
    await form.getByLabel("API key").fill(KEY)
    return form
  }

  test("a custom provider: what was filled in is there again after Escape, without the key", async ({ page }) => {
    await open(page, { providers: true })
    const form = await custom(page)
    await form.getByRole("button", { name: "Add model" }).click()
    await form.getByPlaceholder("model-id").last().fill("two")
    await form.getByPlaceholder("Header-Name").fill("X-Mine")
    await form.getByPlaceholder("value").fill(KEY)
    await page.keyboard.press("Escape")
    await expect(form).toHaveCount(0)
    await (await connect(page)).getByRole("button", { name: "Connect a custom provider" }).click()
    await expect(form.getByLabel("Provider ID")).toHaveValue("mine")
    await expect(form.getByLabel("Display name")).toHaveValue("Mine")
    await expect(form.getByLabel("Base URL")).toHaveValue("https://example.com/v1")
    await expect(form.getByPlaceholder("model-id")).toHaveCount(2)
    await expect(form.getByPlaceholder("model-id").first()).toHaveValue("one")
    await expect(form.getByPlaceholder("model-id").last()).toHaveValue("two")
    await expect(form.getByPlaceholder("Header-Name")).toHaveValue("X-Mine")
    await expect(form.getByPlaceholder("value")).toHaveValue("")
    await expect(form.getByLabel("API key")).toHaveValue("")
  })

  test("a custom provider's key: a refusal never repeats it, and the next try connects", async ({ page }) => {
    const { writes } = await open(page, { providers: true })
    await engine(page, /\/auth\/mine(?:\/|\?|$)/, 500, { message: `bad key ${KEY}` }, false)
    const form = await custom(page)
    await form.getByRole("button", { name: "Submit" }).click()
    await expect(form.getByRole("alert")).toContainText("Vector could not save this provider.")
    await expect(toast(page)).toHaveCount(0)
    expect(writes.filter((item) => item.path === "/auth/mine").map((item) => JSON.parse(item.body))).toEqual([
      { type: "api", key: KEY },
    ])

    await expect(form.getByRole("alert")).toContainText("Enter the key again.")
    await expect(form.getByLabel("API key")).toHaveValue("")
    await expect(form.getByLabel("API key")).toBeFocused()
    expect(await readable(page)).not.toContain(KEY)

    // An ID the engine already has a key for is the one answer it may give.
    await engine(page, /\/auth\/mine(?:\/|\?|$)/, 409, { message: `taken ${KEY}` }, false)
    await form.getByLabel("API key").fill(KEY)
    await form.getByRole("button", { name: "Submit" }).click()
    await expect(form.getByRole("alert")).toContainText("That provider ID already exists")
    await expect(toast(page)).toHaveCount(0)

    await engine(page, /\/auth\/mine(?:\/|\?|$)/, 200, true, false)
    await engine(page, /\/global\/config(?:\?|$)/, 200, {})
    await form.getByLabel("API key").fill(KEY)
    await form.getByRole("button", { name: "Submit" }).click()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(toast(page)).toContainText("Mine connected")
    expect(await readable(page)).not.toContain(KEY)
  })

  test("a key saved after its dialog was closed leaves the next dialog open", async ({ page }) => {
    await open(page, { providers: true })
    await engine(page, /\/auth\/vercel(?:\?|$)/, 200, true)
    const dispose = await hold(page, /\/global\/dispose(?:\?|$)/, 200, true)
    await (await connect(page)).getByRole("button", { name: "Connect Provider C" }).click()
    await dialog(page, "Connect Provider C").getByLabel("Provider C API key").fill(KEY)
    await page.keyboard.press("Enter")
    await dispose.asked
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await button(page, "Open a folder…").click()
    await expect(dialog(page, "Open a folder")).toBeVisible()
    dispose.release()
    await expect(toast(page)).toContainText("Provider C connected")
    await page.waitForTimeout(500)
    await expect(dialog(page, "Open a folder")).toBeVisible()
  })

  test("a custom provider saved after its dialog was closed leaves the next dialog open", async ({ page }) => {
    await open(page, { providers: true })
    await engine(page, /\/global\/config(?:\?|$)/, 200, {})
    await engine(page, /\/auth\/mine(?:\/|\?|$)/, 200, false, false)
    const form = await custom(page)
    const save = await hold(page, /\/auth\/mine\?.*ifAbsent/, 200, true)
    await form.getByRole("button", { name: "Submit" }).click()
    await save.asked
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await button(page, "Open a folder…").click()
    await expect(dialog(page, "Open a folder")).toBeVisible()
    save.release()
    await expect(toast(page)).toContainText("Mine connected")
    await page.waitForTimeout(500)
    await expect(dialog(page, "Open a folder")).toBeVisible()
  })

  test("a custom provider whose settings could not be saved can be tried again", async ({ page }) => {
    const { writes } = await open(page, { providers: true })
    await engine(page, /\/auth\/mine(?:\/|\?|$)/, 200, true, false)
    await engine(page, /\/global\/config(?:\?|$)/, 500, { message: `bad config ${KEY}` }, {})
    const form = await custom(page)
    await form.getByLabel("API key").fill("")
    await form.getByPlaceholder("Header-Name").fill("Authorization")
    await form.getByPlaceholder("value").fill(KEY)
    await form.getByRole("button", { name: "Submit" }).click()
    // A header's value can be a key as well.
    await expect(form.getByRole("alert")).toContainText("Enter the header values again.")
    await expect(form.getByPlaceholder("value")).toHaveValue("")
    await expect(form.getByPlaceholder("value")).toBeFocused()
    expect(await readable(page)).not.toContain(KEY)

    // The key that was saved for it goes again, or its ID would read as taken.
    await form.getByPlaceholder("Header-Name").fill("")
    await form.getByLabel("API key").fill(KEY)
    await form.getByRole("button", { name: "Submit" }).click()
    await expect(form.getByRole("alert")).toContainText("Enter the key again.")
    await expect
      .poll(() => writes.filter((item) => item.path === "/auth/mine").map((item) => item.method))
      .toEqual(["PUT", "DELETE"])
  })

  test("a key that was saved is not asked for again when the providers could not be read", async ({ page }) => {
    const { writes } = await open(page, { providers: true })
    await engine(page, /\/auth\/vercel(?:\?|$)/, 200, true)
    await engine(page, /\/global\/dispose(?:\?|$)/, 500, {})
    await (await connect(page)).getByRole("button", { name: "Connect Provider C" }).click()
    const step = dialog(page, "Connect Provider C")
    await step.getByLabel("Provider C API key").fill(KEY)
    await page.keyboard.press("Enter")
    await expect(step.getByRole("alert")).toHaveText("Provider C is connected, but Vector could not load its models.")
    await expect(step.getByLabel("Provider C API key")).toHaveCount(0)
    expect(await readable(page)).not.toContain(KEY)
    const again = step.getByRole("button", { name: "Try again" })
    await expect(again).toBeFocused()

    await engine(page, /\/global\/dispose(?:\?|$)/, 200, true)
    await page.keyboard.press("Enter")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(toast(page)).toContainText("Provider C connected")
    expect(writes.filter((item) => item.path === "/auth/vercel")).toHaveLength(1)
  })

  test.describe("the browser sign-in", () => {
    const callback = /\/oauth\/callback(?:\?|$)/
    const browser = async (page: Page) => {
      await (await connect(page)).getByRole("button", { name: "Connect Provider V1" }).click()
      const step = dialog(page, "Connect Provider V1")
      await step.getByRole("button", { name: "Browser" }).click()
      return step
    }

    test("ends in a connected provider", async ({ page }) => {
      await open(page, { providers: true })
      await engine(page, /\/global\/dispose(?:\?|$)/, 200, true)
      const answer = await hold(page, callback, 200, true)
      const step = await browser(page)
      await answer.asked
      await expect(step.getByRole("status")).toHaveText("Waiting for authorization...")
      answer.release()
      await expect(page.getByRole("dialog")).toHaveCount(0)
      await expect(toast(page)).toContainText("Provider V1 connected")
    })

    test("a refusal is said, and Try again starts over", async ({ page }) => {
      const { writes } = await open(page, { providers: true })
      await engine(page, callback, 400, { message: "sign-in timed out" })
      const step = await browser(page)
      await expect(step.getByRole("alert")).toContainText("sign-in timed out")
      await expect(step.getByRole("button", { name: "Try again" })).toBeFocused()
      const answer = await hold(page, callback, 200, true)
      await page.keyboard.press("Enter")
      await answer.asked
      await expect(step.getByRole("status")).toHaveText("Waiting for authorization...")
      expect(writes.filter((item) => item.path.endsWith("/oauth/authorize"))).toHaveLength(2)
    })

    test("connected, but the providers could not be read: it says so instead of waiting on", async ({ page }) => {
      await open(page, { providers: true })
      await engine(page, callback, 200, true)
      await engine(page, /\/global\/dispose(?:\?|$)/, 500, {})
      const step = await browser(page)
      await expect(step.getByRole("alert")).toHaveText(
        "Provider V1 is connected, but Vector could not load its models.",
      )
      await expect(step.getByRole("status")).toHaveCount(0)
    })

    for (const late of ["refusal", "success"] as const)
      test(`a late ${late} leaves the step the person went on to alone`, async ({ page }) => {
        await open(page, { providers: true })
        await engine(page, /\/global\/dispose(?:\?|$)/, 200, true)
        const answer = await hold(
          page,
          callback,
          late === "success" ? 200 : 400,
          late === "success" ? true : { message: "sign-in timed out" },
        )
        const step = await browser(page)
        await answer.asked
        await step.getByRole("button", { name: "Navigate back" }).click()
        await step.getByRole("button", { name: "API key" }).click()
        const field = step.getByLabel("Provider V1 API key")
        await field.fill("half a key")
        const answered = page.waitForResponse(callback)
        answer.release()
        await answered
        if (late === "success") await expect(toast(page)).toContainText("Provider V1 connected")
        await page.waitForTimeout(500)
        await expect(field).toHaveValue("half a key")
        await expect(step.getByRole("alert")).toHaveCount(0)
      })

    test("a sign-in left before its code came does not come back as an error", async ({ page }) => {
      await open(page, { providers: true })
      const code = await hold(page, /\/oauth\/authorize(?:\?|$)/, 400, { message: "no sign-in now" })
      const step = await browser(page)
      await code.asked
      await step.getByRole("button", { name: "Navigate back" }).click()
      await step.getByRole("button", { name: "API key" }).click()
      const answered = page.waitForResponse(/\/oauth\/authorize(?:\?|$)/)
      code.release()
      await answered
      await page.waitForTimeout(500)
      await expect(step.getByLabel("Provider V1 API key")).toBeVisible()
    })

    test("a code brought from the browser: refused, then connected without its models, then done", async ({ page }) => {
      await open(page, { providers: true })
      await engine(page, /\/oauth\/authorize(?:\?|$)/, 200, { url: SIGN_IN.url, method: "code", instructions: "" })
      await engine(page, callback, 400, { message: "wrong code" })
      await engine(page, /\/global\/dispose(?:\?|$)/, 500, {})
      const step = await browser(page)
      const field = step.getByRole("textbox")
      await expect(field).toBeFocused()
      await field.fill("1234")
      await page.keyboard.press("Enter")
      await expect(step.getByRole("alert")).toContainText("wrong code")
      await engine(page, callback, 200, true)
      await step.getByRole("button", { name: "Continue" }).click()
      await expect(step.getByRole("alert")).toHaveText(
        "Provider V1 is connected, but Vector could not load its models.",
      )
      await engine(page, /\/global\/dispose(?:\?|$)/, 200, true)
      await step.getByRole("button", { name: "Try again" }).click()
      await expect(page.getByRole("dialog")).toHaveCount(0)
      await expect(toast(page)).toContainText("Provider V1 connected")
    })
  })

  test("signed in, the list leaves Vector's own rows out; the other rows still lead on", async ({ page }) => {
    await open(
      page,
      { providers: true },
      {
        "vector.signature.sample.v1": JSON.stringify({ live: [], account: { name: "You", plan: "Max" } }),
      },
    )
    const list = await connect(page)
    await expect(list.getByText("From Vector")).toHaveCount(0)
    await list.getByRole("button", { name: "Set up Vector Local" }).click()
    await expect(list).toHaveCount(0)
    const setup = page.getByRole("dialog", { name: "Set up Vector Local", exact: true })
    await expect(setup.getByRole("list", { name: "Steps" })).toBeVisible()
    await expect.poll(() => setup.evaluate((element) => element.contains(document.activeElement))).toBe(true)
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
  })

  test("Sign in closes the list and starts the one sign-in", async ({ page }) => {
    await open(page, { providers: true, desktop: { account: "out" } })
    await (await connect(page)).getByRole("button", { name: "Sign in for free models" }).click()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(card(page)).toContainText("Finish signing in in your browser, then return to Vector.")
    expect(await bridgeCalls(page)).toEqual([["sign-in"]])
  })

  test("a sign-in that waits in the browser is shown where it waits", async ({ page }) => {
    await open(page, { providers: true, desktop: { account: "pending" } })
    await page.locator('[data-action="prompt-model"]').click()
    const list = dialog(page, "Connect a model")
    // Signing in brings the free models. Codium comes with a plan, which nobody can choose here.
    await expect(list.getByText("Free models inside of Vector")).toBeVisible()
    await expect(list.getByText("Codium")).toHaveCount(0)
    await list.getByRole("button", { name: "Sign in for free models" }).click()
    await expect(page.getByText("Finish signing in in your browser, then return to Vector.")).toBeVisible()
    await expect(page.getByRole("button", { name: "Cancel sign-in" })).toBeVisible()
    // Starting another would end the one that waits.
    expect((await bridgeCalls(page)).filter(([name]) => name === "sign-in")).toEqual([])
  })
})

test.describe("open a folder", () => {
  test("by keyboard: walk down, choose with the arrows, open", async ({ page }) => {
    await open(page)
    await button(page, "Open a folder…").focus()
    await page.keyboard.press("Enter")
    const picker = dialog(page, "Open a folder")
    const field = picker.getByLabel("Folder", { exact: true })
    await expect(field).toBeFocused()
    await expect(field).toHaveValue("~")
    await expect(picker.getByRole("radio")).toHaveText(["code", "Documents"])

    // A half-typed name is no folder to open.
    await field.fill("~/co")
    await expect(picker.getByRole("radio")).toHaveText(["code"])
    await expect(picker.getByRole("button", { name: "Open", exact: true })).toBeDisabled()
    await field.fill("~/nowhere")
    await expect(picker.getByText("No folders found")).toBeVisible()
    await expect(picker.getByRole("button", { name: "Open", exact: true })).toBeDisabled()

    await field.fill("~/code")
    const rows = picker.getByRole("radiogroup", { name: "Folders in ~/code" }).getByRole("radio")
    await expect(rows).toHaveText(["vectormain", "vectordev.aimain", "notes"])
    await page.keyboard.press("Tab")
    await expect(rows.first()).toBeFocused()
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("ArrowUp")
    await expect(rows.first()).toBeChecked()
    await page.keyboard.press("Tab")
    await page.keyboard.press("Tab")
    await expect(picker.getByRole("button", { name: "Open", exact: true })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(card(page)).toContainText("vector · ~/code/vector")
  })

  test("a path the list cannot show, a link or below a locked folder, opens when it is typed", async ({ page }) => {
    await open(page)
    await button(page, "Open a folder…").click()
    const picker = dialog(page, "Open a folder")
    const field = picker.getByLabel("Folder", { exact: true })
    await field.fill("~/linked")
    await expect(picker.getByRole("radio")).toHaveText(["inside"])
    await expect(picker.getByRole("button", { name: "Open", exact: true })).toBeEnabled()
    await field.fill("/locked")
    await expect(picker.getByText("Vector could not read this folder.")).toBeVisible()
    await expect(picker.getByRole("button", { name: "Open", exact: true })).toBeDisabled()
    await field.fill("/locked/shared")
    await expect(picker.getByText("No folders found")).toBeVisible()
    await picker.getByRole("button", { name: "Open", exact: true }).click()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(card(page)).toContainText("shared · /locked/shared")
  })

  test("a double click goes into a folder, and Cancel opens nothing", async ({ page }) => {
    await open(page)
    await button(page, "Open a folder…").click()
    const picker = dialog(page, "Open a folder")
    await picker.getByRole("radio", { name: "code" }).dblclick()
    await expect(picker.getByLabel("Folder", { exact: true })).toHaveValue("~/code")
    await expect(picker.getByRole("radio", { name: "vector, branch main" })).toBeVisible()
    await picker.getByRole("button", { name: "Cancel" }).click()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(button(page, "Open a folder…")).toBeFocused()
    await expect(tree(page).getByText("No repositories yet")).toBeVisible()
  })
})

test.describe("clone from GitHub", () => {
  const clone = async (page: Page) => {
    await button(page, "Clone from GitHub…").click()
    const box = dialog(page, "Open from GitHub")
    await expect(box).toBeVisible()
    return box
  }
  const answer = (page: Page, event: { progress?: object; result?: object }) =>
    page.evaluate((value) => (globalThis as unknown as { __clone: (input: unknown) => void }).__clone(value), event)

  test("a repository from the list goes where it says and opens", async ({ page }) => {
    await open(page, { desktop: { github: "in" } })
    const box = await clone(page)
    await expect(box).toContainText("Connected as @you")
    await expect(box.getByRole("button", { name: "Clone", exact: true })).toBeDisabled()
    await expect(box.getByRole("radio", { name: "you/vector-hands, private" })).toBeVisible()
    await box.getByRole("searchbox").fill("hands")
    await expect(box.getByRole("radio")).toHaveCount(1)
    await box.getByRole("searchbox").fill("")
    await box.getByRole("button", { name: "Change the folder to clone into" }).click()
    await expect(box).toContainText("Clone into ~/work")
    await box.getByRole("radio", { name: "you/vector", exact: true }).click()
    await box.getByRole("button", { name: "Clone", exact: true }).click()
    await expect(box).toContainText("Cloning you/vector into ~/work/vector")
    const request = (await bridgeCalls(page)).find(([name]) => name === "clone")?.[1] as Record<string, string>
    expect(request).toMatchObject({ repo: "you/vector", folder: "vector", parent: "/Users/you/work" })
    await answer(page, { progress: { runId: request.runId, phase: "receiving", percent: 40, message: "" } })
    await expect(box.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "40")
    // The phase is read out once, not every percent of it.
    const read = box.getByRole("status")
    await expect(read).toMatchAriaSnapshot("- status: Downloading…")
    await expect(read).toHaveText("Downloading… 40%")
    await answer(page, { progress: { runId: request.runId, phase: "receiving", percent: 60, message: "" } })
    await expect(read).toHaveText("Downloading… 60%")
    await expect(read).toMatchAriaSnapshot("- status: Downloading…")

    await answer(page, { result: { ok: true, directory: REPOSITORY.directory, reused: false, fullName: "you/vector" } })
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(card(page)).toContainText("vector · ~/code/vector")
  })

  test("a taken folder asks for a name, and a running clone can be cancelled", async ({ page }) => {
    await open(page, { desktop: { github: "in" } })
    const box = await clone(page)
    await box.getByRole("searchbox").fill("someone/thing")
    await expect(box.getByRole("radio", { name: "someone/thing" })).toBeChecked()
    await box.getByRole("button", { name: "Clone", exact: true }).click()
    await expect(box).toContainText("Cloning someone/thing")
    await answer(page, {
      result: { ok: false, kind: "exists", error: "That folder is taken.", suggestedFolder: "thing-2" },
    })
    await expect(box.getByRole("alert")).toHaveText("That folder is taken.")
    await expect(box.getByLabel("Folder name")).toHaveValue("thing-2")
    await expect(box.getByLabel("Folder name")).toBeFocused()

    await box.getByRole("button", { name: "Clone", exact: true }).click()
    // Git takes a moment to stop; the button waits with the keyboard on it.
    const stop = await page.evaluateHandle(() => {
      const bridge = (
        globalThis as unknown as { api: { github: { clone: { cancel: (id: string) => Promise<void> } } } }
      ).api.github.clone
      const cancel = bridge.cancel
      const held: { go?: () => void } = {}
      bridge.cancel = (id) => new Promise((resolve) => (held.go = () => resolve(cancel(id))))
      return held
    })
    await expect(box.getByRole("button", { name: "Cancel clone" })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(box.getByRole("button", { name: "Canceling…" })).toBeFocused()
    await page.keyboard.press("Enter")
    await stop.evaluate((held) => held.go?.())
    await expect(box).toContainText("Canceled. Nothing was left behind.")
    await expect(box.getByRole("searchbox")).toBeFocused()
    expect((await bridgeCalls(page)).map(([name]) => name)).toEqual(["clone", "clone", "clone-cancel"])
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(button(page, "Clone from GitHub…")).toBeFocused()
  })

  test("GitHub out of reach: Try again has the keyboard, and it stays in the dialog meanwhile", async ({ page }) => {
    await open(page, { desktop: { github: "out" } })
    const box = await clone(page)
    const start = await page.evaluateHandle(() => {
      const auth = (globalThis as unknown as { api: { github: { auth: { start: () => Promise<unknown> } } } }).api
        .github.auth
      const real = auth.start
      const held: { fail?: () => void; go?: () => void } = {}
      auth.start = () =>
        new Promise((resolve, reject) => {
          held.fail = () => reject(new Error("GitHub did not answer."))
          held.go = () => resolve(real())
        })
      return held
    })
    await box.getByRole("button", { name: "Connect GitHub" }).click()
    await expect(box.getByRole("status")).toHaveText("Contacting GitHub…")
    await expect(box.getByRole("button", { name: "Back" })).toBeFocused()
    await start.evaluate((held) => held.fail?.())
    await expect(box.getByRole("alert")).toHaveText("GitHub did not answer.")
    await expect(box.getByRole("button", { name: "Try again" })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(box.getByRole("alert")).toHaveCount(0)
    await expect(box.getByRole("button", { name: "Back" })).toBeFocused()
    await start.evaluate((held) => held.go?.())
    await expect(box.getByRole("button", { name: "Open GitHub" })).toBeFocused()
  })

  /** GitHub answers `start` when the test lets it, and `complete` is counted. */
  const slowStart = (page: Page) =>
    page.evaluateHandle(() => {
      const auth = (
        globalThis as unknown as {
          api: { github: { auth: { start: () => Promise<unknown>; complete: () => Promise<unknown> } } }
        }
      ).api.github.auth
      const real = { start: auth.start, complete: auth.complete }
      const held = { go: () => {}, waits: 0 }
      auth.start = () => new Promise((resolve) => (held.go = () => resolve(real.start())))
      auth.complete = () => {
        held.waits++
        return real.complete()
      }
      return held
    })

  test("an expired code is gone as soon as Try again asks for another", async ({ page }) => {
    await open(page, { desktop: { github: "out" } })
    const box = await clone(page)
    const github = await slowStart(page)
    await box.getByRole("button", { name: "Connect GitHub" }).click()
    await github.evaluate((held) => held.go())
    await expect(box).toContainText("WDJB-MJHT")
    await page.evaluate(() =>
      (globalThis as unknown as { __clone: (event: unknown) => void }).__clone({
        result: { ok: false, error: "The sign-in code expired. Start again." },
      }),
    )
    await expect(box.getByRole("alert")).toContainText("expired")
    await box.getByRole("button", { name: "Try again" }).click()
    await expect(box.getByRole("status")).toHaveText("Contacting GitHub…")
    await expect(box).not.toContainText("WDJB-MJHT")
    await expect(box.getByRole("button", { name: "Open GitHub" })).toHaveCount(0)
    await github.evaluate((held) => held.go())
    await expect(box).toContainText("WDJB-MJHT")
    await expect(box.getByRole("status")).toHaveText("Waiting for you to authorize…")
  })

  test("left before the code is there, nothing waits for GitHub, and a new sign-in is left alone", async ({ page }) => {
    await open(page, { desktop: { github: "out" } })
    const box = await clone(page)
    const github = await slowStart(page)
    const waits = () => github.evaluate((held) => held.waits)
    await box.getByRole("button", { name: "Connect GitHub" }).click()
    const first = await github.evaluateHandle((held) => held.go)
    await box.getByRole("button", { name: "Back" }).click()
    await box.getByRole("button", { name: "Connect GitHub" }).click()
    await first.evaluate((go) => go())
    await expect(box.getByRole("status")).toHaveText("Contacting GitHub…")
    await github.evaluate((held) => held.go())
    await expect(box).toContainText("WDJB-MJHT")
    await expect.poll(waits).toBe(1)
    expect((await bridgeCalls(page)).map(([name]) => name)).toEqual(["github-start", "github-start"])
  })

  test("connecting GitHub: the code, Back stops the wait, and the account shows once it is there", async ({ page }) => {
    await open(page, { desktop: { github: "out" } })
    const box = await clone(page)
    await box.getByRole("button", { name: "Connect GitHub" }).click()
    await expect(box).toContainText("WDJB-MJHT")
    await expect(box).toContainText("Code expires in about 15 minutes.")
    await expect(box.getByRole("status")).toHaveText("Waiting for you to authorize…")
    await box.getByRole("button", { name: "Back" }).click()
    await expect(box.getByRole("searchbox")).toBeFocused()
    await box.getByRole("button", { name: "Connect GitHub" }).click()
    await box.getByRole("button", { name: "Open GitHub" }).click()
    expect((await bridgeCalls(page)).map(([name]) => name)).toEqual([
      "github-start",
      "github-cancel",
      "github-start",
      "github-open",
    ])
    await page.evaluate(() => (globalThis as unknown as { __github: () => void }).__github())
    await expect(box).toContainText("Connected as @you")
    await expect(box.getByRole("radio")).toHaveCount(3)
  })
})

test("one repository alone has no search in its menu, and the arrow keys reach every row", async ({ page }) => {
  await open(page, { codium: true, repository: true, desktop: { github: "in" } })
  await page.locator('[data-action="prompt-project"]').click()
  const menu = dialog(page, "Choose a repository")
  await expect(menu.getByRole("button", { name: /^vector/ })).toBeVisible()
  await expect(menu.getByRole("combobox")).toHaveCount(0)
  await page.keyboard.press("ArrowDown")
  await expect(menu.getByRole("button", { name: "Open a folder…" })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(menu.getByRole("button", { name: "Clone from GitHub…" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(menu).toHaveCount(0)
  await expect(dialog(page, "Open from GitHub")).toBeVisible()
})

test.describe("trust", () => {
  const answers = (page: Page) => page.evaluate(() => localStorage.getItem("vector.global.dat:project-trust") ?? "")
  const approvals = (writes: { path: string }[]) => writes.filter((item) => item.path === "/config/trust").length

  test("Not now is remembered and nothing is approved", async ({ page }) => {
    const { writes } = await open(page, { codium: true, repository: "ask" })
    const question = dialog(page, "Trust this repository?")
    await expect(question).toHaveAttribute("data-onboarding", "trust")
    await expect(question).toContainText("Trusting vector lets Vector load the settings it comes with")
    await question.getByRole("button", { name: "Not now" }).click()
    await expect(question).toHaveCount(0)
    await expect.poll(() => answers(page)).toContain("dismissed")
    await page.waitForTimeout(500)
    await expect(question).toHaveCount(0)
    expect(approvals(writes)).toBe(0)
  })

  test("Escape answers as Not now does", async ({ page }) => {
    const { writes } = await open(page, { codium: true, repository: "ask" })
    const question = dialog(page, "Trust this repository?")
    await expect(question).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(question).toHaveCount(0)
    await expect.poll(() => answers(page)).toContain("dismissed")
    await page.waitForTimeout(500)
    await expect(question).toHaveCount(0)
    expect(approvals(writes)).toBe(0)
  })

  test("an answer that is refused leaves the keyboard on the button", async ({ page }) => {
    await open(page, { codium: true, repository: "ask" })
    const wait = Promise.withResolvers<void>()
    await page.route(/\/config\/trust(?:\?|$)/, async (route) => {
      if (route.request().method() === "GET") return route.fallback()
      await wait.promise
      return route.fulfill({ status: 500, json: {}, headers: { "access-control-allow-origin": "*" } })
    })
    const trust = dialog(page, "Trust this repository?").getByRole("button", { name: "Trust this repository" })
    await trust.press("Enter")
    await expect(trust).toBeDisabled()
    wait.resolve()
    await expect(trust).toBeEnabled()
    await expect(trust).toBeFocused()
  })

  test("Trust this repository approves once, and the setup is ready for a first task", async ({ page }) => {
    const { writes } = await open(page, { codium: true, repository: "ask" })
    const question = dialog(page, "Trust this repository?")
    await question.getByRole("button", { name: "Trust this repository" }).click()
    await expect(question).toHaveCount(0)
    await expect.poll(() => answers(page)).toContain("trusted")
    expect(approvals(writes)).toBe(1)
    await expect(card(page)).toContainText("2 of 3")
    await expect(card(page)).toContainText("Codium Auto, from your Codium plan.")
    await expect(button(page, "Try it")).toBeEnabled()
  })
})
