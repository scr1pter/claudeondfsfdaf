// The session dialogs, the status popover and the find bar (U35): what each one says, what it sends and what the
// keyboard does. Nothing here reaches a real service: pushes land in the fake GitHub bridge and shares, forks and
// deletes in routed requests. Run: bunx playwright test e2e/signature/session-dialogs.spec.ts (CI only).
import { expect, test, type Page, type Request } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, { KNOWN, OLD_LINKS, SHARE_URL } from "../tools/signature-scenarios/session-dialogs"
import { seedSignature } from "./flag"

type Seen = { pushed: Record<string, unknown>[]; opened: string[] }

async function open(
  page: Page,
  options: Parameters<typeof scenario>[0] = {},
  input: { on?: boolean; width?: number } = {},
) {
  const setup = scenario(options)
  await page.setViewportSize({ width: input.width ?? 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: input.on ?? true, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const trigger = (page: Page) => page.locator('[data-vxs-part="session-menu-trigger"]')
const dialog = (page: Page, name: string) => page.locator(`[data-vxs-session-dialog="${name}"]`)

async function pick(page: Page, row: string) {
  await trigger(page).click()
  await page.getByRole("menuitem", { name: row, exact: true }).click()
}

/** What the page sends to `path` with one of `methods`, as it goes out. */
function sent(page: Page, methods: string[], path: RegExp) {
  const seen: { method: string; url: URL; body: unknown }[] = []
  page.on("request", (request: Request) => {
    const url = new URL(request.url())
    if (!methods.includes(request.method()) || !path.test(url.pathname)) return
    seen.push({ method: request.method(), url, body: request.postData() ? request.postDataJSON() : undefined })
  })
  return seen
}

const seen = (page: Page) => page.evaluate(() => (window as unknown as { __sessionDialogs: Seen }).__sessionDialogs)

test("the session menu lists the board's rows in the board's order", async ({ page }) => {
  await open(page)
  await trigger(page).click()
  const rows = page.getByRole("menuitem")
  await expect(rows.first()).toHaveText("Share publicly…")
  expect((await rows.allInnerTexts()).map((text) => text.split("\n")[0])).toEqual([
    "Share publicly…",
    "Fork…",
    "Push to GitHub…",
    "Rename",
    "Pin",
    "Copy link",
    "Open in",
    "Transcript view",
    "Archive",
    "Delete…",
  ])
})

test("share: nothing is public before the reader has reviewed it, and removing takes it back", async ({ page }) => {
  await open(page)
  const requests = sent(page, ["POST", "DELETE"], /\/share$/)
  await pick(page, "Share publicly…")
  const share = dialog(page, "share")
  await expect(share.getByRole("heading", { name: "Share session publicly" })).toBeVisible()
  await expect(share.getByText("All 14 messages, with reasoning and tool output.")).toBeVisible()

  // The expiry menu closes on Escape and leaves the dialog open.
  const expiry = share.locator('[data-component="vxs-dialog-select"]')
  await expiry.press("Enter")
  await expect(page.getByRole("menuitemradio", { name: "7 days" })).toHaveAttribute("aria-checked", "true")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menuitemradio")).toHaveCount(0)
  await expect(share).toBeVisible()
  await expiry.click()
  await page.getByRole("menuitemradio", { name: "30 days" }).click()
  await expect(expiry).toContainText("30 days")

  await share.getByRole("button", { name: "Create public copy" }).click()
  const create = share.getByRole("button", { name: "Create public copy" })
  await expect(create).toBeDisabled()
  expect(requests).toEqual([])
  await share.getByRole("checkbox", { name: "I have reviewed the included content and want to make it public" }).check()
  await create.click()
  await expect(share.getByRole("textbox")).toHaveValue(SHARE_URL)
  expect(requests).toHaveLength(1)
  const body = requests[0]!.body as { expiresAt: number; consent: { updates: boolean } }
  expect(Math.round((body.expiresAt - Date.now()) / 86_400_000)).toBe(30)
  expect(body.consent.updates).toBe(false)

  await share.getByRole("button", { name: "Remove public copy" }).click()
  await expect(share.getByText("All 14 messages, with reasoning and tool output.")).toBeVisible()
  expect(requests.map((request) => request.method)).toEqual(["POST", "DELETE"])
})

test("fork: the newest message is chosen, the search narrows the list and Enter forks", async ({ page }) => {
  await open(page)
  const requests = sent(page, ["POST"], /\/fork$/)
  await page.route(/\/session\/[^/]+\/fork(?:\?|$)/, (route) =>
    route.fulfill({ status: 500, json: { message: "Not now" } }),
  )
  await pick(page, "Fork…")
  const fork = dialog(page, "fork")
  const rows = fork.getByRole("radio")
  await expect(rows).toHaveCount(3)
  await expect(fork.getByRole("searchbox")).toBeFocused()
  await expect(rows.nth(2)).toHaveAttribute("aria-checked", "true")
  await page.keyboard.press("ArrowUp")
  await expect(rows.nth(1)).toHaveAttribute("aria-checked", "true")
  await fork.getByRole("searchbox").fill("timestamp")
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText("Also treat a finding with no timestamp as missing evidence.")
  await page.keyboard.press("Enter")
  await expect.poll(() => requests.length).toBe(1)
  expect(requests[0]!.body).toHaveProperty("messageID")
  // The server said no: the dialog stays with the choice.
  await expect(fork).toBeVisible()
  await fork.getByRole("searchbox").fill("nothing like this")
  await expect(fork.getByText("No messages to fork from")).toBeVisible()
  await expect(fork.getByRole("button", { name: "Fork", exact: true })).toBeDisabled()
})

test("/fork opens the same dialog", async ({ page }) => {
  await open(page)
  const box = page.locator('[data-component="prompt-input"]')
  await box.click()
  await page.keyboard.type("/fork")
  await expect(page.locator('[data-slash-id="session.fork"], [data-command="session.fork"]').first()).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(dialog(page, "fork")).toBeVisible()
})

test("push: a message that repeats what Vector knows waits for the person's word", async ({ page }) => {
  await open(page, { github: { state: "repos" }, repeats: [KNOWN] })
  await pick(page, "Push to GitHub…")
  const push = dialog(page, "push")
  const go = push.getByRole("button", { name: "Commit & push" })
  await expect(go).toBeDisabled()
  await push
    .getByRole("radio", { name: /you\/vector$|you\/vector / })
    .first()
    .click()
  const message = push.getByRole("textbox", { name: "Commit message" })
  await message.fill(`Warn on stale review evidence\n\n${KNOWN}`)
  await go.click()
  await expect(push.getByRole("alert")).toContainText(KNOWN)
  expect((await seen(page)).pushed).toEqual([])
  await push.getByRole("button", { name: "Commit as is" }).click()
  await expect(push.getByText("Repository is up to date")).toBeVisible()
  const pushed = (await seen(page)).pushed
  expect(pushed).toHaveLength(1)
  expect(pushed[0]).toMatchObject({
    repo: { name: "vector" },
    commitMessage: `Warn on stale review evidence\n\n${KNOWN}`,
  })
  await push.getByRole("button", { name: "Command log" }).click()
  await expect(push.getByRole("log")).toContainText("git push")
})

test("push: both hosts are in the palette, and GitLab gets the choice made", async ({ page }) => {
  await open(page, { github: { state: "repos" }, gitlab: true })
  // ⌘K also searches files; the scenario's own answer is no list.
  await page.route(/\/find\/file(\?.*)?$/, (route) => route.fulfill({ json: [] }))
  const palette = async (words: string) => {
    // The scenario is a Mac.
    await page.keyboard.press("Meta+k")
    await page.getByRole("dialog").getByRole("textbox").fill(words)
    await page.getByRole("dialog").getByText(words, { exact: true }).first().click()
  }
  await palette("Push to GitHub…")
  await expect(dialog(page, "push").getByRole("heading", { name: "Push to GitHub" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog(page, "push")).toHaveCount(0)
  await palette("Push to GitLab…")
  const push = dialog(page, "push")
  await expect(push.getByRole("heading", { name: "Push to GitLab" })).toBeVisible()
  await push.getByRole("radio", { name: /you\/vector-hands/ }).click()
  await push.getByRole("button", { name: "Commit & push" }).click()
  await expect(push.getByRole("button", { name: "Open on GitLab" })).toBeVisible()
  expect((await seen(page)).pushed).toMatchObject([{ repo: { pathWithNamespace: "you/vector-hands" } }])
})

test("push: an account without repositories makes a private one", async ({ page }) => {
  await open(page, { github: { state: "empty" } })
  await pick(page, "Push to GitHub…")
  const push = dialog(page, "push")
  await expect(push.getByText("No repositories yet — create one below.")).toBeVisible()
  await push.getByRole("radio", { name: "Create new repository" }).click()
  await push.getByRole("textbox", { name: "Repository name" }).fill("evidence")
  await expect(push.getByRole("switch", { name: "Private repository" })).toBeChecked()
  await push.getByRole("button", { name: "Commit & push" }).click()
  await expect(push.getByText("Repository is up to date")).toBeVisible()
  expect((await seen(page)).pushed[0]).toMatchObject({ createNew: { name: "evidence", private: true } })
})

test("push: signing in shows the code, and approving it opens the repositories", async ({ page }) => {
  await open(page, { github: { state: "signed-out" } })
  await pick(page, "Push to GitHub…")
  const push = dialog(page, "push")
  await push.getByRole("button", { name: "Connect GitHub" }).click()
  await expect(push.getByText("WDJB-MJHT")).toBeVisible()
  await push.getByRole("button", { name: "Open GitHub" }).click()
  expect((await seen(page)).opened).toEqual(["github.com/login/device"])
  await page.evaluate(() => dispatchEvent(new Event("test:github-approved")))
  await expect(push.getByRole("radio").first()).toBeVisible()
})

test("push: a refusal stays on screen in GitHub's words", async ({ page }) => {
  await open(page, { github: { state: "repos", fails: "You do not have write access to you/vector." } })
  await pick(page, "Push to GitHub…")
  const push = dialog(page, "push")
  await push.getByRole("radio").first().click()
  await push.getByRole("button", { name: "Commit & push" }).click()
  await expect(push.getByRole("alert")).toHaveText("You do not have write access to you/vector.")
  await expect(push.getByRole("button", { name: "Open repository" })).toHaveCount(0)
})

test("delete: links of an earlier release are shown before the local session goes", async ({ page }) => {
  await open(page, { oldLinks: OLD_LINKS })
  const requests = sent(page, ["DELETE"], /\/session\/ses_warn$/)
  await pick(page, "Delete…")
  const remove = page.getByRole("alertdialog", { name: "Delete session" })
  await expect(remove).toContainText('Delete session "Warn on review model evidence"?')
  // Cancel holds the focus, sends nothing and hands the focus back to the menu.
  await expect(remove.getByRole("button", { name: "Cancel" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(remove).toHaveCount(0)
  await expect(trigger(page)).toBeFocused()
  expect(requests).toEqual([])

  await pick(page, "Delete…")
  await remove.getByRole("button", { name: "Delete session" }).click()
  await expect(remove.getByRole("list", { name: "Public links" }).getByRole("listitem")).toHaveText(OLD_LINKS)
  expect(requests.map((request) => request.url.searchParams.get("acknowledgePublicShares"))).not.toContain("true")
  await remove.getByRole("button", { name: "Delete local session only" }).click()
  await expect(remove).toHaveCount(0)
  expect(requests.at(-1)!.url.searchParams.get("acknowledgePublicShares")).toBe("true")
})

test("rename: the name is selected, and only a new one is sent", async ({ page }) => {
  await open(page)
  const requests = sent(page, ["PATCH"], /\/session\/ses_warn$/)
  await pick(page, "Rename")
  const rename = dialog(page, "rename")
  await expect(rename.getByRole("textbox")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(rename).toHaveCount(0)
  expect(requests).toEqual([])
  await pick(page, "Rename")
  await page.keyboard.type("Stale evidence")
  await page.keyboard.press("Enter")
  await expect.poll(() => requests.map((request) => request.body)).toEqual([{ title: "Stale evidence" }])
})

test("watch: the run's steps, its picture over the window, and the controls", async ({ page }) => {
  await open(page, { hands: "working", own: true })
  await page.locator('[data-vxs-tool="tasks"]').click()
  await page.getByRole("button", { name: "Watch" }).last().click()
  const watch = dialog(page, "watch")
  await expect(watch.getByRole("article", { name: "Vector Hands, Working" })).toBeVisible()
  await expect(
    watch.getByText("The agent: Checking that focus moves through every row in Default models."),
  ).toBeVisible()
  await expect(watch.getByRole("listitem")).toHaveCount(5)
  await expect(watch.getByRole("listitem").nth(1)).toContainText("Clicked “Settings” in Vector Dev")
  await expect(watch.getByRole("listitem").nth(1)).toContainText("0:09")
  await expect(watch.getByRole("listitem").last()).toContainText("now")

  // Closing a step's picture comes back to the run.
  await watch.getByRole("button", { name: /View screenshot: Clicked “Settings”/ }).click()
  const picture = page.locator('[data-slot="computer-ring"]')
  await expect(picture).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(picture).toHaveCount(0)
  await expect(watch).toBeVisible()

  await watch.getByRole("button", { name: "Take over" }).click()
  await watch.getByRole("button", { name: "Stop", exact: true }).click()
  const calls = await page.evaluate(
    () =>
      (window as unknown as { __vectorE2E: { computerControl: { calls: { method: string; command?: string }[] } } })
        .__vectorE2E.computerControl.calls,
  )
  expect(calls.flatMap((call) => (call.method === "command" ? [call.command] : []))).toEqual(["takeover", "stop"])
})

test("status: the tabs take the arrow keys, and the switches do what they say", async ({ page }) => {
  await open(page, {
    mcp: { filesystem: { status: "connected" }, docs: { status: "needs_auth" }, old: { status: "disabled" } },
  })
  const requests = sent(page, ["POST"], /\/mcp\//)
  await page.route(/\/mcp\/[^/]+\/(?:connect|disconnect|auth\/authenticate)(?:\?|$)/, (route) =>
    route.request().method() === "POST" ? route.fulfill({ json: true }) : route.fallback(),
  )
  const chip = page.getByRole("button", { name: "Status: Ready. Server configurations" })
  await chip.click()
  const popover = page.locator("[data-vxs-status-popover]")
  await expect(popover.getByRole("tab", { name: "MCP" })).toHaveAttribute("aria-selected", "true")
  await expect(popover.getByRole("tab")).toHaveText(["Servers", "MCP", "LSP"])

  const paths = () => requests.map((request) => request.url.pathname)
  await expect(popover.getByRole("switch", { name: "Use old" })).not.toBeChecked()
  await popover.locator('[data-component="vxs-switch"]').nth(0).click()
  await expect.poll(paths).toEqual(["/mcp/filesystem/disconnect"])
  await popover.getByRole("button", { name: "Needs sign-in" }).click()
  await expect.poll(paths).toEqual(["/mcp/filesystem/disconnect", "/mcp/docs/auth/authenticate"])
  await popover.locator('[data-component="vxs-switch"]').nth(1).click()
  await expect.poll(() => paths().at(-1)).toBe("/mcp/docs/disconnect")
  await popover.locator('[data-component="vxs-switch"]').nth(2).click()
  await expect.poll(() => paths().at(-1)).toBe("/mcp/old/connect")

  await popover.getByRole("tab", { name: "MCP" }).focus()
  await page.keyboard.press("ArrowRight")
  await expect(popover.getByRole("tab", { name: "LSP" })).toBeFocused()
  await expect(popover.getByRole("tabpanel")).toContainText("typescript")
  await page.keyboard.press("Home")
  await expect(popover.getByRole("tab", { name: "Servers" })).toBeFocused()
  await expect(popover.getByRole("tabpanel")).toContainText("build-box")
  await page.keyboard.press("Escape")
  await expect(popover).toHaveCount(0)
  await expect(chip).toBeFocused()

  await chip.click()
  await popover.getByRole("tab", { name: "Servers" }).click()
  await popover.getByRole("button", { name: "Manage servers" }).click()
  await expect(popover).toHaveCount(0)
  await expect(page.getByRole("dialog")).toBeVisible()
})

test("status: a plugin that did not start says so, in a toast and in its tab", async ({ page }) => {
  const message = "Failed to load plugin vector-notify@1.2.0: no default export"
  await open(page, { plugins: ["vector-notify@1.2.0", "vector-format"], pluginError: message })
  await expect(page.getByText("A plugin did not start")).toBeVisible()
  await expect(page.getByText(message)).toBeVisible()
  await page.locator('[data-vxs-part="header-status"]').click()
  const popover = page.locator("[data-vxs-status-popover]")
  await popover.getByRole("tab", { name: "Plugins" }).click()
  await expect(popover.locator('[data-part="row"]').first()).toContainText("Failed")
  await expect(popover.locator('[data-part="row"]').last()).not.toContainText("Failed")
})

test("find: matches light up in the chat alone, step with Enter and go when it closes", async ({ page }) => {
  await open(page)
  const box = page.locator('[data-component="prompt-input"]')
  await box.click()
  await page.keyboard.press("ControlOrMeta+f")
  const find = page.getByRole("search", { name: "Find in chat" })
  const field = find.getByRole("searchbox")
  await expect(field).toBeFocused()
  await expect(find.getByRole("button", { name: "Next match" })).toBeDisabled()
  await page.keyboard.type("evidence")
  const lit = () =>
    page.evaluate(() => ({
      all: ["vxs-find", "vxs-find-current"].reduce((total, name) => total + (CSS.highlights.get(name)?.size ?? 0), 0),
      current: [...(CSS.highlights.get("vxs-find-current") ?? [])].map((range) => {
        const rect = (range as Range).getBoundingClientRect()
        return Math.round(rect.top + rect.left)
      }),
      outside: [...(CSS.highlights.get("vxs-find") ?? [])].filter(
        (range) => !(range as Range).startContainer.parentElement?.closest("[data-vector-session-conversation]"),
      ).length,
    }))
  const first = await lit()
  // The sidebar's "Warn on review model evidence" and the header's title are no matches.
  expect(first.outside).toBe(0)
  expect(first.all).toBeGreaterThan(3)
  expect(first.current).toHaveLength(1)
  await page.keyboard.press("Enter")
  const second = await lit()
  expect(second.current).not.toEqual(first.current)
  await page.keyboard.press("Shift+Enter")
  expect((await lit()).current).toEqual(first.current)
  await field.fill("no such words")
  await expect(page.getByText("No chat matches")).toBeVisible()
  await field.fill("a-b (")
  await expect(find.getByRole("button", { name: "Previous match" })).toBeDisabled()
  await page.keyboard.press("Escape")
  await expect(find).toHaveCount(0)
  await expect(box).toBeFocused()
  expect((await lit()).all).toBe(0)
})

test("a narrow window holds every dialog, and the find bar stays in the chat", async ({ page }) => {
  await open(page, { github: { state: "repos" } }, { width: 480 })
  for (const [row, name] of [
    ["Share publicly…", "share"],
    ["Fork…", "fork"],
    ["Push to GitHub…", "push"],
    ["Delete…", "delete"],
  ] as const) {
    await pick(page, row)
    const box = await dialog(page, name).boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(480)
    expect(box!.y + box!.height).toBeLessThanOrEqual(860)
    await page.keyboard.press("Escape")
    await expect(dialog(page, name)).toHaveCount(0)
  }
  await page.keyboard.press("ControlOrMeta+f")
  const bar = await page.getByRole("search", { name: "Find in chat" }).boundingBox()
  expect(bar!.x).toBeGreaterThanOrEqual(0)
  expect(bar!.x + bar!.width).toBeLessThanOrEqual(480)
})

test("flag off: today's dialogs, find bar and header stay", async ({ page }) => {
  await open(page, { oldLinks: OLD_LINKS }, { on: false })
  await page.locator('[aria-label="More options"]:visible').first().click()
  await expect(page.getByRole("menuitem", { name: "Fork…" })).toHaveCount(0)
  await page.getByRole("menuitem", { name: "Delete" }).click()
  await expect(page.getByRole("dialog")).toContainText("Warn on review model evidence")
  await expect(page.locator("[data-vxs-session-dialog]")).toHaveCount(0)
  await page.keyboard.press("Escape")
  await page.keyboard.press("ControlOrMeta+f")
  await expect(page.getByPlaceholder("Search chat")).toBeFocused()
  await expect(page.locator("[data-vxs-find], [data-vxs-part='header-status']")).toHaveCount(0)
})
