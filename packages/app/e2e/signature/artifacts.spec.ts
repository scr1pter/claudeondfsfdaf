// The Artifacts pane (U45): the list and its filters, the preview and its pager, the keyboard, what is asked of the
// engine, sharing, the person's own names and removals, and that nothing of it exists with the flag off.
// Run: bunx playwright test e2e/signature/artifacts.spec.ts (CI only).
import { expect, test, type Page, type Request } from "@playwright/test"
import scenario, {
  ARTIFACTS_KEY,
  ARTIFACTS_NOW,
  HIDDEN,
  RENAMES,
  RESEARCH_ID,
  STACK_ID,
} from "../tools/signature-scenarios/artifacts"
import { installScenario, projects } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"
import { typeBehind } from "./type-behind"

type Options = Parameters<typeof scenario>[0] & { on?: boolean; kept?: boolean; events?: () => unknown[] }

async function open(page: Page, options: Options = {}, routes?: () => Promise<unknown>) {
  const setup = scenario(options)
  if (options.events) setup.mock.events = options.events
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  // After the scenario's, so these answer first.
  await routes?.()
  await seedSignature(page, {
    on: options.on,
    storage: {
      ...setup.storage,
      // `kept` leaves what an earlier visit stored, for the test that reloads.
      ...(options.kept
        ? {}
        : { [ARTIFACTS_KEY]: JSON.stringify({ titles: RENAMES, hidden: HIDDEN, scope: "project", type: "all" }) }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const pane = (page: Page) => page.locator('[data-vxs-screen="artifacts"]')
const rows = (page: Page) => pane(page).locator("[data-artifact]")
const row = (page: Page, name: RegExp) => pane(page).getByRole("button", { name })

async function openPane(page: Page) {
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.getByRole("menuitemradio", { name: /^Artifacts/ }).click()
  await expect(pane(page)).toBeVisible()
}

function watch(page: Page, pattern: RegExp) {
  const seen: string[] = []
  page.on("request", (request: Request) => {
    if (pattern.test(request.url()) && ["fetch", "xhr"].includes(request.resourceType())) seen.push(request.url())
  })
  return seen
}

test("scope, type and text filters narrow the list, and Clear filter brings it back", async ({ page }) => {
  await open(page)
  await openPane(page)
  await expect(rows(page)).toHaveCount(7)
  await pane(page).getByRole("button", { name: "This session", exact: true }).click()
  await expect(rows(page)).toHaveCount(4)
  await pane(page).getByRole("button", { name: "This repository", exact: true }).click()

  await pane(page).getByRole("button", { name: "Type: All types" }).click()
  const menu = page.getByRole("menu", { name: "Filter by type" })
  await expect(menu.getByRole("menuitemradio")).toHaveText([
    "All types7",
    "Pages1",
    "Documents1",
    "Diagrams1",
    "Reports1",
    "Screenshots3",
  ])
  await menu.getByRole("menuitemradio", { name: /^Screenshots/ }).click()
  await expect(rows(page)).toHaveCount(3)

  await pane(page).getByRole("button", { name: "Filter artifacts" }).click()
  const field = pane(page).getByRole("textbox", { name: "Filter artifacts" })
  await expect(field).toBeFocused()
  await field.fill("tablet")
  await expect(rows(page)).toHaveCount(1)
  // This Escape drops the word an input method is still composing, and nothing else.
  await field.dispatchEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true })
  await expect(field).toHaveValue("tablet")
  await field.fill("no such thing")
  await expect(pane(page).getByText("No artifacts match")).toBeVisible()
  await pane(page).getByRole("button", { name: "Clear filter" }).click()
  await expect(rows(page)).toHaveCount(7)
})

test("a session's rows fold under its head", async ({ page }) => {
  await open(page)
  await openPane(page)
  const head = pane(page).getByRole("button", { name: /^Check the Codium page at tablet width/ })
  await expect(head).toHaveAttribute("aria-expanded", "true")
  await head.click()
  await expect(head).toHaveAttribute("aria-expanded", "false")
  await expect(rows(page)).toHaveCount(5)
})

test("the pager follows the filtered list and wraps; Esc goes back to the row, and only then closes the panel", async ({
  page,
}) => {
  await open(page)
  await openPane(page)
  await row(page, /^Page: Plan cards/).focus()
  await page.keyboard.press("Enter")
  await expect(pane(page).getByRole("button", { name: "Back to Artifacts" })).toBeFocused()
  await expect(pane(page).getByText("1/7")).toBeVisible()
  await pane(page).getByRole("button", { name: "Previous artifact" }).click()
  await expect(pane(page).getByText("7/7")).toBeVisible()
  await expect(pane(page).getByRole("article", { name: "What people ask about Codium" })).toBeVisible()
  await pane(page).getByRole("button", { name: "Next artifact" }).click()
  await expect(pane(page).getByText("1/7")).toBeVisible()

  // A menu takes its own Esc.
  await pane(page).getByRole("button", { name: "More actions" }).click()
  await expect(page.getByRole("menu", { name: "Artifact actions" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu", { name: "Artifact actions" })).toBeHidden()
  await expect(pane(page).getByText("1/7")).toBeVisible()

  await page.keyboard.press("Escape")
  await expect(row(page, /^Page: Plan cards/)).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(page.locator("#review-panel:not([inert])")).toHaveCount(0)
})

test("a file known to be too big, or gone, is never read", async ({ page }) => {
  const asked = watch(page, /\/file\/content/)
  await open(page, {}, () =>
    page.route(/\/artifact(?:\?|$)/, (route) => {
      const file = (path: string, source: object) => ({
        id: `file:ses_other:${path}`,
        kind: "document",
        title: path,
        detail: path,
        sessionID: "ses_other",
        messageID: "msg_1",
        partID: "prt_1",
        created: 1,
        updated: 1,
        source: { type: "file", path, ...source },
      })
      return route.fulfill({
        json: {
          sessions: [{ id: "ses_other", title: "Another", updated: 1 }],
          more: false,
          items: [file("big.md", { exists: true, size: 6_000_000 }), file("gone.md", { exists: false })],
        },
      })
    }),
  )
  await openPane(page)
  await row(page, /^Document: big\.md/).click()
  await expect(pane(page).getByText("This file is too big to preview.")).toBeVisible()
  await expect(pane(page).getByRole("button", { name: "Download" }).last()).toBeEnabled()
  await pane(page).getByRole("button", { name: "Next artifact" }).click()
  await expect(pane(page).getByText("This file isn’t in the repository any more.")).toBeVisible()
  await expect(pane(page).getByRole("button", { name: "Open", exact: true })).toBeDisabled()
  expect(asked.filter((url) => /big|gone/.test(url))).toEqual([])
})

/** The public copy of a session that follows it, as the engine tells of it. */
const share = () => ({
  id: "a".repeat(32),
  url: `https://vectordev.ai/s/${"a".repeat(32)}`,
  expiresAt: ARTIFACTS_NOW + 86_400_000,
  updatedAt: ARTIFACTS_NOW,
  revision: 1,
  updates: true,
})

test("Copy share link opens the share dialog for a private session and copies the message's link for a public one", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => void Object.assign(window, { copied: text }) },
    })
  })
  const shared = { on: false }
  await open(page, {}, async () => {
    await page.route(new RegExp(`/session/${STACK_ID}(?:\\?|$)`), async (route) => {
      if (!shared.on) return route.fallback()
      return route.fulfill({ json: { id: STACK_ID, share: share() } })
    })
    await page.route(/\/share\/preview(?:\?|$)/, (route) =>
      route.fulfill({ json: { messages: [{ id: "msg_3000_stack_user" }, { id: "msg_3001_stack_assistant" }] } }),
    )
  })
  await openPane(page)
  await row(page, /^Page: Plan cards/).click()
  await pane(page).getByRole("button", { name: "Copy share link" }).click()
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  expect(await page.evaluate(() => Reflect.get(window, "copied"))).toBeUndefined()

  shared.on = true
  await pane(page).getByRole("button", { name: "Copy share link" }).click()
  await expect(pane(page).getByRole("status").filter({ hasText: "Link copied" })).toBeVisible()
  expect(await page.evaluate(() => Reflect.get(window, "copied"))).toBe(`${share().url}#message-2`)
})

for (const old of [
  { name: "is a one-time copy", share: { updates: false } },
  { name: "has expired", share: { expiresAt: ARTIFACTS_NOW - 1 } },
  { name: "is from before the artifact", share: { updatedAt: 1 } },
])
  test(`Copy share link gives no link when the public copy ${old.name}`, async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async (text: string) => void Object.assign(window, { copied: text }) },
      })
    })
    const shared = { on: false }
    await open(page, {}, async () => {
      await page.route(new RegExp(`/session/${STACK_ID}(?:\\?|$)`), (route) => {
        if (!shared.on) return route.fallback()
        return route.fulfill({ json: { id: STACK_ID, share: { ...share(), ...old.share } } })
      })
      await page.route(/\/share\/preview(?:\?|$)/, (route) =>
        route.fulfill({ json: { messages: [{ id: "msg_3000_stack_user" }, { id: "msg_3001_stack_assistant" }] } }),
      )
    })
    await openPane(page)
    await row(page, /^Page: Plan cards/).click()
    shared.on = true
    await pane(page).getByRole("button", { name: "Copy share link" }).click()
    await expect(
      pane(page).getByRole("status").filter({
        hasText: "This session’s public copy may not include this artifact, so there is no link to copy.",
      }),
    ).toBeVisible()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    expect(await page.evaluate(() => Reflect.get(window, "copied"))).toBeUndefined()
  })

for (const how of ["Enter", "click"] as const)
  test(`letters typed right behind Rename are in the title, by ${how}`, async ({ page }) => {
    await open(page, { kept: true })
    await openPane(page)
    await row(page, /^Document: Tablet check notes/).click()
    await pane(page).getByRole("button", { name: "More actions" }).click()
    await typeBehind(page, page.getByRole("menuitem", { name: "Rename…" }), how, "Pin Down it")
    await expect(page.getByRole("dialog").getByRole("textbox", { name: "Title" })).toHaveValue("Pin Down it")
  })

test("Rename and Delete change this list only, and last over a reload", async ({ page }) => {
  const writes: string[] = []
  page.on("request", (request) => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method()) && /\/file/.test(request.url()))
      writes.push(request.url())
  })
  await open(page, { kept: true })
  await openPane(page)
  await row(page, /^Document: Tablet check notes/).click()
  await pane(page).getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Rename…" }).click()
  await page.getByRole("dialog").getByRole("textbox", { name: "Title" }).fill("My notes")
  await page.keyboard.press("Enter")
  await expect(pane(page).getByText("My notes", { exact: true })).toBeVisible()
  await pane(page).getByRole("button", { name: "Next artifact" }).click()
  await pane(page).getByRole("button", { name: "Previous artifact" }).click()
  await pane(page).getByRole("button", { name: "Back to Artifacts" }).click()

  await row(page, /^Screenshot: Before/).click()
  await pane(page).getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Delete…" }).click()
  const dialog = page.getByRole("dialog", { name: "Delete from Artifacts?" })
  await expect(dialog).toContainText("The file and the chat stay as they are.")
  await dialog.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(row(page, /^Screenshot: Before/)).toHaveCount(0)
  expect(writes).toEqual([])

  await page.reload()
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  if (!(await pane(page).isVisible())) await openPane(page)
  await expect(row(page, /^Document: My notes/)).toBeVisible()
  await expect(row(page, /^Screenshot: Before/)).toHaveCount(0)
})

test("an engine without the list shows this session only, with no scope control", async ({ page }) => {
  await open(page, { route: "missing" })
  await openPane(page)
  await expect(rows(page)).toHaveCount(4)
  await expect(pane(page).getByRole("group", { name: "Scope" })).toHaveCount(0)
})

test("a failed list keeps this session's rows and tries again", async ({ page }) => {
  const down = { on: true }
  await open(page, {}, () =>
    page.route(/\/artifact(?:\?|$)/, (route) =>
      down.on ? route.fulfill({ status: 500, json: {} }) : route.fallback(),
    ),
  )
  await openPane(page)
  await expect(pane(page).getByText("Couldn’t load the other sessions.")).toBeVisible()
  await expect(rows(page)).toHaveCount(4)
  down.on = false
  await pane(page).getByRole("button", { name: "Try again" }).click()
  await expect(rows(page)).toHaveCount(7)
})

test("a page file is drawn by the desktop app, and shows its source in a browser window", async ({ page }) => {
  const html = "<title>Plan</title><script>window.parent.hacked = 1</script><h1>Plan</h1>"
  const setup = () =>
    page.route(/\/artifact(?:\?|$)/, (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: "file:ses_other:plan.html",
              kind: "page",
              title: "plan.html",
              detail: "plan.html",
              sessionID: "ses_other",
              messageID: "msg_1",
              partID: "prt_1",
              created: 1,
              updated: 1,
              source: { type: "file", path: "plan.html", exists: true, size: html.length },
            },
          ],
          sessions: [{ id: "ses_other", title: "Another", updated: 1 }],
          more: false,
        },
      }),
    )
  await open(page, {}, async () => {
    await setup()
    await page.route(/\/file\/content/, (route) =>
      route.request().url().includes("plan.html")
        ? route.fulfill({ json: { type: "text", content: html } })
        : route.fallback(),
    )
  })
  await openPane(page)
  // The page's own title, once its text is there.
  await row(page, /^Page: Plan,/).click()
  await expect(pane(page).getByText("Page previews need the Vector desktop app.")).toBeVisible()
  await expect(pane(page).locator("pre")).toHaveText(html)
  await expect(pane(page).locator("iframe, webview, object, embed")).toHaveCount(0)
  expect(await page.evaluate(() => Reflect.get(window, "hacked"))).toBeUndefined()
})

test("with nothing made yet the pane says so", async ({ page }) => {
  await open(page, { empty: true })
  await openPane(page)
  await expect(pane(page).getByText("Nothing to look at yet")).toBeVisible()
})

test("a written file's row in the chat opens it in the pane", async ({ page }) => {
  await open(page)
  const button = page.locator('[data-vxs-part="chat-artifact"]').getByRole("button", { name: "Open in Artifacts" })
  await button.last().focus()
  await page.keyboard.press("Enter")
  await expect(pane(page).getByRole("img", { name: "Card breakpoints" })).toBeVisible()
})

test("flag off: no pane, no button in the chat, no request", async ({ page }) => {
  const asked = watch(page, /\/artifact(?:\?|$)/)
  await open(page, { on: false })
  await expect(page.getByText("The cards now stack in one column", { exact: false })).toBeVisible()
  await expect(pane(page)).toHaveCount(0)
  await expect(page.locator('[data-vxs-part="chat-artifact"]')).toHaveCount(0)
  expect(asked).toEqual([])
})

const OTHER = {
  sessions: [{ id: "ses_other", title: "Another", updated: 1 }],
  more: false,
  items: [
    {
      id: "file:ses_other:other.md",
      kind: "document",
      title: "other.md",
      detail: "other.md",
      sessionID: "ses_other",
      messageID: "msg_1",
      partID: "prt_1",
      created: 1,
      updated: 1,
      source: { type: "file", path: "other.md", exists: true, size: 6_000_000 },
    },
  ],
}

const toPlace = async (page: Page) => {
  await page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: "Artifacts" }).click()
  await expect(pane(page).locator('[data-part="stage"] [data-part="preview-head"]')).toBeVisible()
}

test("the sidebar row opens the full screen: list and preview side by side", async ({ page }) => {
  await open(page)
  await toPlace(page)
  await expect(page).toHaveURL(/\/place\/artifacts/)
  const side = pane(page).locator('[data-part="side"]')
  const head = pane(page).locator('[data-part="preview-head"]')
  await expect(side.getByRole("button", { name: /^Page: Plan cards/ })).toBeVisible()
  await expect(side.getByRole("group", { name: "Scope" })).toHaveCount(0)
  await expect(head.getByRole("button", { name: "Back to Artifacts" })).toHaveCount(0)
  await expect(head).toContainText("1/7")
  await side.getByRole("button", { name: /^Document: Tablet check notes/ }).click()
  await expect(head).toContainText("Tablet check notes")
  await expect(pane(page).getByRole("heading", { name: "Findings" })).toBeVisible()
  await head.getByRole("button", { name: "Next artifact" }).click()
  await expect(head).toContainText("What people ask about Codium")
  await head.getByRole("button", { name: "Copy share link" }).click()
  await expect(page.getByRole("dialog")).toBeVisible()
})

test("the full screen lists every open project, and one can be picked", async ({ page }) => {
  // The scenario answers for its own project; a second one answers with a file of its own.
  await open(page, {}, () =>
    page.route(/\/artifact(?:\?|$)/, async (route) => {
      const request = route.request()
      const asked = `${request.url()} ${request.headers()["x-vector-directory"] ?? ""}`
      if (decodeURIComponent(asked).includes("/vector-codium")) return route.fulfill({ json: OTHER })
      if (decodeURIComponent(asked).includes("vectordev.ai")) return route.fallback()
      return route.fulfill({ json: { items: [], sessions: [], more: false } })
    }),
  )
  await toPlace(page)
  const heads = pane(page).locator('[data-part="project"]')
  await expect(heads).toHaveText(["vectordev.ai", "vector-codium"])
  await expect(row(page, /^Document: other\.md/)).toBeVisible()
  await pane(page).getByRole("button", { name: "Repository: All repositories" }).click()
  await page.getByRole("menuitemradio", { name: "vector-codium" }).click()
  await expect(page).toHaveURL(/\/place\/artifacts\/.+/)
  await expect(rows(page)).toHaveCount(1)
  await expect(pane(page).locator('[data-part="preview-head"]')).toContainText("1/1")
  await page.goBack()
  await expect(rows(page)).toHaveCount(8)
})

test("on the full screen, Open and Add to chat finish in the artifact's own session", async ({ page }) => {
  await open(page)
  await toPlace(page)
  await pane(page)
    .getByRole("button", { name: /^Diagram: Card breakpoints/ })
    .click()
  await pane(page).getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Add to chat" }).click()
  await expect(page).toHaveURL(/\/session\//)
  await expect(pane(page).getByText("Added to chat")).toBeVisible()
  // The chip shortens the name.
  await expect(page.locator('[data-component="session-prompt-dock"]')).toContainText(/codium-br.*\.svg/)
  await toPlace(page)
  await pane(page)
    .getByRole("button", { name: /^Diagram: Card breakpoints/ })
    .click()
  await pane(page).getByRole("button", { name: "Open", exact: true }).click()
  await expect(page).toHaveURL(/\/session\//)
  await expect(page.getByRole("tab", { name: /codium-breakpoints\.svg/ }).first()).toBeVisible()
})

test("the focus stays with the person through Rename, Delete, Clear filter and a folded session", async ({ page }) => {
  await open(page)
  await openPane(page)
  await row(page, /^Document: Tablet check notes/).click()
  await pane(page).getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Rename…" }).click()
  await expect(page.getByRole("textbox", { name: "Title" })).toBeFocused()
  await page.keyboard.type("Typed name")
  await page.keyboard.press("Enter")
  await expect(pane(page).locator('[data-part="preview-head"]')).toContainText("Typed name")
  await expect(pane(page).getByRole("button", { name: "More actions" })).toBeFocused()

  await page.keyboard.press("Enter")
  await page.getByRole("menuitem", { name: "Delete…" }).click()
  await page.getByRole("button", { name: "Cancel" }).click()
  await expect(pane(page).getByRole("button", { name: "More actions" })).toBeFocused()
  await page.keyboard.press("Enter")
  await page.getByRole("menuitem", { name: "Delete…" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click()
  await expect(row(page, /^Report: What people ask/)).toBeFocused()

  await pane(page).getByRole("button", { name: "Filter artifacts" }).click()
  await page.keyboard.type("nothing like it")
  await pane(page).getByRole("button", { name: "Clear filter" }).click()
  await expect(pane(page).getByRole("button", { name: "Filter artifacts" })).toBeFocused()

  await pane(page)
    .getByRole("button", { name: /^Draft the Codium FAQ/ })
    .click()
  await expect(row(page, /^Report: What people ask/)).toHaveCount(0)
  await row(page, /^Screenshot: Codium page/).click()
  await pane(page).getByRole("button", { name: "Next artifact" }).click()
  await page.keyboard.press("Escape")
  await expect(row(page, /^Report: What people ask/)).toBeFocused()
})

test("the keyboard scrolls the preview, and goes with an artifact opened from the chat", async ({ page }) => {
  await open(page)
  const button = page.locator('[data-vxs-part="chat-artifact"]').getByRole("button", { name: "Open in Artifacts" })
  await button.last().focus()
  await page.keyboard.press("Enter")
  await expect(pane(page).getByRole("button", { name: "Back to Artifacts" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(rows(page).first()).toBeVisible()
  await row(page, /^Page: Plan cards/).click()
  const body = pane(page).getByRole("region")
  await expect(body.getByRole("img")).toBeVisible()
  await body.focus()
  await page.keyboard.press("PageDown")
  await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
})

test("a helper's file stays in the list, and a later answer replaces the one for this session alone", async ({
  page,
}) => {
  const answers = { covered: false }
  const item = {
    id: `file:${STACK_ID}:helper-notes.md`,
    kind: "document",
    title: "helper-notes.md",
    detail: "helper-notes.md",
    sessionID: STACK_ID,
    messageID: "msg_of_a_helper",
    partID: "prt_1",
    created: 1,
    updated: 1,
    source: { type: "file", path: "helper-notes.md", exists: true, size: 6_000_000 },
  }
  await open(page, {}, () =>
    page.route(/\/artifact(?:\?|$)/, (route) => {
      const alone = new URL(route.request().url()).searchParams.has("sessionID")
      const items = alone ? [item] : answers.covered ? [{ ...item, source: { ...item.source, exists: false } }] : []
      return route.fulfill({ json: { items, sessions: [{ id: STACK_ID, title: "Stack", updated: 1 }], more: false } })
    }),
  )
  await openPane(page)
  await expect(row(page, /^Document: helper-notes\.md/)).toBeVisible()
  await expect(pane(page).locator("[data-missing]")).toHaveCount(0)
  // Coming back to the pane asks again, and now the project's own list has it.
  answers.covered = true
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.getByRole("menuitemradio", { name: /^Context/ }).click()
  await openPane(page)
  await expect(pane(page).locator("[data-missing]")).toHaveCount(1)
})

test("the desktop app's picture of a page is what the pane shows, and only a picture", async ({ page }) => {
  const html = "<title>Plan</title><h1>Plan</h1>"
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
  await open(page, {}, async () => {
    await page.route(/\/artifact(?:\?|$)/, (route) =>
      route.fulfill({
        json: {
          items: ["good.html", "bad.html"].map((path) => ({
            id: `file:ses_other:${path}`,
            kind: "page",
            title: path,
            detail: path,
            sessionID: "ses_other",
            messageID: "msg_1",
            partID: "prt_1",
            created: 1,
            updated: 1,
            source: { type: "file", path, exists: true, size: html.length },
          })),
          sessions: [{ id: "ses_other", title: "Another", updated: 1 }],
          more: false,
        },
      }),
    )
    await page.route(/\/file\/content/, (route) =>
      /good\.html|bad\.html/.test(route.request().url())
        ? route.fulfill({
            json: { type: "text", content: route.request().url().includes("bad") ? `${html}<p>bad</p>` : html },
          })
        : route.fallback(),
    )
  })
  // Added late: the app itself must go on as in a browser window.
  await page.evaluate((picture) => {
    Reflect.set(window, "api", {
      captureArtifact: async (input: { html: string }) =>
        input.html.includes("bad")
          ? { ok: true, png: "https://evil.test/a.png", height: 1 }
          : { ok: true, png: picture, height: 1 },
    })
  }, png)
  await openPane(page)
  const pages = pane(page).locator('[data-artifact*=".html"]')
  await pages.nth(1).click()
  await expect(pane(page).getByRole("region").getByRole("img")).toHaveAttribute("src", png)
  await pane(page).getByRole("button", { name: "Previous artifact" }).click()
  await expect(pane(page).getByText("Vector couldn’t draw this page.")).toBeVisible()
  await expect(pane(page).locator('img[src^="http"]')).toHaveCount(0)
})

const made = (session: string, path: string, at: number, kind = "document") => ({
  id: `file:${session}:${path}`,
  kind,
  title: path,
  detail: path,
  sessionID: session,
  messageID: "msg_1",
  partID: "prt_1",
  created: at,
  updated: at,
  source: { type: "file", path, exists: true, size: 9 },
})
const answer = (session: string, items: ReturnType<typeof made>[]) => ({
  items,
  sessions: items.length ? [{ id: session, title: session, updated: 1 }] : [],
  more: false,
})
const directoryOf = (request: { url(): string; headers(): Record<string, string> }) =>
  decodeURIComponent(`${request.url()} ${request.headers()["x-vector-directory"] ?? ""}`)

test("on the full screen a repository with nothing made keeps the way back to the others", async ({ page }) => {
  await open(page, {}, () =>
    page.route(/\/artifact(?:\?|$)/, (route) =>
      directoryOf(route.request()).includes("vectordev.ai")
        ? route.fallback()
        : route.fulfill({ json: answer("x", []) }),
    ),
  )
  await toPlace(page)
  await expect(rows(page)).toHaveCount(7)
  await pane(page).getByRole("button", { name: "Repository: All repositories" }).click()
  await page.getByRole("menuitemradio", { name: "vector-codium" }).click()
  await expect(pane(page).getByText("Nothing to look at yet")).toBeVisible()
  await pane(page).getByRole("button", { name: "Repository: vector-codium" }).click()
  await page.getByRole("menuitemradio", { name: "All repositories" }).click()
  await expect(rows(page)).toHaveCount(7)
})

test("a repository that never answers stops neither the others nor the preview", async ({ page }) => {
  const asked: string[] = []
  await page.clock.install()
  await open(page, {}, () =>
    page.route(/\/artifact(?:\?|$)/, (route) => {
      const directory = directoryOf(route.request())
      asked.push(directory)
      // The first question is left open.
      if (asked.length === 1) return
      if (directory.includes("vectordev.ai")) return route.fallback()
      return route.fulfill({ json: answer("x", []) })
    }),
  )
  await page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: "Artifacts" }).click()
  await expect.poll(() => asked.length).toBe(1)
  expect(asked[0]).not.toContain("vectordev.ai")
  await page.clock.fastForward(21_000)
  await expect(pane(page).getByText("Couldn’t load every repository.")).toBeVisible()
  await expect(rows(page)).toHaveCount(7)
})

test("the first preview stays when another repository answers later with newer work", async ({ page }) => {
  const held: { go?: () => void } = {}
  const wait = new Promise<void>((resolve) => (held.go = resolve))
  await open(page, {}, () =>
    page.route(/\/artifact(?:\?|$)/, async (route) => {
      const directory = directoryOf(route.request())
      if (directory.includes("vectordev.ai")) return route.fallback()
      if (directory.includes("/vector-hands")) {
        await wait
        return route.fulfill({ json: answer("ses_new", [made("ses_new", "newest.md", Date.now() + 1e9)]) })
      }
      if (directory.includes("/vector-codium"))
        return route.fulfill({ json: answer("ses_old", [made("ses_old", "first.md", 1)]) })
      return route.fulfill({ json: answer("x", []) })
    }),
  )
  await toPlace(page)
  const title = pane(page).locator('[data-part="preview-head"] [data-part="title"]')
  await expect(title).toBeVisible()
  const before = await title.textContent()
  held.go?.()
  await expect(row(page, /^Document: newest\.md/)).toBeVisible()
  await expect(title).toHaveText(before ?? "")
})

test("a window too narrow for a session's side panel does not offer what needs it", async ({ page }) => {
  await open(page)
  await toPlace(page)
  await page.setViewportSize({ width: 700, height: 900 })
  await row(page, /^Document: Tablet check notes/).click()
  await expect(pane(page).getByRole("button", { name: "Back to Artifacts" })).toBeVisible()
  await expect(pane(page).getByRole("button", { name: "Open", exact: true })).toHaveCount(0)
  await pane(page).getByRole("button", { name: "More actions" }).click()
  await expect(page.getByRole("menuitem", { name: "Show in session" })).toBeVisible()
  await expect(page.getByRole("menuitem", { name: "Add to chat" })).toHaveCount(0)
})

test("hostile files are listed and shown without holding up the window", async ({ page }) => {
  const files: Record<string, string> = {
    "a.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"><style>g{filter:blur(90px) drop-shadow(9px 9px 90px red)}</style>${"<g>".repeat(300)}<rect width="900" height="900"/>${"</g>".repeat(300)}</svg>`,
    "b.html": "<b></p>".repeat(30_000),
    "c.md": `<div>\n${"<img ".repeat(50_000)}`,
    "d.md": "[a](".repeat(60_000),
    "e.md": "- *a\n".repeat(50_000),
  }
  await open(page, {}, async () => {
    await page.route(/\/artifact(?:\?|$)/, (route) =>
      route.fulfill({
        json: answer("ses_h", [
          made("ses_h", "a.svg", 3, "diagram"),
          made("ses_h", "b.html", 2, "page"),
          made("ses_h", "c.md", 1),
          made("ses_h", "d.md", 1),
          made("ses_h", "e.md", 1),
        ]),
      }),
    )
    await page.route(/\/file\/content/, (route) => {
      const name = Object.keys(files).find((path) => route.request().url().includes(path))
      return name ? route.fulfill({ json: { type: "text", content: files[name] } }) : route.fallback()
    })
  })
  await openPane(page)
  for (const name of [
    /^Diagram: a\.svg/,
    /^Page: b\.html/,
    /^Document: c\.md/,
    /^Document: d\.md/,
    /^Document: e\.md/,
  ]) {
    const started = Date.now()
    await row(page, name).click()
    await expect(pane(page).locator("pre")).toBeVisible()
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    expect(Date.now() - started).toBeLessThan(5_000)
    await pane(page).getByRole("button", { name: "Back to Artifacts" }).click()
  }
})

const badges = (page: Page) => page.locator('[data-vxs-part="pane-badge"]')
const menuRow = async (page: Page) => {
  await page.locator('[data-vxs-tool="panels"]').click()
  return page.getByRole("menuitemradio", { name: /^Artifacts/ })
}

test("the count: this session's until the pane has asked once, then the repository's, also while it is closed", async ({
  page,
}) => {
  const asked = watch(page, /\/artifact(?:\?|$)/)
  await open(page)
  const before = await menuRow(page)
  await expect(before.getByRole("img", { name: "4 artifacts in this session" })).toHaveText("4")
  expect(asked).toEqual([])
  await before.click()
  const tab = page.locator('[data-vxs-part="panel-strip"]').getByRole("tab", { name: /^Artifacts/ })
  await expect(tab.getByRole("img", { name: "7 artifacts", exact: true })).toHaveText("7")
  await expect(rows(page)).toHaveCount(7)
  // Neither the scope nor the filter changes what the tab counts.
  await pane(page).getByRole("button", { name: "This session", exact: true }).click()
  await expect(rows(page)).toHaveCount(4)
  await expect(tab.getByRole("img", { name: "7 artifacts", exact: true })).toBeVisible()

  await row(page, /^Screenshot: Before/).click()
  await pane(page).getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Delete…" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click()
  await expect(tab.getByRole("img", { name: "6 artifacts" })).toBeVisible()

  await page.getByRole("button", { name: "Close panel" }).click()
  await expect(pane(page)).toHaveCount(0)
  await expect((await menuRow(page)).getByRole("img", { name: "6 artifacts" })).toBeVisible()
  // The tab, both menus and the pane share one list.
  expect(asked).toHaveLength(1)
})

test("nothing made, no count", async ({ page }) => {
  await open(page, { empty: true })
  await openPane(page)
  await expect(pane(page).getByText("Nothing to look at yet")).toBeVisible()
  const item = await menuRow(page)
  await expect(item).toBeVisible()
  await expect(item.locator('[data-vxs-part="pane-badge"]')).toHaveCount(0)
  await expect(badges(page).filter({ hasText: "0" })).toHaveCount(0)
})

test("the pane's key opens it and closes it, and the Panels menu names that key", async ({ page }) => {
  await open(page)
  const mac = await page.evaluate(() => /(Mac|iPod|iPhone|iPad)/.test(navigator.platform))
  await expect(await menuRow(page)).toContainText(mac ? "⌥⌘4" : "Ctrl+Shift+4")
  await page.keyboard.press("Escape")
  const key = mac ? "Meta+Alt+4" : "Control+Shift+4"
  await page.keyboard.press(key)
  await expect(pane(page)).toBeVisible()
  await page.keyboard.press(key)
  await expect(pane(page)).toHaveCount(0)
})

test("on the full screen a report is the same page, and a citation goes to its source in its own session", async ({
  page,
}) => {
  await open(page)
  await toPlace(page)
  await row(page, /^Report: What people ask/).click()
  const article = pane(page).getByRole("article", { name: "What people ask about Codium" })
  await expect(article.locator("ol > li")).toHaveCount(12)
  await article.getByRole("button", { name: /^Citation 4:/ }).click()
  await expect(page).toHaveURL(/\/session\/ses_codium_faq/)
  const source = page
    .locator('[data-vxs-research="sources"]')
    .getByRole("button", { name: /^Codium questions, page 4/ })
  await expect(source).toHaveAttribute("aria-expanded", "true")
})

const WORKTREE = "/tmp/worktrees/quiet-fern"

/** The open repository has a worktree, whose own session made one file. */
const withWorktree =
  (page: Page, git = true) =>
  async () => {
    await page.route(/\/project(?:\?|$)/, (route) =>
      ["fetch", "xhr"].includes(route.request().resourceType())
        ? route.fulfill({
            json: projects.map((item) => ({
              // The engine gives every folder without git this one project, at the root of the disk.
              id: git || item.id !== "proj_site" ? item.id : "global",
              worktree: git || item.id !== "proj_site" ? item.directory : "/",
              vcs: git ? "git" : undefined,
              name: item.name,
              time: { created: 1, updated: 1 },
              sandboxes: git && item.id === "proj_site" ? [WORKTREE] : [],
            })),
          })
        : route.fallback(),
    )
    await page.route(/\/session\/ses_other(?:\/message)?(?:\?|$)/, (route) =>
      ["fetch", "xhr"].includes(route.request().resourceType())
        ? route.fulfill({
            json: route.request().url().includes("/message")
              ? []
              : {
                  id: "ses_other",
                  slug: "other",
                  projectID: "proj_site",
                  directory: WORKTREE,
                  title: "Another",
                  version: "1",
                  time: { created: 1, updated: 1 },
                },
          })
        : route.fallback(),
    )
    await page.route(/\/artifact(?:\?|$)/, (route) => {
      const request = route.request()
      const asked = decodeURIComponent(`${request.url()} ${request.headers()["x-vector-directory"] ?? ""}`)
      if (asked.includes(WORKTREE)) return route.fulfill({ json: OTHER })
      if (asked.includes("vectordev.ai")) return route.fallback()
      return route.fulfill({ json: { items: [], sessions: [], more: false } })
    })
  }

const folderOf = (request: Request) =>
  decodeURIComponent(
    request.headers()["x-vector-directory"] ?? new URL(request.url()).searchParams.get("directory") ?? "",
  )

test("a worktree is asked for its artifacts and nothing else, and counted from its own sessions too", async ({
  page,
}) => {
  const asked: string[] = []
  page.on("request", (request) => {
    if (folderOf(request) === WORKTREE) asked.push(new URL(request.url()).pathname)
  })
  await open(page, {}, withWorktree(page))
  asked.length = 0
  await openPane(page)
  await expect(rows(page)).toHaveCount(8)
  await page.waitForTimeout(1_000)
  expect(asked).toEqual(["/artifact"])

  await row(page, /^Document: other\.md/).click()
  await pane(page).getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Show in session" }).click()
  await expect(page).toHaveURL(/\/session\/ses_other/)
  await expect(pane(page)).toHaveCount(0)
  // The folder that was left still counts.
  await expect((await menuRow(page)).getByRole("img", { name: "8 artifacts", exact: true })).toBeVisible()
})

test("a folder without git has no other folders: the root of the disk is never asked", async ({ page }) => {
  const asked: string[] = []
  page.on("request", (request) => {
    if (folderOf(request) === "/") asked.push(request.url())
  })
  await open(page, {}, withWorktree(page, false))
  await openPane(page)
  await expect(rows(page)).toHaveCount(7)
  await page.waitForTimeout(500)
  expect(asked).toEqual([])
})

/** What the engine says of one session, in the directory it belongs to. */
const says = (directory: string, sessionID: string, type: "busy" | "idle") => ({
  directory,
  payload: { type: "session.status", properties: { sessionID, status: { type } } },
})

test("a session of another repository that stops asks nothing here; one of this repository asks once", async ({
  page,
}) => {
  const other = projects.find((item) => item.id !== "proj_site")!
  const site = projects.find((item) => item.id === "proj_site")!
  const known = (id: string, directory: string) => ({
    directory,
    payload: {
      type: "session.created",
      properties: {
        sessionID: id,
        info: { id, slug: id, title: id, directory, projectID: "x", version: "1", time: { created: 1, updated: 1 } },
      },
    },
  })
  const state = { events: [] as unknown[] }
  const asked = watch(page, /\/artifact(?:\?|$)/)
  await open(page, { events: () => state.events })
  await openPane(page)
  await expect(rows(page)).toHaveCount(7)
  const stops = async (id: string, directory: string) => {
    state.events = [known(id, directory), says(directory, id, "busy")]
    await page.waitForTimeout(2_000)
    asked.length = 0
    state.events = [says(directory, id, "idle")]
    await page.waitForTimeout(3_000)
    return asked.length
  }
  expect(await stops("ses_away", other.directory)).toBe(0)
  expect(await stops("ses_near", site.directory)).toBe(1)
})

test("a report that could not be read is read again when it has a new version", async ({ page }) => {
  const site = projects.find((item) => item.id === "proj_site")!
  const state = { broken: true, events: [] as unknown[] }
  await open(page, { events: () => state.events }, async () => {
    await page.route(/\/memory\/research\/run_[^/]+(?:\?|$)/, (route) =>
      state.broken ? route.fulfill({ status: 500, json: {} }) : route.fallback(),
    )
    await page.route(/\/artifact(?:\?|$)/, (route) =>
      route.fulfill({
        json: {
          sessions: [{ id: "ses_other", title: "Another", updated: 1 }],
          more: false,
          items: [
            {
              id: `report:${RESEARCH_ID}`,
              kind: "report",
              title: "What people ask about Codium",
              sessionID: "ses_other",
              messageID: "msg_1",
              partID: "prt_1",
              created: 1,
              updated: state.broken ? 1 : 2,
              source: { type: "report", runID: RESEARCH_ID },
            },
          ],
        },
      }),
    )
  })
  await openPane(page)
  await row(page, /^Report: What people ask/).click()
  await expect(pane(page).getByRole("button", { name: "Try again" })).toBeVisible()
  state.events = [says(site.directory, STACK_ID, "busy")]
  await page.waitForTimeout(2_000)
  state.broken = false
  state.events = [says(site.directory, STACK_ID, "idle")]
  await expect(pane(page).getByRole("article", { name: "What people ask about Codium" })).toBeVisible()
})

test("what a worktree's sessions made is listed with its repository's, on the full screen and in the pane", async ({
  page,
}) => {
  await open(page, {}, withWorktree(page))
  await openPane(page)
  const other = row(page, /^Document: other\.md/)
  await expect(other).toBeVisible()
  await expect(rows(page)).toHaveCount(8)
  const tab = page.locator('[data-vxs-part="panel-strip"]').getByRole("tab", { name: /^Artifacts/ })
  await expect(tab.getByRole("img", { name: "8 artifacts" })).toBeVisible()
  await pane(page).getByRole("button", { name: "This session", exact: true }).click()
  await expect(rows(page)).toHaveCount(4)
  await pane(page).getByRole("button", { name: "This repository", exact: true }).click()
  // Its file is in the worktree, so it opens in the session that made it.
  await other.click()
  await pane(page).getByRole("button", { name: "Open", exact: true }).click()
  await expect(page).toHaveURL(/\/session\/ses_other/)

  await toPlace(page)
  await expect(pane(page).locator('[data-part="project"]')).toHaveText(["vectordev.ai"])
  await expect(other).toBeVisible()
  await pane(page).getByRole("button", { name: "Repository: All repositories" }).click()
  await page.getByRole("menuitemradio", { name: "vectordev.ai" }).click()
  await expect(page).toHaveURL(/\/place\/artifacts\/.+/)
  await expect(rows(page)).toHaveCount(8)
})

test("a report that arrives late goes into the box of the session it was added in", async ({ page }) => {
  const held = Promise.withResolvers<void>()
  await open(page, {}, () =>
    page.route(/\/memory\/research\/[^/]+\/export/, async (route) => {
      await held.promise
      await route.fulfill({ contentType: "text/markdown", body: "# Report" })
    }),
  )
  // The other session has been open before, so little of the page is made anew on the way to it.
  const other = page.getByRole("button", { name: /^Check the Codium page at tablet width, / }).first()
  await other.click()
  await expect(page).toHaveURL(/ses_codium_tablet/)
  await page.goBack()
  await openPane(page)
  await row(page, /^Report: What people ask/).click()
  await pane(page).getByRole("button", { name: "More actions" }).click()
  const asked = page.waitForRequest(/\/export/)
  await page.getByRole("menuitem", { name: "Add to chat" }).click()
  await asked
  const first = page.url()
  await other.click()
  await expect(page).toHaveURL(/ses_codium_tablet/)
  const arrived = page.waitForResponse(/\/export/)
  held.resolve()
  await arrived
  const dock = page.locator('[data-component="session-prompt-dock"]')
  await expect(dock).toBeVisible()
  await page.waitForTimeout(500)
  await expect(dock.getByText("what-people-ask-about-codium.md", { exact: true })).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(first)
  await expect(dock.getByText("what-people-ask-about-codium.md", { exact: true })).toBeVisible()
})

test("a report forgotten elsewhere says so", async ({ page }) => {
  await open(page, {}, () =>
    page.route(/\/memory\/research\/run_[^/]+(?:\?|$)/, (route) =>
      route.fulfill({ status: 400, json: { name: "MemoryError", data: { code: "not-found", message: "gone" } } }),
    ),
  )
  await openPane(page)
  await row(page, /^Report: What people ask/).click()
  await expect(pane(page).getByText(/forg[eo]t|no longer/i)).toBeVisible()
  await expect(pane(page).getByRole("button", { name: "Try again" })).toHaveCount(0)
})

test("what listens to the whole document sees that a citation is already taken care of", async ({ page }) => {
  await open(page)
  await openPane(page)
  await row(page, /^Report: What people ask/).click()
  // The desktop app's own listener opens every link that nobody took (renderer/index.tsx).
  await page.evaluate(() => {
    document.addEventListener("click", (event) => (document.title = `taken: ${event.defaultPrevented}`))
  })
  await pane(page)
    .getByRole("article")
    .getByRole("button", { name: /^Citation 4:/ })
    .click()
  await expect(page).toHaveTitle("taken: true")
})

test("the full screen closes with the button and with Escape, and the focus goes back to its row", async ({ page }) => {
  await open(page)
  const from = page.url()
  const verb = page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: "Artifacts" })
  const close = page.getByRole("button", { name: "Close artifacts", exact: true })
  // The pane beside the chat has none, as on the board.
  await openPane(page)
  await expect(close).toHaveCount(0)
  await page.getByRole("button", { name: "Close panel" }).click()

  for (const leave of [() => close.click(), () => page.keyboard.press("Escape")]) {
    await toPlace(page)
    await expect(close).toHaveAttribute("title", "Close artifacts  Esc")
    await leave()
    await expect(pane(page)).toHaveCount(0)
    await expect(page).toHaveURL(from)
    await expect(verb).toBeFocused()
  }

  // A picked repository is a step of its own for Back, not for Close. A menu and the search take Escape first.
  await toPlace(page)
  const project = pane(page).getByRole("button", { name: /^Repository: / })
  await project.click()
  await page.getByRole("menuitemradio", { name: "vectordev.ai" }).click()
  await expect(page).toHaveURL(/\/place\/artifacts\/.+/)
  await project.click()
  await expect(page.getByRole("menuitemradio").first()).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menuitemradio")).toHaveCount(0)
  await pane(page).getByRole("button", { name: "Filter artifacts" }).click()
  const field = pane(page).getByRole("textbox", { name: "Filter artifacts" })
  await field.fill("tablet")
  await page.keyboard.press("Escape")
  await expect(field).toHaveValue("")
  await page.keyboard.press("Escape")
  await expect(field).toHaveCount(0)
  await expect(close).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(pane(page)).toHaveCount(0)
  await expect(page).toHaveURL(from)
})

test("in a narrow window Escape leaves the open preview before the full screen", async ({ page }) => {
  await open(page)
  await toPlace(page)
  await page.setViewportSize({ width: 1000, height: 900 })
  await row(page, /^Page: Plan cards/).click()
  await expect(pane(page).getByRole("button", { name: "Back to Artifacts" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(row(page, /^Page: Plan cards/)).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(pane(page)).toHaveCount(0)
})

test("forgetting a report that takes a while leaves alone what the person looks at by then", async ({ page }) => {
  const held = Promise.withResolvers<void>()
  await open(page, {}, () =>
    page.route(/\/memory\/research\/run_[^/]+(?:\?|$)/, async (route) => {
      if (route.request().method() !== "DELETE") return route.fallback()
      await held.promise
      return route.fulfill({ json: true })
    }),
  )
  await toPlace(page)
  const title = pane(page).locator('[data-part="preview-head"] [data-part="title"]')
  await row(page, /^Report: What people ask/).click()
  await expect(title).toHaveText(/What people ask/)
  await pane(page)
    .getByRole("button", { name: /Report actions|More actions/ })
    .click()
  await page.getByRole("menuitem", { name: /^Forget this research/ }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Forget", exact: true }).click()
  await row(page, /^Diagram: Card breakpoints/).click()
  await expect(title).toHaveText(/Card breakpoints/)
  held.resolve()
  await expect(row(page, /^Report: What people ask/)).toHaveCount(0)
  await expect(title).toHaveText(/Card breakpoints/)
})

test("Show in session does not pull back a person who went elsewhere", async ({ page }) => {
  const held = Promise.withResolvers<void>()
  const asked: string[] = []
  await open(page, {}, () =>
    page.route(/\/session\/[^/]+\/message\/[^/]+(?:\?|$)/, async (route) => {
      asked.push(route.request().url())
      await held.promise
      return route.fulfill({ status: 404, json: {} })
    }),
  )
  await toPlace(page)
  await row(page, /^Report: What people ask/).click()
  await pane(page)
    .getByRole("button", { name: /Report actions|More actions/ })
    .click()
  await page.waitForTimeout(500)
  // The report itself asks for its message too.
  const before = asked.length
  await page.getByRole("menuitem", { name: "Show in session" }).click()
  await expect.poll(() => asked.length).toBe(before + 1)
  await page
    .getByRole("button", { name: /^Check the Codium page at tablet width, / })
    .first()
    .click()
  await expect(page).toHaveURL(/ses_codium_tablet/)
  held.resolve()
  await page.waitForTimeout(700)
  await expect(page).toHaveURL(/ses_codium_tablet/)
})

test("a report forgotten after going back to the list hands the focus to the next row", async ({ page }) => {
  const held = Promise.withResolvers<void>()
  await open(page, {}, () =>
    page.route(/\/memory\/research\/run_[^/]+(?:\?|$)/, async (route) => {
      if (route.request().method() !== "DELETE") return route.fallback()
      await held.promise
      return route.fulfill({ json: true })
    }),
  )
  await openPane(page)
  const report = row(page, /^Report: What people ask/)
  await report.click()
  await pane(page)
    .getByRole("button", { name: /Report actions|More actions/ })
    .click()
  await page.getByRole("menuitem", { name: /^Forget this research/ }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Forget", exact: true }).click()
  await pane(page).getByRole("button", { name: "Back to Artifacts" }).click()
  await expect(report).toBeFocused()
  held.resolve()
  await expect(report).toHaveCount(0)
  await expect(
    rows(page)
      .filter({ has: page.locator(":focus") })
      .or(pane(page).locator("[data-artifact]:focus")),
  ).toHaveCount(1)
})
