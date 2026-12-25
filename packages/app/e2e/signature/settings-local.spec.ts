// Settings › Vector Local (U39A): each button asks the Local API for the same change as today's page, and nothing that
// loosens Vector Local goes through without the owner's Apply. The API is answered from memory
// (signature-scenarios/settings-local.ts); no model server is reached. F9 opens Settings.
// Needs a development server. Run: bunx playwright test e2e/signature/settings-local.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, { type LocalRequest } from "../tools/signature-scenarios/settings-local"
import { seedSignature } from "./flag"

type Local = NonNullable<Parameters<typeof scenario>[0]>["local"]

async function open(page: Page, local: Local = {}, input: { width?: number } = {}) {
  const asked: LocalRequest[] = []
  const setup = scenario({ local, asked })
  await page.setViewportSize({ width: input.width ?? 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: true,
    storage: {
      ...setup.storage,
      "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "expanded", width: 383 }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
  await expect(root(page).getByRole("heading", { level: 1, name: "Vector Local" })).toBeVisible()
  return (route: string) => asked.filter((item) => item.route === route).map((item) => item.body)
}

const GPU = "http://gpu-box:8000"
const MAC = "http://localhost:8080"
const PLAIN = "Not encrypted: prompts to this server travel in plain text on your network."
const SHARED = "Another user on this computer could run a server on this port."
const row = (page: Page, origin: string) =>
  root(page).getByRole("list", { name: "Model servers" }).getByRole("listitem").filter({ hasText: origin })
const root = (page: Page) => page.locator("[data-vxs-settings='root']")
const button = (page: Page, name: string) => root(page).getByRole("button", { name, exact: true })
const pick = async (page: Page, row: RegExp, option: string) => {
  await root(page).getByRole("button", { name: row }).click()
  await page.getByRole("menuitemradio", { name: option }).click()
}

test("the switch asks before it turns Vector Local off, and Cancel and Escape keep it on", async ({ page }) => {
  const asked = await open(page)
  const control = root(page).getByRole("switch", { name: "Vector Local" })
  const question = page.getByRole("alertdialog", { name: "This change would loosen Vector Local. Apply it?" })
  await control.click({ force: true })
  await expect(question).toContainText("It turns Vector Local off.")
  await question.getByRole("button", { name: "Cancel" }).click()
  await expect(root(page).getByText("Nothing changed.")).toBeVisible()
  await expect(control).toBeChecked()
  await control.click({ force: true })
  await expect(question).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(question).toHaveCount(0)
  // Escape answered the question; it did not close Settings.
  await expect(control).toBeChecked()
  expect(asked("local").every((body) => body.confirm !== true)).toBe(true)
  await control.click({ force: true })
  await question.getByRole("button", { name: "Apply" }).click()
  await expect(control).not.toBeChecked()
  expect(asked("local").at(-1)).toMatchObject({ enabled: false, confirm: true })
  await expect(root(page).getByText("Local · your network")).toHaveCount(0)
})

test("Web access: a stricter choice applies at once, a looser one asks", async ({ page }) => {
  const asked = await open(page)
  await pick(page, /^Web access Your network only/, "None")
  await expect(root(page).getByText("Web access is None.")).toBeVisible()
  await expect(root(page).getByText("Local · no web")).toBeVisible()
  await pick(page, /^Web access None/, "Ask")
  await expect(page.getByRole("alertdialog")).toContainText("It lets more requests through: Web access becomes Ask.")
  await page.getByRole("alertdialog").getByRole("button", { name: "Apply" }).click()
  await expect(root(page).getByText("Web access is Ask.")).toBeVisible()
  expect(asked("local").map((body) => body.confirm === true)).toEqual([false, false, true])
})

test("a server is added after the question, says it is not encrypted first, and is removed", async ({ page }) => {
  const asked = await open(page)
  await expect(root(page).getByText("3 models · Reachable")).toBeVisible()
  await expect(root(page).getByText("coder-small · Reachable")).toBeVisible()
  await button(page, "Add server").click()
  const address = root(page).getByRole("textbox", { name: "Server address" })
  await expect(address).toBeFocused()
  // The field's border shows the focus; no second ring is drawn inside it.
  await expect(address).toHaveCSS("outline-style", "none")
  await address.fill("http://lab:9000")
  // Once for gpu-box on the list, once for the address in the field.
  await expect(root(page).getByText(PLAIN)).toHaveCount(2)
  await address.press("Enter")
  await expect(page.getByRole("alertdialog")).toContainText("It lists http://lab:9000 as a model server.")
  await page.getByRole("alertdialog").getByRole("button", { name: "Apply" }).click()
  await expect(root(page).getByText("http://lab:9000", { exact: true })).toBeVisible()
  await expect(address).toHaveCount(0)
  await button(page, "Remove lab").click()
  await expect(root(page).getByText("http://lab:9000", { exact: true })).toHaveCount(0)
  expect(asked("local").at(-1)).toMatchObject({ endpoints: { remove: ["http://lab:9000"] } })
})

test("what is off is named without other makers' agents or the word team", async ({ page }) => {
  await open(page)
  await expect(root(page).getByText("External agents make their own connections", { exact: false })).toBeVisible()
  await expect(root(page).getByText("Your organization’s members and shared config")).toBeVisible()
  await expect(root(page).getByText(/\bteams?\b/i)).toHaveCount(0)
})

test("a double click on Remove takes that one server away, not the next one too", async ({ page }) => {
  const asked = await open(page)
  for (const origin of ["http://lab:9000", "http://den:9000"]) {
    await button(page, "Add server").click()
    const address = root(page).getByRole("textbox", { name: "Server address" })
    await address.fill(origin)
    await address.press("Enter")
    await page.getByRole("alertdialog").getByRole("button", { name: "Apply" }).click()
    await expect(root(page).getByText(origin, { exact: true })).toBeVisible()
  }
  const removes = root(page)
    .getByRole("list", { name: "Model servers" })
    .getByRole("button", { name: /^Remove / })
  const before = await removes.count()
  const first = removes.nth(before - 2)
  await first.scrollIntoViewIfNeeded()
  const spot = (await first.boundingBox())!
  await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2)
  await page.mouse.down()
  await page.mouse.up()
  await expect(removes).toHaveCount(before - 1)
  await expect(removes.last()).toBeEnabled()
  // The other server stands under the pointer now.
  expect((await removes.last().boundingBox())!.y).toBeCloseTo(spot.y, 0)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await page.waitForTimeout(300)
  await expect(removes).toHaveCount(before - 1)
  expect(asked("local").filter((body) => JSON.stringify(body).includes("remove"))).toHaveLength(1)
})

test("a server that gives no answer Vector knows says so, and no more", async ({ page }) => {
  await open(page, { down: [GPU] })
  await expect(row(page, GPU)).toContainText("No answer Vector recognises")
  await expect(root(page).getByText("Not reachable")).toHaveCount(0)
  await expect(root(page).getByText("coder-small · Reachable")).toBeVisible()
})

test("a server that answers as another one than was added is not called reachable", async ({ page }) => {
  await open(page, { changed: [GPU] })
  await expect(row(page, GPU)).toContainText("Answers as a different server")
  await expect(row(page, GPU)).toContainText("Check it before sending prompts. Changed: its version.")
  await expect(row(page, GPU)).not.toContainText("Reachable")
  await expect(row(page, GPU).locator('[data-tone="ready"]')).toHaveCount(0)
  await expect(row(page, MAC)).toContainText("coder-small · Reachable")
})

test("what is wrong with a server is text on the page: listed, found and in the setup", async ({ page }) => {
  await open(page, {
    off: true,
    policy: { endpoints: [{ origin: GPU, from: "user" }], pins: {} },
  })
  await expect(row(page, GPU).getByText(PLAIN)).toBeVisible()
  await expect(row(page, GPU).getByText("No identity pinned yet. Add it again to pin")).toBeVisible()
  await button(page, "Add server").click()
  await button(page, "Find servers on this computer").click()
  await expect(root(page).getByText(SHARED)).toBeVisible()
  await button(page, "Set up Vector Local…").click()
  const setup = page.getByRole("dialog", { name: "Set up Vector Local" })
  await expect(setup.getByText(PLAIN)).toBeVisible()
  await expect(setup.getByText(SHARED)).toBeVisible()
})

test("no server is asked while Vector Local is off, until its button is pressed", async ({ page }) => {
  const asked = await open(page, { off: true })
  await expect(root(page).getByText("Not checked yet")).toHaveCount(2)
  await expect(root(page).getByText("Reachable")).toHaveCount(0)
  expect(asked("probe")).toEqual([])
  await button(page, "Check gpu-box").click()
  await expect(row(page, GPU)).toContainText("3 models · Reachable")
  await expect(row(page, MAC)).toContainText("Not checked yet")
  expect(asked("probe")).toEqual([{ url: GPU }])
})

test("with Web access None, a server on the internet is not asked", async ({ page }) => {
  const asked = await open(page, {
    policy: {
      web: "none",
      endpoints: [
        { origin: "https://models.example.com", from: "user" },
        { origin: MAC, from: "user" },
      ],
    },
  })
  await expect(row(page, MAC)).toContainText("coder-small · Reachable")
  await expect(row(page, "https://models.example.com")).toContainText("Not asked: Web access is None")
  await expect(button(page, "Check models.example.com")).toHaveCount(0)
  expect(asked("probe")).toEqual([{ url: MAC }])
})

test("a company's wildcard and range show as written and are never asked", async ({ page }) => {
  const asked = await open(page, {
    status: { locked: ["endpoints"] },
    policy: {
      lock: true,
      endpoints: [
        { origin: "https://*.corp.example.com", from: "managed" },
        { origin: "10.0.0.0/8", from: "managed" },
        { origin: MAC, from: "managed" },
      ],
    },
  })
  await expect(row(page, MAC)).toContainText("coder-small · Reachable")
  for (const pattern of ["https://*.corp.example.com", "10.0.0.0/8"]) {
    await expect(row(page, pattern)).toContainText("Servers that match it are on your list")
    await expect(row(page, pattern)).not.toContainText(/reachable|recognises|asked|identity/i)
  }
  await expect(root(page)).not.toContainText("%2A")
  expect(asked("probe")).toEqual([{ url: MAC }])
})

test("a found server that is declined or refused keeps the form and what was found", async ({ page }) => {
  await open(page, { refused: [MAC], policy: { endpoints: [], pins: {} } })
  await button(page, "Add server").click()
  await button(page, "Find servers on this computer").click()
  const add = (origin: string) =>
    root(page).getByRole("listitem").filter({ hasText: origin }).getByRole("button", { name: "Add", exact: true })
  await add(GPU).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click()
  await expect(root(page).getByText("Nothing changed.")).toBeVisible()
  await expect(root(page).getByRole("textbox", { name: "Server address" })).toBeVisible()
  await add(MAC).click()
  await expect(root(page).getByText("Nothing answered at http://localhost:8080.")).toBeVisible()
  await expect(add(GPU)).toBeVisible()
  await add(GPU).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Apply" }).click()
  await expect(row(page, GPU)).toContainText("Reachable")
  await expect(root(page).getByRole("textbox", { name: "Server address" })).toHaveCount(0)
})

test("the page says what is still reached with Vector Local on", async ({ page }) => {
  await open(page)
  await expect(
    root(page)
      .getByText("Web pages and searches you approve still reach those sites unless you set Web access to None.")
      .first(),
  ).toBeVisible()
  await expect(root(page).getByText("make their own connections;").first()).toBeVisible()
  await button(page, "What Vector Local covers").click()
  await expect(root(page).getByRole("heading", { name: "What Vector Local covers" })).toBeVisible()
  await expect(root(page).getByRole("heading", { name: "What Vector Local does not cover" })).toBeVisible()
})

test("roles save their config key, and the others are under More roles with a check", async ({ page }) => {
  const asked = await open(page)
  await pick(page, /^Vectorscope Same as/, "coder-large")
  await expect.poll(() => asked("config").at(-1)).toEqual({ agent: { review: { model: "gpu-box/coder-large" } } })
  await pick(page, /^Main agent coder-medium/, "coder-small")
  await expect.poll(() => asked("config").at(-1)).toEqual({ model: "this-computer/coder-small" })
  await button(page, "Show more roles").click()
  await expect(root(page).getByText("Memory search", { exact: true })).toBeVisible()
  await pick(page, /^Judge Same as/, "coder-medium")
  await expect.poll(() => asked("config").at(-1)).toEqual({ agent: { judge: { model: "gpu-box/coder-medium" } } })
  expect(asked("check")).toHaveLength(0)
  await button(page, "Check Main agent").click()
  await expect.poll(() => asked("check")).toEqual([{ model: "this-computer/coder-small", role: "agent" }])
})

test("a service is allowed only with a reason, and removed at once", async ({ page }) => {
  const asked = await open(page)
  // No allow entry opens update checks, so today's list offers none.
  await expect(root(page).getByText("Checks for and downloads new versions")).toBeVisible()
  await expect(button(page, "Allow Updates…")).toHaveCount(0)
  await button(page, "Allow Release notes…").click()
  const dialog = page.getByRole("dialog", { name: "Allow Release notes?" })
  await dialog.getByRole("textbox", { name: "Reason" }).fill(" ")
  await dialog.getByRole("button", { name: "Always allow" }).click()
  await expect(dialog.getByRole("alert")).toHaveText("Say why Vector may use it. The reason is kept with the entry.")
  expect(asked("local")).toHaveLength(0)
  await dialog.getByRole("textbox", { name: "Reason" }).fill("I read them")
  await dialog.getByRole("button", { name: "Always allow" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(root(page).getByText("Reason: I read them")).toBeVisible()
  expect(asked("local")[0]).toMatchObject({ allow: { add: [{ source: "release-notes", reason: "I read them" }] } })
  await button(page, "Remove Release notes").click()
  await expect(root(page).getByText("Reason: I read them")).toHaveCount(0)
})

test("the network log filters, shows a request's sizes, and says Clear erases both settings' log", async ({ page }) => {
  const asked = await open(page)
  await root(page).getByRole("button", { name: "Open", exact: true }).click()
  const log = page.getByRole("dialog", { name: "What Vector sent" })
  await expect(log.getByRole("row")).toHaveCount(7)
  await expect(log.getByText("Fix Codium P8 CI")).toBeVisible()
  await log.getByRole("button", { name: "Blocked or asked" }).click()
  await expect(log.getByRole("row")).toHaveCount(3)
  await log.getByRole("button", { name: "All", exact: true }).click()
  await log.getByRole("searchbox", { name: "Filter by host or service" }).fill("docs.")
  await expect(log.getByRole("row")).toHaveCount(2)
  await log.getByRole("button", { name: "Web reads" }).click()
  await expect(log.getByText("Sent 18.0 KB · Received 2.0 KB")).toBeVisible()
  const download = page.waitForEvent("download")
  await log.getByRole("button", { name: "Export CSV" }).click()
  expect((await download).suggestedFilename()).toMatch(/^vector-network-log-.*\.csv$/)
  await log.getByRole("button", { name: "Clear" }).click()
  const question = page.getByRole("alertdialog", { name: "Erase the network log?" })
  await expect(question).toContainText(
    "This erases the requests in memory, the counters and the log files on this computer. It cannot be undone.",
  )
  await page.keyboard.press("Escape")
  await expect(question).toHaveCount(0)
  await expect(log).toBeVisible()
  expect(asked("clear")).toHaveLength(0)
  await log.getByRole("button", { name: "Clear" }).click()
  await question.getByRole("button", { name: "Erase" }).click()
  await expect(log.getByText("The network log is erased.")).toBeVisible()
  await expect(log.getByText("Nothing yet. The log records requests while Vector Local is on.")).toBeVisible()
  expect(asked("clear")).toHaveLength(1)
  // The question says it erases the counters too, and the page behind it shows them.
  await page.keyboard.press("Escape")
  await expect(log).toHaveCount(0)
  await expect(root(page).getByText("Model calls: none yet")).toBeVisible()
})

test("the network log says what the last Clear did, and nothing of the one before", async ({ page }) => {
  await open(page)
  await root(page).getByRole("button", { name: "Open", exact: true }).click()
  const log = page.getByRole("dialog", { name: "What Vector sent" })
  const clear = async () => {
    await log.getByRole("button", { name: "Clear" }).click()
    await page
      .getByRole("alertdialog", { name: "Erase the network log?" })
      .getByRole("button", { name: "Erase" })
      .click()
  }
  const failing = { value: true }
  await page.route(/\/local\/egress$/, (route) =>
    failing.value && route.request().method() === "DELETE" ? route.abort() : route.fallback(),
  )
  await clear()
  await expect(log.getByRole("alert")).toBeVisible()
  await expect(log.getByRole("row")).toHaveCount(7)
  failing.value = false
  await clear()
  await expect(log.getByText("The network log is erased.")).toBeVisible()
  await expect(log.getByRole("alert")).toHaveCount(0)
  failing.value = true
  await clear()
  await expect(log.getByRole("alert")).toBeVisible()
  await expect(log.getByText("The network log is erased.")).toHaveCount(0)
})

test("a log erased in another window leaves the keyboard in the dialog", async ({ page }) => {
  await open(page)
  await root(page).getByRole("button", { name: "Open", exact: true }).click()
  const log = page.getByRole("dialog", { name: "What Vector sent" })
  await log.getByRole("button", { name: "Web reads" }).focus()
  await page.evaluate((url) => fetch(url, { method: "DELETE" }), "http://127.0.0.1:4096/local/egress")
  await expect(log.getByText("Nothing yet.")).toBeVisible({ timeout: 12_000 })
  await expect.poll(() => log.evaluate((node) => node.contains(document.activeElement))).toBe(true)
  await page.keyboard.press("Tab")
  await expect.poll(() => log.evaluate((node) => node.contains(document.activeElement))).toBe(true)
})

test("in a narrow window the log's columns line up", async ({ page }) => {
  await open(page)
  await root(page).getByRole("button", { name: "Open", exact: true }).click()
  await page.setViewportSize({ width: 700, height: 900 })
  const names = page.getByRole("dialog", { name: "What Vector sent" }).locator('[data-part="what"]')
  await expect(names).toHaveCount(6)
  const lefts = await names.evaluateAll((all) => all.map((node) => Math.round(node.getBoundingClientRect().left)))
  expect(new Set(lefts).size).toBe(1)
})

test("a log that zero data retention writes to as well names both settings, also before Clear", async ({ page }) => {
  await open(page, { shared: true })
  await root(page).getByRole("button", { name: "Open", exact: true }).click()
  const log = page.getByRole("dialog", { name: "What Vector sent" })
  await expect(log.getByRole("row")).toHaveCount(8)
  await expect(log).toContainText("while Vector Local or zero data retention was on")
  await expect(log).toContainText("Commands an agent runs, MCP servers and other programs on this computer")
  // Which of the two decided, as in today's log.
  const by = log.getByRole("group", { name: "Decided by" })
  await expect(by.getByRole("button", { name: "Any setting" })).toHaveAttribute("aria-pressed", "true")
  await by.getByRole("button", { name: "Zero data retention" }).click()
  await expect(log.getByRole("row")).toHaveCount(2)
  await expect(log.getByRole("row").nth(1)).toContainText("search.example")
  await by.getByRole("button", { name: "Vector Local" }).click()
  await expect(log.getByRole("row").filter({ hasText: "search.example" })).toHaveCount(0)
  await by.getByRole("button", { name: "Any setting" }).click()
  await expect(log.getByRole("row")).toHaveCount(8)
  await log.getByRole("searchbox", { name: "Filter by host or service" }).fill("search.example")
  await expect(log.getByRole("row")).toHaveCount(2)
  await log.getByRole("row").nth(1).getByRole("button").click()
  await expect(log.getByText("Decided by Zero data retention")).toBeVisible()
  await log.getByRole("button", { name: "Clear" }).click()
  await expect(page.getByRole("alertdialog", { name: "Erase the network log?" })).toContainText(
    "Vector Local and zero data retention keep one log, so it erases both.",
  )
})

test("the log renews itself without taking the focus, and Escape still closes it", async ({ page }) => {
  const local: Local = {}
  const asked = await open(page, local)
  await root(page).getByRole("button", { name: "Open", exact: true }).click()
  const log = page.getByRole("dialog", { name: "What Vector sent" })
  const web = log.getByRole("button", { name: "Web reads" })
  await web.click()
  const read = asked("log").length
  await expect.poll(() => asked("log").length, { timeout: 12_000 }).toBeGreaterThan(read)
  await expect(web).toBeFocused()
  await expect(log.getByText("Sent 18.0 KB · Received 2.0 KB")).toBeVisible()
  // A read that fails says so, and leaves the rows that were read before.
  local.unread = true
  await expect(log.getByRole("alert")).toContainText("The log file is damaged.", { timeout: 12_000 })
  await expect(web).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(log).toHaveCount(0)
  await expect(root(page)).toBeVisible()
})

test("after a restart the log still lists what it kept on this computer", async ({ page }) => {
  await open(page, { restarted: true })
  await root(page).getByRole("button", { name: "Open", exact: true }).click()
  const log = page.getByRole("dialog", { name: "What Vector sent" })
  await expect(log.getByRole("row")).toHaveCount(7)
  await expect(log.getByText("Nothing yet.")).toHaveCount(0)
})

test("a log that cannot be read is not called empty", async ({ page }) => {
  await open(page, { unread: true })
  await root(page).getByRole("button", { name: "Open", exact: true }).click()
  const log = page.getByRole("dialog", { name: "What Vector sent" })
  await expect(log.getByRole("alert")).toContainText("Vector could not read the network log.")
  await expect(log.getByText("Nothing yet.")).toHaveCount(0)
})

test("Run a check runs only when it is pressed", async ({ page }) => {
  const asked = await open(page)
  await expect(root(page).getByText("Including 46 helper requests")).toBeVisible()
  expect(asked("check")).toHaveLength(0)
  await button(page, "Run a check").click()
  await expect(root(page).getByText("Every layer passed, with 1 warning.")).toBeVisible()
  expect(asked("check")).toEqual([{}])
})

test("the setup walks its six steps and turns Vector Local on at the last", async ({ page }) => {
  const asked = await open(page, { off: true, policy: { endpoints: [], pins: {} } })
  await expect(root(page).getByText("No model server is on your list yet.")).toBeVisible()
  await button(page, "Set up Vector Local…").click()
  const setup = page.getByRole("dialog", { name: "Set up Vector Local" })
  const next = setup.getByRole("button", { name: "Next" })
  await expect(setup.getByRole("button", { name: "Back" })).toBeDisabled()
  await expect(setup.getByText("Your network · 3 models")).toBeVisible()
  await expect(setup.getByText("Next adds the 2 chosen servers to your list.")).toBeVisible()
  // Looking for servers put none on the list.
  expect(asked("servers")).toHaveLength(0)
  await next.click()
  await expect(setup.getByRole("cell", { name: "coder-large" })).toBeVisible()
  await expect(setup.getByRole("row").last()).toContainText("embed-small")
  await expect(setup.getByRole("row").last()).toContainText("Embeddings only")
  expect(asked("servers").map((body) => body.url)).toEqual(["http://gpu-box:8000/v1", "http://localhost:8080/v1"])
  await next.click()
  // The roles that are set already stay chosen, not the largest model the setup picks the first time.
  await expect(setup.getByRole("button", { name: /^Main agent coder-medium/ })).toBeVisible()
  await expect(setup.getByRole("button", { name: /^Vectorscope Same as/ })).toBeVisible()
  await next.click()
  expect(asked("check")).toHaveLength(0)
  await setup.getByRole("button", { name: "Check models" }).click()
  await expect(setup.getByRole("list", { name: "Check results" }).getByText("Pass").first()).toBeVisible()
  await next.click()
  await setup.getByRole("radio", { name: /^None/ }).check({ force: true })
  await next.click()
  await expect(setup.getByText("coder-medium on gpu-box")).toBeVisible()
  await expect(setup.getByText("gpu-box, This computer")).toBeVisible()
  expect(asked("local")).toHaveLength(0)
  expect(asked("config")).toHaveLength(0)
  await setup.getByRole("button", { name: "Turn on Vector Local" }).click()
  await expect(setup).toHaveCount(0)
  await expect(root(page).getByRole("switch", { name: "Vector Local" })).toBeChecked()
  expect(asked("local")).toEqual([{ enabled: true, web: "none", by: "app" }])
  expect(asked("config")[0]).toMatchObject({ model: "gpu-box/coder-medium" })
})

test("the setup can be walked by keyboard: no step, and no search for servers, loses the focus", async ({ page }) => {
  await open(page, { off: true, policy: { endpoints: [], pins: {} } })
  await button(page, "Set up Vector Local…").click()
  const setup = page.getByRole("dialog", { name: "Set up Vector Local" })
  const next = setup.getByRole("button", { name: "Next" })
  const step = (index: number) =>
    expect(setup.locator('[data-part="steps"] > li').nth(index)).toHaveAttribute("aria-current", "step")
  const inside = () =>
    expect.poll(() => setup.evaluate((element) => element.contains(document.activeElement))).toBe(true)
  await expect(setup.getByText("Your network · 3 models")).toBeVisible()
  const again = setup.getByRole("button", { name: "Find again" })
  await again.focus()
  await page.keyboard.press("Enter")
  await expect(again).toBeFocused()
  await next.focus()
  for (const index of [1, 2, 3, 4]) {
    await page.keyboard.press("Enter")
    await step(index)
    await expect(next).toBeFocused()
  }
  // The last step has other buttons: neither of them is under the key that was just pressed.
  await page.keyboard.press("Enter")
  await step(5)
  await inside()
  await expect(setup.getByRole("button", { name: "Turn on Vector Local" })).not.toBeFocused()
  await setup.getByRole("button", { name: "Back" }).focus()
  for (const index of [4, 3, 2, 1, 0]) {
    await page.keyboard.press("Enter")
    await step(index)
  }
  // Back is off on the first step.
  await inside()
})

test("the setup finished without turning it on saves the roles alone", async ({ page }) => {
  const asked = await open(page, { off: true })
  await button(page, "Set up Vector Local…").click()
  const setup = page.getByRole("dialog", { name: "Set up Vector Local" })
  for (const _ of Array.from({ length: 5 })) await setup.getByRole("button", { name: "Next" }).click()
  await setup.getByRole("button", { name: "Finish without turning it on" }).click()
  await expect(setup).toHaveCount(0)
  await expect(root(page).getByText("Roles saved. Vector Local stays off.")).toBeVisible()
  expect(asked("local")).toHaveLength(0)
  expect(asked("config")).toHaveLength(1)
})

test("Back in the setup: the check can run again, and the last step lists what is on the list", async ({ page }) => {
  await open(page, { off: true, policy: { endpoints: [], pins: {} } })
  await button(page, "Set up Vector Local…").click()
  const setup = page.getByRole("dialog", { name: "Set up Vector Local" })
  const next = setup.getByRole("button", { name: "Next" })
  const back = setup.getByRole("button", { name: "Back" })
  const check = setup.getByRole("button", { name: "Check models" })
  for (const _ of Array.from({ length: 3 })) await next.click()
  await check.click()
  await expect(setup.getByRole("list", { name: "Check results" }).getByText("Pass").first()).toBeVisible()
  await expect(check).toBeVisible()
  for (const _ of Array.from({ length: 3 })) await back.click()
  await setup.getByRole("checkbox", { name: "Use This computer" }).uncheck({ force: true })
  await expect(setup.getByText("Next adds the chosen server to your list.")).toBeVisible()
  await next.click()
  await expect(setup.getByRole("cell", { name: "coder-large" })).toBeVisible()
  await expect(setup.getByRole("cell", { name: "coder-small" })).toHaveCount(0)
  for (const _ of Array.from({ length: 2 })) await next.click()
  await expect(check).toBeVisible()
  for (const _ of Array.from({ length: 2 })) await next.click()
  await expect(setup.getByText("This computer, gpu-box")).toBeVisible()
})

test("the setup finished with Vector Local on does not say it is off", async ({ page }) => {
  await open(page)
  await button(page, "Set up Vector Local…").click()
  const setup = page.getByRole("dialog", { name: "Set up Vector Local" })
  for (const _ of Array.from({ length: 5 })) await setup.getByRole("button", { name: "Next" }).click()
  await setup.getByRole("button", { name: "Finish without turning it on" }).click()
  await expect(root(page).getByText("Roles saved. Vector Local is still on.")).toBeVisible()
  await expect(root(page).getByText("stays off")).toHaveCount(0)
})

test("under a company lock nothing kept can change, and Allow… offers no Always allow", async ({ page }) => {
  await open(page, {
    status: { locked: ["enabled", "web", "endpoints", "allow"] },
    policy: {
      lock: true,
      locked_keys: ["model"],
      endpoints: [{ origin: "https://models.example.com", from: "managed" }],
      allow: [{ source: "github", reason: "Reviews", added_by: "managed", added_at: 1 }],
    },
  })
  await expect(root(page).getByRole("switch", { name: "Vector Local" })).toBeDisabled()
  await expect(root(page).getByRole("button", { name: /^Web access Your network only/ })).toBeDisabled()
  await expect(button(page, "Add server")).toBeDisabled()
  await expect(root(page).getByRole("button", { name: /^Main agent/ })).toBeDisabled()
  await expect(root(page).getByText("Listed by your company", { exact: true })).toBeVisible()
  await expect(root(page).getByRole("button", { name: /^Remove/ })).toHaveCount(0)
  await expect(root(page).getByText("Set by your company. Ask your administrator to change it.").first()).toBeVisible()
  await button(page, "Allow Release notes…").click()
  const dialog = page.getByRole("dialog", { name: "Allow Release notes?" })
  await expect(dialog.getByText("Set by your company. Ask your administrator to change it.")).toBeVisible()
  await expect(dialog.getByRole("button", { name: "Always allow" })).toHaveCount(0)
})

test("a guest is told whose settings these are and sees none", async ({ page }) => {
  await open(page, { guest: true })
  await expect(
    root(page).getByText("Vector Local and its network log are visible to the owner of this Vector."),
  ).toBeVisible()
  await expect(root(page).getByRole("switch")).toHaveCount(0)
})

for (const width of [772, 540]) {
  test(`the page fits in a window of ${width} px`, async ({ page }) => {
    await open(page, {}, { width })
    await button(page, "Add server").click()
    await button(page, "Show more roles").click()
    await button(page, "What Vector Local covers").click()
    await button(page, "Run a check").click()
    await expect(root(page).getByText("Every layer passed, with 1 warning.")).toBeVisible()
    const overflow = await root(page).evaluate((node) => {
      const column = node.querySelector('[data-part="column"]')!.getBoundingClientRect()
      return [...node.querySelectorAll('[data-part="column"] *')]
        .filter((item) => item.getBoundingClientRect().right > column.right + 1)
        .map((item) => `${item.getAttribute("data-part") ?? item.tagName} ${item.textContent?.slice(0, 40)}`)
    })
    expect(overflow).toEqual([])
    await page.screenshot({ path: test.info().outputPath(`local-${width}.png`) })
  })
}
