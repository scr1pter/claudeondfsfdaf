// An installed agent's session in the Signature shell (U25B): the conversation, its edited files and checks, the panes,
// the message box and the opening card. The desktop bridge is a fake that writes down what it is asked, so no agent
// starts, and every request that is not to this machine is refused.
// Run: bunx playwright test e2e/signature/agent-session.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { LocalSources } from "@vectordevai/core/local-mode/sources"
import scenario, {
  boardRecord,
  PARENT_ID,
  WORKTREE,
  type AgentSessionOptions,
} from "../tools/signature-scenarios/agent-session"
import { installScenario } from "../tools/signature-scenarios/base"
import { SIDEBAR_KEY } from "../tools/signature-states/types"
import { seedSignature } from "./flag"

type Fake = {
  calls: { method: string; args: unknown[] }[]
  state: string
  record: { status: string; turns: unknown[] }
  refuse: Record<string, string>
  work: unknown
}

type More = {
  view?: string
  side?: number
  width?: number
  on?: boolean
  /** Another address than the link with the task in it. */
  path?: string
  route?: (page: Page) => Promise<unknown>
  settings?: Record<string, unknown>
}

async function open(page: Page, options: AgentSessionOptions = {}, more: More = {}) {
  const setup = scenario(options)
  await page.setViewportSize({ width: more.width ?? 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  // Last, so it wins over the mock server, which lets other hosts through.
  await page.route(
    (url) => url.hostname !== "127.0.0.1" && url.hostname !== "localhost",
    (route) => route.abort(),
  )
  await seedSignature(page, {
    on: more.on,
    settings: more.settings,
    storage: { ...setup.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: more.side ?? 383 }) },
  })
  await more.route?.(page)
  const path = more.path ?? setup.paths.session
  await page.goto(more.view ? `${path}${path.includes("?") ? "&" : "?"}view=${more.view}` : path)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const asked = (page: Page, method: string) =>
  page.evaluate(
    (method) =>
      (window as unknown as { agentSession: Fake }).agentSession.calls
        .filter((call) => call.method === method)
        .map((call) => call.args),
    method,
  )
const setFake = (page: Page, change: Partial<Fake>) =>
  page.evaluate((change) => {
    Object.assign((window as unknown as { agentSession: Fake }).agentSession, change)
  }, change)
/** The page reads the workspace when it opens; what a test does next is counted from there. */
const readOnOpen = async (page: Page) => {
  await expect(session(page)).toBeVisible()
  await expect.poll(async () => (await asked(page, "refresh")).length).toBeGreaterThan(0)
  await page.waitForTimeout(500)
  return (await asked(page, "refresh")).length
}
/** A second press counts once it is one of its own, 400 ms after the first. */
const secondThought = (page: Page) => page.waitForTimeout(500)
const PLACE = `/place/agent-dashboard/${boardRecord.id}`
const session = (page: Page) => page.locator('[data-vxs-agent="session"]')
const tool = (page: Page, name: string) => page.locator(`[data-vxs-tool="${name}"]`)
const box = (page: Page) => session(page).locator("textarea")
const pane = (page: Page) => page.locator("#vxs-agent-pane")

test("the row of the session the agent works for is lit while its page is open", async ({ page }) => {
  await open(page)
  await expect(page.locator('[data-vxs-sidebar] [aria-current="page"]')).toContainText(
    "Shorten Windows installer progress copy",
  )
})

test("shows the conversation, the edited files and the check, and copies a message", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await open(page)
  const log = page.getByRole("log")
  await expect(log).toContainText("I’ll shorten each step’s copy and keep the step names.")
  await expect(session(page).getByText("Installed agent", { exact: true })).toHaveAttribute(
    "title",
    /not a Vector agent/,
  )
  await expect(session(page).locator('[data-vxs-part="header-status"]')).toHaveText("Ready")

  const edited = page.getByRole("region", { name: "Edited 3 files" })
  await expect(edited.locator("header")).toContainText("+12−19")
  await expect(edited.locator('[data-slot="file"]')).toHaveCount(3)

  const shell = session(page).locator('[data-check="passed"]')
  await expect(shell.locator("summary")).toContainText("passed · 22s")
  await shell.locator("summary").click()
  await expect(shell.locator('[data-slot="output"]')).toContainText("14 pass · 0 fail · 22s")
  await shell.getByRole("button", { name: "Copy output" }).click()
  // Windows gives lines back with its own line ends.
  const copied = (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n")
  expect(copied).toBe("$ bun test installer\n14 pass · 0 fail · 22s")

  await page.getByRole("button", { name: "Copy message" }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(boardRecord.taskPrompt)
})

test("sends a follow-up, shows the running turn and stops it", async ({ page }) => {
  await open(page)
  const send = session(page).getByRole("button", { name: /^Send follow-up to/ })
  await expect(send).toBeDisabled()
  await box(page).fill("Keep the units")
  await box(page).press("Shift+Enter")
  await box(page).pressSequentially("too")
  await box(page).press("Enter")
  await expect.poll(() => asked(page, "followUp")).toEqual([[boardRecord.id, "Keep the units\ntoo"]])
  await expect(box(page)).toHaveValue("")
  await expect(session(page).locator('[data-vxs-part="header-status"]')).toHaveText("Working")
  await expect(session(page).locator('[data-slot="working"]')).toBeVisible()
  // A draft can be written while the agent works; Enter does not send it.
  await box(page).fill("Next")
  await box(page).press("Enter")
  await session(page)
    .locator("form")
    .getByRole("button", { name: /^Stop / })
    .click()
  await expect(session(page).locator('[data-vxs-part="header-status"]')).toHaveText("Stopped")
  await expect(page.getByText("Stopped. You can send another message when you’re ready.")).toBeVisible()
  expect(await asked(page, "followUp")).toHaveLength(1)
  await expect(box(page)).toHaveValue("Next")
})

test("rewinds the edits only after a second click, with a patch the engine can apply", async ({ page }) => {
  const patches: { patch: string; directory: string }[] = []
  await open(page)
  await page.route(/\/vcs\/apply/, (route) => {
    if (route.request().method() === "OPTIONS") return route.fallback()
    patches.push({
      patch: route.request().postDataJSON().patch,
      directory: decodeURIComponent(
        route.request().headers()["x-vector-directory"] ??
          new URL(route.request().url()).searchParams.get("directory") ??
          "",
      ),
    })
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ applied: patches.length > 1 }),
    })
  })
  const before = await readOnOpen(page)
  await page.getByRole("button", { name: "Rewind", exact: true }).click()
  expect(patches).toEqual([])
  await secondThought(page)
  await page.getByRole("button", { name: "Confirm rewind" }).click()
  await expect(page.getByText("Couldn’t rewind these edits")).toBeVisible()
  expect(patches[0]!.directory).toBe(WORKTREE)
  expect(patches[0]!.patch).toContain("@@ -1,7 +1,12 @@")
  expect(patches[0]!.patch).toContain("\n-new line 1\n")
  // Read once before the patch is made, and not again after a patch that did not apply.
  expect((await asked(page, "refresh")).length).toBe(before + 1)

  await page.getByRole("button", { name: "Rewind", exact: true }).click()
  await secondThought(page)
  await page.getByRole("button", { name: "Confirm rewind" }).click()
  await expect(page.getByText("Edits rewound")).toBeVisible()
  await expect.poll(async () => (await asked(page, "refresh")).length).toBe(before + 3)
})

test("edits that changed since the card was drawn are shown, not rewound", async ({ page }) => {
  const patches: unknown[] = []
  await open(page)
  await page.route(/\/vcs\/apply/, (route) => {
    patches.push(route.request().postData())
    return route.abort()
  })
  await readOnOpen(page)
  await setFake(page, {
    work: { changedFiles: ["docs/mine.md"], changedFilesCount: 1, diff: "diff --git a/docs/mine.md b/docs/mine.md" },
  })
  await page.getByRole("button", { name: "Rewind", exact: true }).click()
  await secondThought(page)
  await page.getByRole("button", { name: "Confirm rewind" }).click()
  await expect(page.getByText("The edits have changed")).toBeVisible()
  await expect(page.getByRole("region", { name: "Edited 1 file" })).toBeVisible()
  expect(patches).toEqual([])
})

for (const [name, record] of [
  ["a folder other agents share", { teamId: "group_1" }],
  ["the repository itself", { isolatedPath: boardRecord.sourcePath }],
] as const)
  test(`edits in ${name} cannot be rewound, and it says why`, async ({ page }) => {
    await open(page, { record })
    const rewind = page.getByRole("button", { name: "Rewind", exact: true })
    await expect(rewind).toBeDisabled()
    await expect(rewind).toHaveAttribute("title", /^Other agents work in this folder too/)
  })

const NONE = { changedFiles: [], changedFilesCount: 0, diff: "" }
const FOUND = {
  changedFiles: boardRecord.changedFiles,
  changedFilesCount: boardRecord.changedFilesCount,
  diff: boardRecord.diff,
}

for (const status of ["stopped", "failed"])
  for (const path of [PLACE, undefined])
    test(`a ${status} agent opened ${path ? "by its address" : "with its task"} shows what it changed`, async ({
      page,
    }) => {
      await open(page, { record: { ...NONE, status }, work: FOUND }, { path, view: "changes" })
      await expect(page.getByRole("region", { name: "Edited 3 files" })).toBeVisible()
      await expect(pane(page).getByRole("button", { name: "Merge all" })).toBeEnabled()
      await expect(pane(page).getByRole("button", { name: "Open PR" })).toBeEnabled()
    })

for (const ending of ["Stop", "a failure"])
  test(`after ${ending} on the page the edits of that turn show`, async ({ page }) => {
    await open(page, { record: NONE })
    await readOnOpen(page)
    await box(page).fill("Go on")
    await box(page).press("Enter")
    await expect(session(page).locator('[data-vxs-part="header-status"]')).toHaveText("Working")
    await setFake(page, { work: FOUND })
    if (ending === "Stop")
      await session(page)
        .locator("form")
        .getByRole("button", { name: /^Stop / })
        .click()
    if (ending === "a failure")
      await page.evaluate(() => {
        const record = (window as unknown as { agentSession: { record: { status: string; revision: number } } })
          .agentSession.record
        record.status = "failed"
        record.revision += 1
      })
    await expect(page.getByRole("region", { name: "Edited 3 files" })).toBeVisible()
  })

for (const [name, method, act] of [
  [
    "message",
    "followUp",
    async (page: Page) => {
      await box(page).fill("Go on")
      await box(page).press("Enter")
    },
  ],
  [
    "discard",
    "discard",
    async (page: Page) => {
      await pane(page).getByRole("button", { name: "Discard" }).click()
      await secondThought(page)
      await pane(page).getByRole("button", { name: "Confirm discard" }).click()
    },
  ],
] as const)
  test(`a refused ${name} says why beside the message box, until the next action`, async ({ page }) => {
    await open(page, {}, { view: "changes" })
    await readOnOpen(page)
    await setFake(page, { refuse: { [method]: "The folder is locked." } })
    await act(page)
    const reason = session(page).locator('[data-slot="chat"]').getByRole("alert")
    await expect(reason).toHaveText("The folder is locked.")
    // Longer than the window's poll, which clears its own error.
    await page.waitForTimeout(4_000)
    await expect(reason).toHaveText("The folder is locked.")
    const [above, below] = [(await reason.boundingBox())!, (await box(page).boundingBox())!]
    expect(below.y - (above.y + above.height)).toBeLessThan(40)
    expect(above.y + above.height).toBeLessThanOrEqual(below.y)
    await setFake(page, { refuse: {} })
    await box(page).fill("Go on")
    await box(page).press("Enter")
    await expect(reason).toHaveCount(0)
  })

test("where the pane covers the message box, the reason for a refusal shows in the pane", async ({ page }) => {
  await open(page, {}, { view: "changes", width: 1100 })
  await readOnOpen(page)
  await setFake(page, { refuse: { discard: "The folder is locked." } })
  await pane(page).getByRole("button", { name: "Discard" }).click()
  await secondThought(page)
  await pane(page).getByRole("button", { name: "Confirm discard" }).click()
  await expect(pane(page).getByRole("alert")).toHaveText("The folder is locked.")
  await expect(page.getByRole("alert")).toHaveCount(1)
})

test("Escape in Background tasks closes the pane and stays on the agent's page", async ({ page }) => {
  await open(page, {}, { path: PLACE })
  await readOnOpen(page)
  await tool(page, "tasks").click()
  const tasks = page.locator("#vector-bg-tasks")
  await expect(tasks).toBeVisible()
  await tasks.locator("button").first().focus()
  await page.keyboard.press("Escape")
  await expect(tasks).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`${PLACE}$`))
  await expect(session(page)).toBeVisible()
})

for (const view of ["chat", "files"] as const) {
  test(`Background tasks stands right of the agent's ${view}, over the full height below the header`, async ({
    page,
  }) => {
    await open(page, {}, { path: PLACE, view, width: 1500 })
    await tool(page, "tasks").click()
    const tasks = page.locator("#vector-bg-tasks")
    await expect(tasks).toBeVisible()
    await expect(tasks).toHaveAttribute("data-vxs-tasks", "")
    const place = (await tasks.boundingBox())!
    const whole = (await session(page).boundingBox())!
    const beside = (await session(page)
      .locator(view === "chat" ? '[data-slot="stage"]' : '[data-slot="files"]')
      .boundingBox())!
    expect(Math.abs(place.x + place.width - (whole.x + whole.width))).toBeLessThan(2)
    expect(beside.x + beside.width).toBeLessThanOrEqual(place.x + 1)
    expect(Math.abs(place.y - beside.y)).toBeLessThan(2)
    expect(Math.abs(place.height - beside.height)).toBeLessThan(2)
  })
}

test("a managed copy cannot be rewound and says why", async ({ page }) => {
  await open(page, { record: { isolation: "copy", gitBranch: undefined } })
  const rewind = page.getByRole("button", { name: "Rewind", exact: true })
  await expect(rewind).toBeDisabled()
  await expect(rewind).toHaveAttribute("title", /Only a Git worktree/)
  await expect(session(page).locator('[data-vxs-part="branch-static"]')).toHaveText("Managed copy")
})

test("opens Changes from the card at a file and finishes the work with two clicks", async ({ page }) => {
  await open(page)
  await page.getByRole("button", { name: "Open diff for installer-copy.test.ts" }).click()
  await expect(pane(page)).toHaveAttribute("data-pane", "changes")
  await expect(page).toHaveURL(/view=changes/)
  await expect(pane(page).getByText("packages/desktop/build/installer-copy.test.ts", { exact: true })).toBeInViewport()
  await pane(page).getByRole("button", { name: "Merge all" }).click()
  expect(await asked(page, "merge")).toEqual([])
  await expect(pane(page).getByRole("button", { name: "Confirm merge" })).toBeVisible()
  await expect(pane(page).getByRole("button", { name: "Open PR" })).toBeEnabled()
  await expect(pane(page).getByRole("button", { name: "Discard" })).toBeEnabled()
  await pane(page).getByRole("button", { name: "Close Changes" }).click()
  await expect(pane(page)).toHaveCount(0)
  await expect(page).not.toHaveURL(/view=changes/)
})

test("a second press on other changes than the first one asked about does nothing and says so", async ({ page }) => {
  await open(page)
  await page.getByRole("button", { name: "Open diff for installer-copy.test.ts" }).click()
  let line = 0
  for (const [name, confirm, call] of [
    ["Merge all", "Confirm merge", "merge"],
    ["Discard", "Confirm discard", "discard"],
    ["Open PR", "Confirm GitHub PR", "pullRequest"],
  ] as const) {
    const before = (await asked(page, call)).length
    await pane(page).getByRole("button", { name, exact: true }).click()
    await expect(pane(page).getByRole("button", { name: confirm })).toBeVisible()
    const added = `line${++line}()`
    await page.evaluate((text) => {
      const record = (window as unknown as { agentSession: { record: Record<string, unknown> } }).agentSession.record
      const diff = `diff --git a/extra.ts b/extra.ts\nnew file mode 100644\n--- /dev/null\n+++ b/extra.ts\n@@ -0,0 +1 @@\n+${text}\n`
      Object.assign(record, { diff, changedFiles: ["extra.ts"], revision: Number(record.revision) + 1 })
    }, added)
    await expect(pane(page)).toContainText(added, { timeout: 3000 })
    await page.waitForTimeout(300)
    await pane(page).getByRole("button", { name: confirm }).click()
    await expect(page.getByRole("alert")).toContainText("work changed after you pressed, so nothing was done")
    await expect(pane(page).getByRole("button", { name, exact: true })).toBeVisible()
    expect(await asked(page, call)).toHaveLength(before)
  }
})

test("the header opens every pane, by button, menu and key", async ({ page }) => {
  await open(page)
  await tool(page, "changes").click()
  await expect(tool(page, "changes")).toHaveAttribute("aria-pressed", "true")
  await tool(page, "changes").click()
  await expect(pane(page)).toHaveCount(0)

  await tool(page, "panels").click()
  await expect(page.locator('[data-vxs-panels-menu] [role^="menuitem"]')).toContainText([
    "Changes",
    "Browser",
    "Files",
    "Show side panel",
  ])
  await page.locator('[data-vxs-panels-menu] [role="menuitemradio"]', { hasText: "Browser" }).click()
  await expect(pane(page)).toHaveAttribute("data-pane", "browser")
  await expect(tool(page, "panels")).toHaveAttribute("aria-pressed", "true")
  await page.keyboard.press("Meta+Alt+0")
  await expect(pane(page)).toHaveCount(0)
  await page.keyboard.press("Meta+Shift+R")
  await expect(pane(page)).toHaveAttribute("data-pane", "changes")

  await tool(page, "terminal").click()
  await expect(page.locator("#vxs-agent-terminal")).toBeVisible()
  await expect(pane(page)).toBeVisible()
  await tool(page, "terminal").click()
  await expect(page.locator("#vxs-agent-terminal")).toHaveCount(0)

  await tool(page, "tasks").click()
  await expect(page.locator("#vector-bg-tasks")).toBeVisible()
})

test("the Panels menu shows the recorded shortcuts, and Browser has the key it has in a chat", async ({ page }) => {
  await open(page, {}, { settings: { keybinds: { "review.toggle": "ctrl+shift+7", "panels.toggle": "none" } } })
  const mac = await page.evaluate(() => /(Mac|iPod|iPhone|iPad)/.test(navigator.platform))
  await tool(page, "panels").click()
  const menu = page.locator("[data-vxs-panels-menu]")
  const key = (name: string) => menu.getByRole("menuitemradio", { name }).locator('[data-part="key"]')
  await expect(key("Changes")).toHaveText(/7$/)
  await expect(key("Browser")).toHaveText(mac ? "⌥⌘2" : "Ctrl+Shift+2")
  await expect(menu.getByRole("menuitem").last()).toHaveText("Show side panel")
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await page.keyboard.press(mac ? "Meta+Alt+2" : "Control+Shift+2")
  await expect(pane(page)).toHaveAttribute("data-pane", "browser")
})

test("More options opens Run details and refreshes; the ring opens the context", async ({ page }) => {
  await open(page)
  await page.getByRole("button", { name: "More options" }).click()
  await page.getByRole("menuitem", { name: "Run details" }).click()
  await expect(pane(page)).toContainText("This is your own")
  await expect(pane(page)).toContainText("Terminal output")
  await pane(page).getByRole("button", { name: "Close Run details" }).click()
  const before = (await asked(page, "refresh")).length
  await page.getByRole("button", { name: "More options" }).click()
  await page.getByRole("menuitem", { name: "Refresh activity" }).click()
  await expect.poll(async () => (await asked(page, "refresh")).length).toBe(before + 1)
  await page.getByRole("button", { name: "View context usage" }).click()
  await expect(pane(page).getByRole("region", { name: "Context" })).toContainText("about 3,200 tokens")
})

const customRow = (page: Page) => page.getByRole("menuitem", { name: "Custom model ID…" })

test("picks the agent's model in the agent's own menu", async ({ page }) => {
  await open(page)
  const chip = page.locator('[data-action="external-agent-model"]')
  await expect(chip).toHaveText("Agent default")
  await chip.click()
  await page.getByRole("menuitemradio").nth(1).click()
  await expect.poll(async () => (await asked(page, "setRuntimeModel")).length).toBe(1)
  await expect(chip).not.toHaveText("Agent default")
})

test("the branch, host and repository chips open, and the repository's path copies", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await open(page)
  const branch = session(page).getByRole("button", { name: /^Branch installer-copy/ })
  await branch.click()
  await expect(branch).toHaveAttribute("aria-expanded", "true")
  await page.keyboard.press("Escape")
  await page.locator('[data-action="prompt-host"]').click()
  await expect(page.getByRole("menu", { name: "Host" })).toBeVisible()
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Repository: vector", exact: true }).click()
  await page.getByRole("menuitem", { name: "Copy path" }).click()
  // The copy is written a moment after the press.
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(boardRecord.sourcePath)
})

test("Add files says why it can't in a window without file paths", async ({ page }) => {
  await open(page)
  await page.getByRole("button", { name: "Add files" }).click()
  await expect(page.getByText("Files can be added in the desktop app")).toBeVisible()
  // The notice stands over the message box, not on it.
  const top = (await page.locator('[data-vxs-agent="composer"]').boundingBox())!.y
  await expect
    .poll(() => page.locator('[data-vxs="toast"]').evaluate((el) => el.getBoundingClientRect().bottom))
    .toBeLessThanOrEqual(top)
})

test("Add files names only what the agent's own copy holds with the same content", async ({ page }) => {
  // The web build's platform has neither call, so they are found on the prototype it inherits from.
  await page.addInitScript(
    ({ repository, copy }) => {
      const paths = new Map<File, string>()
      Object.defineProperty(Object.prototype, "getPathForFile", { value: (file: File) => paths.get(file) ?? "" })
      Object.defineProperty(Object.prototype, "openAttachmentPickerDialog", {
        value: async (options: { defaultPath?: string }, onFile: (file: File) => Promise<unknown>) => {
          Object.assign(window, { askedFor: options.defaultPath })
          // The engine answers "// Progress copy" for every file of the copy.
          for (const [path, text] of [
            [`${repository}/docs/copy.md`, "// Progress copy\r\n"],
            [`${copy}/docs/new.md`, "only there"],
            [`${repository}/docs/newer.md`, "changed since the copy was made"],
            ["/home/dev/notes.txt", "// Progress copy\n"],
          ] as const) {
            const file = new File([text], path.split("/").at(-1)!)
            paths.set(file, path)
            await onFile(file)
          }
        },
      })
    },
    { repository: boardRecord.sourcePath, copy: WORKTREE },
  )
  await open(page)
  await box(page).fill("Read these")
  await page.getByRole("button", { name: "Add files" }).click()
  await expect(box(page)).toHaveValue("Read these\ndocs/copy.md\ndocs/new.md")
  // The others would be a path the agent may not be able to open, or an older file.
  await expect(page.getByText("newer.md was not added")).toBeVisible()
  await expect(page.getByText("notes.txt was not added")).toBeVisible()
  await expect(box(page)).toBeFocused()
  expect(await page.evaluate(() => (window as unknown as { askedFor: string }).askedFor)).toBe(boardRecord.sourcePath)
})

test("a failed check offers Try a fix, once per click", async ({ page }) => {
  const check = { ...boardRecord.validationReport!.checks[0]!, status: "failed" as const, output: "1 fail" }
  await open(page, { record: { validationReport: { hadChecks: true, passed: false, checks: [check] } } })
  await expect(page.locator("[data-agent-check-failed]")).toContainText("1 fail")
  expect(await asked(page, "repair")).toEqual([])
  await page.getByRole("button", { name: "Try a fix" }).click()
  await expect.poll(() => asked(page, "repair")).toEqual([[boardRecord.id]])
})

test("the opening card keeps the failure on show, and Retry loads the session", async ({ page }) => {
  await open(page, { workspace: "missing" })
  const alert = page.locator('[data-vxs-agent="opening"]').getByRole("alert")
  await expect(alert).toHaveText("Parallel workspace was not found.")
  // The window's own poll clears its error every 1.5 seconds; the card keeps it.
  await page.waitForTimeout(3_500)
  await expect(alert).toHaveText("Parallel workspace was not found.")
  await page.getByRole("button", { name: "Retry" }).click()
  await expect(alert).toHaveText("Parallel workspace was not found.")
  await page.evaluate(() => {
    ;(window as unknown as { agentSession: Fake }).agentSession.state = "ready"
  })
  await expect(session(page)).toBeVisible()
})

test("Retry by key gives the keyboard to the agent's message box once the agent is there", async ({ page }) => {
  await open(page, { workspace: "missing" }, { path: PLACE })
  const retry = page.locator('[data-vxs-agent="opening"]').getByRole("button", { name: "Retry" })
  await expect(page.getByRole("alert").filter({ hasText: "was not found" })).toBeVisible()
  await retry.press("Enter")
  await expect(retry).toBeFocused()
  await setFake(page, { state: "ready" })
  await retry.press("Enter")
  await expect(box(page)).toBeFocused()
})

for (const path of [undefined, PLACE])
  test(`Back on the opening card leads to the dashboard${path ? ", from its own page" : ""}`, async ({ page }) => {
    await open(page, { workspace: "loading" }, { path })
    await expect(page.getByRole("status").filter({ hasText: "Vector is reconnecting" })).toBeVisible()
    await page.locator('[data-vxs-agent="opening"]').getByRole("button", { name: "Back", exact: true }).click()
    await expect(page).toHaveURL(/\/place\/agent-dashboard$/)
    await expect(page.locator('[data-vxs-agents="root"]')).toBeVisible()
  })

for (const [name, path] of [
  ["the agent's own address", PLACE],
  ["an old link", `/parallel-workspaces/${boardRecord.id}`],
])
  test(`${name} loads it, with no task in the address, and does not read it over and over`, async ({ page }) => {
    await open(page, {}, { path })
    await expect(session(page)).toBeVisible()
    const before = await readOnOpen(page)
    // Once to find the workspace, and once for its diff when the page is there.
    expect(before).toBeLessThanOrEqual(3)
    await page.waitForTimeout(3_000)
    await expect(session(page)).toBeVisible()
    expect((await asked(page, "refresh")).length).toBe(before)
  })

test("a second click opens the pull request, once", async ({ page }) => {
  await open(page, {}, { view: "changes" })
  await pane(page).getByRole("button", { name: "Open PR" }).click()
  expect(await asked(page, "pullRequest")).toEqual([])
  await secondThought(page)
  await pane(page).getByRole("button", { name: "Confirm GitHub PR" }).click()
  // With the diff that was on the screen, so that nothing newer goes out unseen.
  await expect.poll(() => asked(page, "pullRequest")).toEqual([[boardRecord.id, { diff: boardRecord.diff }]])
  await expect(page.getByText("Pull request ready")).toBeVisible()
  await expect(pane(page).getByText("View PR")).toBeVisible()
  await expect(session(page)).toBeVisible()
})

for (const [button, confirm, method] of [
  ["Discard", "Confirm discard", "discard"],
  ["Merge all", "Confirm merge", "merge"],
] as const)
  test(`a second click on ${button} does it once and leads back to the dashboard`, async ({ page }) => {
    await open(page, {}, { path: PLACE, view: "changes" })
    await pane(page).getByRole("button", { name: button }).click()
    expect(await asked(page, method)).toEqual([])
    await secondThought(page)
    await pane(page).getByRole("button", { name: confirm }).click()
    await expect.poll(async () => (await asked(page, method)).map((args) => args[0])).toEqual([boardRecord.id])
    // A merge says which diff was on the screen, so that nothing newer goes in unseen.
    if (method === "merge") expect((await asked(page, method))[0]!.at(-1)).toEqual({ diff: boardRecord.diff })
    await expect(page).toHaveURL(/\/place\/agent-dashboard$/)
    await expect(page.locator('[data-vxs-agents="root"]')).toBeVisible()
    await page.waitForTimeout(500)
    expect(await asked(page, method)).toHaveLength(1)
  })

test("an agent merged before opens to be read, without a message box", async ({ page }) => {
  await open(page, { record: { mergeState: "merged", status: "merged" } }, { path: PLACE })
  await expect(session(page)).toBeVisible()
  await expect(session(page)).toContainText("Shorten the Windows installer’s progress copy")
  await expect(box(page)).toHaveCount(0)
  await page.waitForTimeout(1000)
  await expect(page).toHaveURL(new RegExp(`${PLACE}$`))
  await expect(session(page)).toBeVisible()
})

test.describe("Custom model ID", () => {
  const dialog = (page: Page) => page.getByRole("dialog", { name: "Custom model ID" })
  const field = (page: Page) => dialog(page).getByRole("textbox")
  const chip = (page: Page) => page.locator('[data-action="external-agent-model"]')
  const use = (page: Page) => dialog(page).getByRole("button", { name: "Use model" })

  test("the last row takes an ID and hands it on as a listed model's", async ({ page }) => {
    await open(page)
    await chip(page).click()
    const last = page.getByRole("menu", { name: "This agent’s models" }).locator("[role^=menuitem]").last()
    await expect(last).toHaveText("Custom model ID…")
    await last.click()
    await expect(field(page)).toBeFocused()
    await expect(use(page)).toBeDisabled()
    await field(page).fill("  maker/model-9.1:beta ")
    await use(page).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect.poll(() => asked(page, "setRuntimeModel")).toEqual([[boardRecord.id, "maker/model-9.1:beta"]])
    await expect(chip(page)).toHaveText("maker/model-9.1:beta")
    // It stays in the list, above the row that asks for another.
    await chip(page).click()
    await expect(page.getByRole("menuitemradio", { name: /maker\/model-9\.1:beta/ }).first()).toBeVisible()
    await expect(last).toHaveText("Custom model ID…")
  })

  test("an ID the agent's command can't take is refused, by click and by key", async ({ page }) => {
    await open(page)
    await chip(page).click()
    await customRow(page).click()
    for (const id of ["--dangerous", "two words", "a;b", "`x`"]) {
      await field(page).fill(id)
      await expect(dialog(page)).toContainText("starting with a letter or digit")
      await expect(field(page)).toHaveAttribute("aria-invalid", "true")
      await expect(use(page)).toBeDisabled()
      await field(page).press("Enter")
      await expect(dialog(page)).toBeVisible()
    }
    expect(await asked(page, "setRuntimeModel")).toEqual([])
  })

  test("works by key alone, and gives the focus back to the chip", async ({ page }) => {
    await open(page)
    await chip(page).focus()
    await page.keyboard.press("Enter")
    await expect(customRow(page)).toBeVisible()
    await page.keyboard.type("custom")
    await page.keyboard.press("Enter")
    await expect(field(page)).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(dialog(page)).toHaveCount(0)
    await expect(chip(page)).toBeFocused()
    await expect(session(page)).toBeVisible()
    expect(await asked(page, "setRuntimeModel")).toEqual([])

    await page.keyboard.press("Enter")
    await expect(customRow(page)).toBeVisible()
    await page.keyboard.press("ArrowUp")
    await page.keyboard.press("Enter")
    await expect(field(page)).toBeFocused()
    await page.keyboard.type("model-x")
    await page.keyboard.press("Enter")
    await expect.poll(() => asked(page, "setRuntimeModel")).toEqual([[boardRecord.id, "model-x"]])
    await expect(chip(page)).toBeFocused()
    expect(await asked(page, "followUp")).toEqual([])
  })

  test("the agent's default typed by its row's name is the default, never an ID", async ({ page }) => {
    await open(page, { record: { runtimeModel: "model-x" } })
    await chip(page).click()
    await customRow(page).click()
    await field(page).fill("runtime-default")
    await field(page).press("Enter")
    await expect.poll(() => asked(page, "setRuntimeModel")).toEqual([[boardRecord.id, undefined]])
  })

  test("an ID the agent refused before says so", async ({ page }) => {
    await open(page, { record: { refusedRuntimeModel: { model: "model-x", at: "2026-12-09T07:50:00.000Z" } } })
    await chip(page).click()
    await customRow(page).click()
    await field(page).fill("model-x")
    await expect(dialog(page)).toContainText("refused this ID before")
    await expect(use(page)).toBeEnabled()
  })
})

const reply = (page: Page, path: string, body: () => unknown) =>
  page.route(
    (url) => url.pathname === path,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
        body: JSON.stringify(body()),
      }),
  )
const retention = {
  enabled: true,
  web: false,
  attested: [],
  forced: false,
  locked: false,
  held: [],
  problems: [],
  unreadable: [],
  legacy: [],
  review: { privacy: "standard", attested: [] },
  models: [],
}
const local = {
  policy: { ...LocalPolicy.OFF, enabled: true },
  locked: [],
  log: { directory: "/home/dev/.local/share/vector/local", retain_days: 30 },
  agent: false,
  sources: LocalSources.SOURCES.map((source) => ({
    id: source.id,
    purpose: source.purpose,
    hosts: [...source.hosts],
    sends: source.sends,
    why: source.why,
    local: source.local,
    where: [...source.where],
    ...(source.note ? { note: source.note } : {}),
  })),
}

for (const [name, off] of [
  ["zero data retention", (page: Page) => reply(page, "/zdr", () => retention)],
  ["Vector Local", (page: Page) => reply(page, "/local", () => local)],
] as const)
  test(`under ${name} a notice stands in for the message box, and no model can be chosen`, async ({ page }) => {
    await open(
      page,
      { zeroDataRetention: name !== "Vector Local", record: { runtimeModel: "model-x" } },
      { route: off },
    )
    const notice = session(page).locator('div[data-vxs-agent="composer"]')
    await expect(notice).toContainText(name === "Vector Local" ? "Vector Local" : "zero data retention", {
      ignoreCase: true,
    })
    await expect(box(page)).toHaveCount(0)
    // What Vector gave the agent stays one click away, under the notice.
    await expect(notice.getByRole("button", { name: "View context usage" })).toBeVisible()
    await expect(page.locator('[data-action="external-agent-model"]')).toHaveCount(0)
    // The shortcut that opens the model list has none to open.
    await page.keyboard.press("Meta+'")
    await expect(page.getByText("Custom model ID…")).toHaveCount(0)
    expect(await asked(page, "setRuntimeModel")).toEqual([])
    expect(await asked(page, "followUp")).toEqual([])
  })

test("zero data retention turned on while an ID is typed takes the dialog away, and the ID goes nowhere", async ({
  page,
}) => {
  const engine = { enabled: false }
  await open(
    page,
    {
      zeroDataRetention: true,
      events: () =>
        engine.enabled
          ? [{ directory: "global", payload: { id: "evt_1", type: "global.disposed", properties: {} } }]
          : [],
    },
    { route: (page) => reply(page, "/zdr", () => ({ ...retention, enabled: engine.enabled })) },
  )
  await page.locator('[data-action="external-agent-model"]').click()
  await customRow(page).click()
  const dialog = page.getByRole("dialog", { name: "Custom model ID" })
  await dialog.getByRole("textbox").fill("model-x")
  engine.enabled = true
  await expect(dialog).toHaveCount(0)
  await expect(session(page).locator('div[data-vxs-agent="composer"]')).toContainText("Off with zero data retention")
  await page.keyboard.press("Enter")
  expect(await asked(page, "setRuntimeModel")).toEqual([])
})

for (const side of [228, 460])
  test(`fits beside a ${side} px sidebar`, async ({ page }) => {
    await open(page, {}, { side, width: 1200 })
    await expect(box(page)).toBeVisible()
    const spill = await session(page).evaluate((root) => root.scrollWidth - root.clientWidth)
    expect(spill).toBe(0)
    await tool(page, "changes").click()
    // Not enough room for two columns: the pane covers the chat.
    const stage = await session(page).locator('[data-slot="stage"]').boundingBox()
    const cover = await pane(page).boundingBox()
    expect(cover!.x + cover!.width).toBeCloseTo(stage!.x + stage!.width, 0)
    if (stage!.width <= 900) expect(cover!.width).toBeCloseTo(stage!.width, 0)
  })

test.describe("the model menu by key", () => {
  const chip = (page: Page) => page.locator('[data-action="external-agent-model"]')
  const menu = (page: Page) => page.getByRole("menu", { name: "This agent’s models" })
  const focused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement).innerText)
  const inView = (page: Page, selector: string) =>
    page.evaluate((selector) => {
      const list = document.querySelector('[data-vxs-agent="models"] [data-slot="list"]')!.getBoundingClientRect()
      const row = document.querySelector(`[data-vxs-agent="models"] ${selector}`)!.getBoundingClientRect()
      return row.top >= list.top - 1 && row.bottom <= list.bottom + 1
    }, selector)
  const openByKey = async (page: Page) => {
    await chip(page).focus()
    await page.keyboard.press("Enter")
    await expect(menu(page).locator('[aria-checked="true"]')).toBeFocused()
  }

  test("it keeps its place while the agent at work changes its record", async ({ page }) => {
    await open(page, { record: { status: "editing" } })
    await readOnOpen(page)
    await openByKey(page)
    for (const _ of [1, 2, 3]) await page.keyboard.press("ArrowDown")
    const before = await focused(page)
    await page.evaluate(() => {
      const record = (window as unknown as { agentSession: { record: Record<string, unknown> } }).agentSession.record
      Object.assign(record, { lastAction: "Editing one more file", revision: Number(record.revision) + 1 })
    })
    // The records are read every 1.5 s while an agent works.
    await page.waitForTimeout(3500)
    expect(await focused(page)).toBe(before)
    await page.keyboard.press("Enter")
    await expect(menu(page)).toHaveCount(0)
    expect((await asked(page, "setRuntimeModel")).length).toBe(1)
  })

  test("a name with a space in it can be typed", async ({ page }) => {
    await open(page)
    await readOnOpen(page)
    await openByKey(page)
    await page.keyboard.type("claude sonnet", { delay: 40 })
    await expect(menu(page)).toBeVisible()
    expect(await asked(page, "setRuntimeModel")).toEqual([])
    expect(await focused(page)).toMatch(/^Claude Sonnet/)
    // Once the search is over, Space picks the row again.
    await page.waitForTimeout(700)
    await page.keyboard.press("Space")
    await expect(menu(page)).toHaveCount(0)
    expect(JSON.stringify(await asked(page, "setRuntimeModel"))).toContain("sonnet")
  })

  test("the row that has the focus is always in view, and so is the current model when it opens", async ({ page }) => {
    await open(page, { record: { runtimeModel: "zz-custom" } })
    await readOnOpen(page)
    await chip(page).click()
    await expect(menu(page)).toBeVisible()
    await expect.poll(() => inView(page, '[aria-checked="true"]')).toBe(true)
    await page.keyboard.press("Escape")
    await openByKey(page)
    await page.keyboard.press("Home")
    const rows = await menu(page).getByRole("menuitemradio").count()
    expect(rows).toBeGreaterThan(10)
    for (const row of Array.from({ length: rows }, (_, index) => index)) {
      await expect(menu(page).getByRole("menuitemradio").nth(row)).toBeFocused()
      expect(await inView(page, ":focus")).toBe(true)
      await page.keyboard.press("ArrowDown")
    }
  })

  for (const path of [undefined, `/place/agent-dashboard/${boardRecord.id}`])
    test(`the shortcut opens it ${path ? "on the dashboard's page" : "from the task's link"}`, async ({ page }) => {
      await open(page, {}, { path })
      await readOnOpen(page)
      await session(page).locator("textarea").focus()
      await page.keyboard.press("Meta+'")
      await expect(menu(page)).toBeVisible()
    })
})

test("Back to an agent's page from an agent of another task keeps the page and what is typed", async ({ page }) => {
  await open(page, {}, { path: `/place/agent-dashboard/${boardRecord.id}` })
  await readOnOpen(page)
  await page.evaluate(() => {
    type Row = Record<string, unknown>
    const fake = (window as unknown as { agentSession: { record: Row } }).agentSession
    const api = (window as unknown as { api: { parallelWorkspaces: Record<string, unknown> } }).api.parallelWorkspaces
    const other: Row = { ...structuredClone(fake.record), id: "ws_other", parentSessionId: "ses_other" }
    const rows = () => [fake.record, other]
    api.list = async (scope: Row) =>
      structuredClone(
        rows().filter((r) => r.sourcePath === scope.sourcePath && r.parentSessionId === scope.parentSessionId),
      )
    api.refresh = async (id: string) => structuredClone(rows().find((r) => r.id === id))
  })
  const go = (path: string) =>
    page.evaluate((path) => {
      history.pushState(null, "", path)
      window.dispatchEvent(new PopStateEvent("popstate"))
    }, path)
  await go("/place/agent-dashboard/ws_other")
  await expect(session(page)).toHaveAttribute("data-workspace-id", "ws_other")
  await go(scenario().paths.session)
  await expect(session(page)).toHaveAttribute("data-workspace-id", boardRecord.id)
  await page.waitForTimeout(1500)
  await page.goBack()
  await expect(session(page)).toHaveAttribute("data-workspace-id", "ws_other")
  await box(page).focus()
  await page.keyboard.type("typed while the lists are read again", { delay: 120 })
  await expect(box(page)).toBeFocused()
  await expect(box(page)).toHaveValue("typed while the lists are read again")
})

const foot = (page: Page, name: string) => pane(page).locator("footer").getByRole("button", { name, exact: true })
/** The call goes out and is answered only when the test lets it. */
const hold = (page: Page, method: string) =>
  page.evaluate((method) => {
    const api = (window as unknown as { api: { parallelWorkspaces: Record<string, (...args: unknown[]) => unknown> } })
      .api.parallelWorkspaces
    const answer = api[method]!
    api[method] = async (...args) => {
      await new Promise<void>((resolve) => Object.assign(window, { letGo: resolve }))
      return answer(...args)
    }
  }, method)
const letGo = (page: Page) => page.evaluate(() => (window as unknown as { letGo: () => void }).letGo())

test.describe("one thing at a time with an agent's work", () => {
  test("while it is merged it cannot be discarded, rewound or sent as a pull request", async ({ page }) => {
    await open(page, {}, { view: "changes" })
    await readOnOpen(page)
    await hold(page, "merge")
    await foot(page, "Merge all").click()
    await secondThought(page)
    await foot(page, "Confirm merge").click()
    await expect(foot(page, "Merging…")).toBeDisabled()
    await expect(foot(page, "Discard")).toBeDisabled()
    await expect(foot(page, "Open PR")).toBeDisabled()
    await expect(page.getByRole("button", { name: "Rewind", exact: true })).toBeDisabled()
    expect(await asked(page, "discard")).toEqual([])
    await letGo(page)
    await expect.poll(async () => (await asked(page, "merge")).length).toBe(1)
  })

  for (const refused of [false, true])
    test(`the notice that it is being merged makes way for one that ${refused ? "says why not" : "it is done"}`, async ({
      page,
    }) => {
      await open(page, {}, { view: "changes" })
      await readOnOpen(page)
      if (refused) await setFake(page, { refuse: { merge: "The merge stopped at a conflict." } })
      await hold(page, "merge")
      await foot(page, "Merge all").click()
      await secondThought(page)
      await foot(page, "Confirm merge").click()
      const notice = page.locator('[data-vxs="toast"]')
      await expect(notice.filter({ hasText: "Merging workspace" })).toBeVisible()
      await letGo(page)
      await expect(notice.filter({ hasText: refused ? "Merge blocked" : "Workspace merged" })).toBeVisible({
        timeout: 3_000,
      })
      await expect(page.getByText("Merging workspace")).toHaveCount(0, { timeout: 1_000 })
    })

  test("a message sent while it is merged is refused, and stays in the box", async ({ page }) => {
    await open(page, {}, { view: "changes" })
    await readOnOpen(page)
    await hold(page, "merge")
    await foot(page, "Merge all").click()
    await secondThought(page)
    await foot(page, "Confirm merge").click()
    await expect(foot(page, "Merging…")).toBeDisabled()
    await box(page).fill("Go on")
    await box(page).press("Enter")
    await expect(session(page).locator('[data-slot="chat"]').getByRole("alert")).toHaveText(
      "This agent's work is being merged right now. Wait until that is done, then try again.",
    )
    await expect(box(page)).toHaveValue("Go on")
    expect(await asked(page, "followUp")).toEqual([])
    await letGo(page)
  })

  test("while its edits are rewound nothing else starts, and a message says why", async ({ page }) => {
    await open(page, {}, { view: "changes" })
    const answer = Promise.withResolvers<void>()
    await page.route(/\/vcs\/apply/, async (route) => {
      if (route.request().method() !== "OPTIONS") await answer.promise
      return route.fulfill({
        json: { applied: true },
        headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
      })
    })
    await readOnOpen(page)
    await page.getByRole("button", { name: "Rewind", exact: true }).click()
    await secondThought(page)
    await page.getByRole("button", { name: "Confirm rewind" }).click()
    for (const name of ["Merge all", "Open PR", "Discard"]) await expect(foot(page, name)).toBeDisabled()
    await box(page).fill("Go on")
    await box(page).press("Enter")
    await expect(session(page).locator('[data-slot="chat"]').getByRole("alert")).toHaveText(
      "This agent's work is being rewound right now. Wait until that is done, then try again.",
    )
    await expect(box(page)).toHaveValue("Go on")
    expect(await asked(page, "followUp")).toEqual([])
    answer.resolve()
    await expect(page.getByText("Edits rewound")).toBeVisible()
    for (const name of ["Merge all", "Open PR", "Discard"]) await expect(foot(page, name)).toBeEnabled()
  })

  test("while a pull request is opened, nothing says that it is merged", async ({ page }) => {
    await open(page, {}, { view: "changes" })
    await readOnOpen(page)
    await hold(page, "pullRequest")
    await foot(page, "Open PR").click()
    await secondThought(page)
    await foot(page, "Confirm GitHub PR").click()
    await expect(foot(page, "Merge all")).toBeDisabled()
    await expect(foot(page, "Discard")).toBeDisabled()
    await expect(page.getByText("Merging…")).toHaveCount(0)
    await letGo(page)
    await expect(foot(page, "Merge all")).toBeEnabled()
    await expect(foot(page, "Discard")).toBeEnabled()
  })

  test("the desktop's refusal is shown in its own words, and the buttons work again", async ({ page }) => {
    const words = "This agent's work is being merged right now. Wait until that is done, then try again."
    await open(page, {}, { view: "changes" })
    await readOnOpen(page)
    await setFake(page, { refuse: { discard: words, merge: words, pullRequest: words } })
    for (const [first, second] of [
      ["Discard", "Confirm discard"],
      ["Merge all", "Confirm merge"],
      ["Open PR", "Confirm GitHub PR"],
    ] as const) {
      await foot(page, first).click()
      await secondThought(page)
      await foot(page, second).click()
      await expect(session(page).locator('[data-slot="chat"]').getByRole("alert")).toHaveText(words)
      await expect(foot(page, first)).toBeEnabled()
    }
    await expect(page.getByText("Error invoking remote method")).toHaveCount(0)
  })

  test("a double click or a held key asks, and does nothing yet", async ({ page }) => {
    await open(page, {}, { view: "changes" })
    await readOnOpen(page)
    for (const [first, second, method] of [
      ["Discard", "Confirm discard", "discard"],
      ["Merge all", "Confirm merge", "merge"],
      ["Open PR", "Confirm GitHub PR", "pullRequest"],
    ] as const) {
      await foot(page, first).dblclick()
      await expect(foot(page, second)).toBeVisible()
      // The question goes away by itself.
      await expect(foot(page, first)).toBeVisible()
      await foot(page, first).focus()
      // Pressed again without a release in between, Playwright sends repeats, as a held key does.
      for (const _ of Array.from({ length: 12 })) {
        await page.keyboard.down("Enter")
        await page.waitForTimeout(60)
      }
      await expect(foot(page, second)).toBeVisible()
      await page.keyboard.up("Enter")
      expect(await asked(page, method)).toEqual([])
      await expect(foot(page, first)).toBeVisible()
    }
    // A press of its own is the answer, by key too.
    await foot(page, "Discard").focus()
    await page.keyboard.press("Enter")
    await secondThought(page)
    await page.keyboard.press("Enter")
    await expect.poll(async () => (await asked(page, "discard")).length).toBe(1)
  })

  test("a desktop that lacks the call leaves the buttons usable", async ({ page }) => {
    await open(page, {}, { view: "changes" })
    await readOnOpen(page)
    await page.evaluate(() => {
      const api = (window as unknown as { api: { parallelWorkspaces: Record<string, unknown> } }).api.parallelWorkspaces
      delete api.discard
      delete api.merge
    })
    for (const [first, second] of [
      ["Discard", "Confirm discard"],
      ["Merge all", "Confirm merge"],
    ] as const) {
      await foot(page, first).click()
      await secondThought(page)
      await foot(page, second).click()
      await expect(session(page).locator('[data-slot="chat"]').getByRole("alert")).toBeVisible()
      await expect(foot(page, "Discard")).toBeEnabled()
      await expect(foot(page, "Merge all")).toBeEnabled()
    }
  })

  test("while the agent works again its approved parts cannot be merged", async ({ page }) => {
    await open(page, {}, { view: "changes" })
    await readOnOpen(page)
    const approved = pane(page).getByRole("button", { name: /^Merge approved/ })
    const approve = pane(page).getByRole("button", { name: "Accept", exact: true })
    await approve.first().click()
    await expect(approved).toBeEnabled()
    await box(page).fill("Go on")
    await box(page).press("Enter")
    await expect(foot(page, "Discard")).toHaveCount(0)
    await expect(approved).toBeDisabled()
  })
})

// https: the app's security policy allows plain http to this computer only.
const otherBox = "https://build-box.test"

/** Another server is the open one. What it is asked goes into `asked`. */
const otherServer = (asked: string[]) => async (page: Page) => {
  await page.route(`${otherBox}/**`, (route) => {
    const url = new URL(route.request().url())
    asked.push(
      `${url.pathname} ${url.searchParams.get("directory") ?? route.request().headers()["x-vector-directory"] ?? ""}`,
    )
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
    if (url.pathname.endsWith("/event")) return route.fulfill({ contentType: "text/event-stream", body: "", headers })
    const answers: Record<string, unknown> = {
      "/global/health": { healthy: true, version: "2.0.0" },
      "/global/config": {},
      "/config": {},
      "/session/status": {},
      "/provider/auth": {},
      "/mcp": {},
      "/provider": { all: [], connected: [], default: {} },
    }
    return route.fulfill({ json: answers[url.pathname] ?? [], headers })
  })
  await page.addInitScript((box) => {
    const key = "vector.global.dat:server"
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), list: [box] }))
    localStorage.setItem("vector.settings.dat:defaultServerUrl", box)
  }, otherBox)
}

test("with another server open, the agent's page asks this computer about its files", async ({ page }) => {
  const asked: string[] = []
  const local: string[] = []
  page.on("request", (request) => {
    const said = decodeURIComponent(request.url() + (request.headers()["x-vector-directory"] ?? ""))
    if (!request.url().startsWith(otherBox) && said.includes(WORKTREE)) local.push(said)
  })
  await open(page, {}, { path: PLACE, route: otherServer(asked) })
  await expect(session(page)).toBeVisible({ timeout: 30_000 })
  await expect(session(page).locator('[data-vxs-part="header-status"]')).toBeVisible()
  await expect.poll(() => local.length).toBeGreaterThan(0)
  // The other server is really the one that is open.
  await expect.poll(() => asked.length).toBeGreaterThan(0)
  expect(asked.map(decodeURIComponent).filter((path) => path.includes(WORKTREE))).toEqual([])
})

test("with another server open, the agent's page tells of the prompt files held on this computer", async ({ page }) => {
  const writes: string[] = []
  await open(
    page,
    {},
    {
      path: PLACE,
      route: async (page) => {
        await otherServer([])(page)
        await page.route(/\/config\/prompt-trust(?:\/approve)?(?:\?|$)/, (route) => {
          const url = new URL(route.request().url())
          const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
          if (route.request().method() === "POST") writes.push(url.origin)
          const path = url.origin === otherBox ? "/root/night.md" : "/home/you/AGENTS.md"
          return route.fulfill({ json: { held: [path], files: [{ path, fingerprint: "one" }], approved: 1 }, headers })
        })
      },
    },
  )
  const banner = page.locator('[data-component="prompt-trust-banner"]')
  await banner.getByRole("button", { name: "Show files" }).click()
  await expect(banner.getByRole("listitem")).toHaveText(["/home/you/AGENTS.md"])
  await banner.getByRole("button", { name: "Approve" }).click()
  await expect.poll(() => writes).toHaveLength(1)
  expect(writes[0]).not.toBe(otherBox)
})

test("with another server open, a merged agent leads back to its task on this computer", async ({ page }) => {
  await open(page, {}, { view: "changes", route: otherServer([]) })
  await pane(page).getByRole("button", { name: "Merge all" }).click()
  await secondThought(page)
  await pane(page).getByRole("button", { name: "Confirm merge" }).click()
  await expect(page).toHaveURL(new RegExp(`/session/${PARENT_ID}`))
  await expect(page).not.toHaveURL(new RegExp(base64Encode(otherBox)))
  await expect(page.getByText("Main agent unavailable")).toHaveCount(0)
})

test("with another server open, a merged Vector agent's own chat leads back to its task", async ({ page }) => {
  const here = `http://${process.env.PLAYWRIGHT_SERVER_HOST ?? "127.0.0.1"}:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`
  const scope = new URLSearchParams({ project: boardRecord.sourcePath, parentSession: PARENT_ID })
  await open(
    page,
    { record: { runtime: "vector", agentSessionId: "ses_packaging" } },
    { path: `/server/${base64Encode(here)}/session/ses_packaging?${scope}`, route: otherServer([]) },
  )
  // The window has the agent's record once it offers the review of its work.
  await expect(page.getByRole("button", { name: /Review/ }).first()).toBeVisible()
  await page.waitForTimeout(2_000)
  await page.evaluate(() => {
    const record = (window as unknown as { agentSession: { record: Record<string, unknown> } }).agentSession.record
    Object.assign(record, { mergeState: "merged", status: "merged", revision: Number(record.revision) + 1 })
  })
  await expect(page).toHaveURL(new RegExp(`/server/${base64Encode(here)}/session/${PARENT_ID}`))
})

test.describe("the main working tree in Changes", () => {
  const mainDiff = (page: Page, kind: "slow" | "fails" | "clean") =>
    page.evaluate((kind) => {
      const api = (window as unknown as { api: { parallelWorkspaces: Record<string, unknown> } }).api.parallelWorkspaces
      api.mainDiff = async () => {
        if (kind === "slow") await new Promise<void>((resolve) => Object.assign(window, { letGo: resolve }))
        if (kind === "fails") throw new Error("git is missing")
        return ""
      }
    }, kind)

  test("the page stays while git is asked, and what is typed too", async ({ page }) => {
    await open(page, {}, { view: "changes" })
    await readOnOpen(page)
    await mainDiff(page, "slow")
    await box(page).fill("half a thought")
    await pane(page).getByRole("button", { name: "Main", exact: true }).click()
    await expect(pane(page).getByText("Loading main working tree…")).toBeVisible()
    await expect(box(page)).toHaveValue("half a thought")
    await letGo(page)
    await expect(pane(page).getByText("Main working tree is clean.")).toBeVisible()
    await pane(page).getByRole("button", { name: "Refresh main" }).click()
    await expect(pane(page).getByText("Loading main working tree…")).toBeVisible()
    await expect(box(page)).toBeVisible()
    await letGo(page)
  })

  test("git is asked once, however often the agents' records move on", async ({ page }) => {
    await open(page, {}, { view: "changes" })
    await readOnOpen(page)
    await page.evaluate(() => {
      const view = window as unknown as {
        asked: number
        api: { parallelWorkspaces: Record<string, unknown> }
        agentSession: { record: { revision: number } }
      }
      view.asked = 0
      setInterval(() => (view.agentSession.record.revision += 1), 500)
      view.api.parallelWorkspaces.mainDiff = async () => {
        view.asked += 1
        await new Promise((resolve) => setTimeout(resolve, 4_000))
        return ""
      }
    })
    await pane(page).getByRole("button", { name: "Main", exact: true }).click()
    await expect(pane(page).getByText("Main working tree is clean.")).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { asked: number }).asked)).toBe(1)
  })

  test("a diff that could not be read is not called clean", async ({ page }) => {
    await open(page, {}, { view: "changes" })
    await readOnOpen(page)
    await mainDiff(page, "fails")
    await pane(page).getByRole("button", { name: "Main", exact: true }).click()
    await expect(pane(page).getByText("Vector could not read the main working tree.")).toBeVisible()
    await expect(pane(page).getByText("git is missing")).toBeVisible()
    await expect(pane(page).getByText("Main working tree is clean.")).toHaveCount(0)
    await mainDiff(page, "clean")
    await pane(page).getByRole("button", { name: "Try again" }).click()
    await expect(pane(page).getByText("Main working tree is clean.")).toBeVisible()
  })

  test("a folder whose changes git cannot show is not called clean", async ({ page }) => {
    await open(page, { record: { isolation: "copy" } }, { view: "changes" })
    await readOnOpen(page)
    await mainDiff(page, "clean")
    await pane(page).getByRole("button", { name: "Main", exact: true }).click()
    await expect(pane(page).getByText("Vector sees no changes in the main folder.")).toBeVisible()
    await expect(pane(page).getByText("Main working tree is clean.")).toHaveCount(0)
  })

  // In today's design, whose review of a Vector agent has this view: its record stays at rest while its own chat works.
  test("git is asked again after a turn that was sent in a Vector agent's own chat", async ({ page }) => {
    const chat = "ses_packaging"
    const events: unknown[] = []
    const turn = (type: "busy" | "idle") =>
      events.push({
        directory: boardRecord.sourcePath,
        payload: { type: "session.status", properties: { sessionID: chat, status: { type } } },
      })
    await open(
      page,
      { record: { name: "Packaging limit", runtime: "vector", agentSessionId: chat }, events: () => events.splice(0) },
      { on: false, path: `/${base64Encode(boardRecord.sourcePath)}/session/${PARENT_ID}` },
    )
    await page.evaluate(() => {
      const view = window as unknown as { tree: string; api: { parallelWorkspaces: Record<string, unknown> } }
      view.tree = ""
      view.api.parallelWorkspaces.mainDiff = async () => view.tree
    })
    const agent = page.locator("[data-vector-workspace-row]").filter({ hasText: "Packaging limit" })
    await expect(agent).toHaveAttribute("data-status", "needs review")
    await agent.hover()
    await agent.getByRole("button", { name: "Review changes from Packaging limit" }).click()
    const review = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Review Packaging limit" }) })
      .last()
    await review.getByRole("button", { name: "Main", exact: true }).click()
    const clean = review.getByText("Main working tree is clean.")
    await expect(clean).toBeVisible()

    turn("busy")
    await expect(agent).toHaveAttribute("data-status", "running")
    await page.evaluate(() => {
      const diff = ["--- a/limit.ts", "+++ b/limit.ts", "@@ -1 +1 @@", "-const limit = 1", "+const limit = 2"]
      Object.assign(window, { tree: ["diff --git a/limit.ts b/limit.ts", ...diff].join("\n") })
    })
    // What the turn writes is not there until git is asked again, and nothing in the record says that it ended.
    await expect(clean).toBeVisible()
    turn("idle")
    await expect(review.getByText("const limit = 2")).toBeVisible()
    await expect(agent).toHaveAttribute("data-status", "needs review")
    expect(await page.evaluate(() => (window as unknown as { agentSession: Fake }).agentSession.record.status)).toBe(
      "needs review",
    )
  })
})

type Desktop = "lacks the calls" | "never answers" | "fails" | "counts no revisions"
/** Another desktop than the scenario's, from the first moment on. */
const desktop = (kind: Desktop) => (page: Page) =>
  page.addInitScript((kind) => {
    const api = (window as unknown as { api: { parallelWorkspaces: Record<string, unknown> } }).api
    const fake = (window as unknown as { agentSession: Fake & { reads?: number } }).agentSession
    const answer = async () => {
      fake.reads = (fake.reads ?? 0) + 1
      if (kind === "never answers") return new Promise(() => {})
      if (kind === "fails") throw new Error("The workspaces could not be read")
      return { ...structuredClone(fake.record), revision: undefined }
    }
    api.parallelWorkspaces =
      kind === "lacks the calls" ? {} : { list: async () => [await answer()].flat(), refresh: answer }
  }, kind)

for (const kind of ["lacks the calls", "never answers", "fails", "counts no revisions"] as const)
  test(`opened by its address with a desktop that ${kind}, no page hangs`, async ({ page }) => {
    const broken: string[] = []
    page.on("pageerror", (error) => broken.push(error.message))
    await open(page, {}, { path: PLACE, route: desktop(kind) })
    for (const path of [PLACE, scenario().paths.session, "/place/agent-dashboard"]) {
      // A page that hangs never leaves the launch screen.
      await page.goto(path)
      await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
      if (path === "/place/agent-dashboard") {
        await expect(page.locator('[data-vxs-agents="root"]')).toBeVisible()
        continue
      }
      if (kind === "counts no revisions") {
        await expect(session(page)).toBeVisible()
        const reads = () =>
          page.evaluate(() => (window as unknown as { agentSession: { reads: number } }).agentSession.reads)
        const before = await reads()
        await page.waitForTimeout(3000)
        // Only the poll of an agent at rest, never one read for each answer.
        expect((await reads()) - before).toBeLessThan(6)
        continue
      }
      const card = page.locator('[data-vxs-agent="opening"]')
      const said = {
        "lacks the calls": "Isolated agents activate once Vector connects to this workspace.",
        "never answers": "Opening",
        fails: "The workspaces could not be read",
      }[kind]
      await expect(card).toContainText(said)
      await expect(card.getByRole("button", { name: "Retry" })).toBeEnabled()
      await card.getByRole("button").first().click()
      await expect(page).toHaveURL(/\/place\/agent-dashboard$/)
    }
    expect(broken).toEqual([])
  })

test("a merged agent opened from its task's link stays open to be read", async ({ page }) => {
  await open(page, { record: { status: "merged", mergeState: "merged" } })
  await expect(session(page)).toBeVisible()
  await page.waitForTimeout(2500)
  await expect(session(page)).toBeVisible()
})

test("with the switch off, today's workspace shows", async ({ page }) => {
  await open(page, {}, { on: false })
  await expect(page.locator("section.vector-agent-workspace")).toBeVisible()
  await expect(page.locator("[data-vxs-agent]")).toHaveCount(0)
})

test("the page's own commands are marked as the shell's, so today's Shortcuts leaves them out", async ({ page }) => {
  await open(page)
  await expect(session(page)).toBeVisible()
  const kept = (id: string) =>
    page.evaluate((id) => {
      const saved = Object.entries(localStorage).find(([key]) => key.includes("command.catalog"))?.[1] ?? "{}"
      return (JSON.parse(saved) as Record<string, { shell?: boolean }>)[id]
    }, id)
  for (const id of ["panels.open.preview", "panels.toggle"])
    await expect.poll(() => kept(id)).toMatchObject({ shell: true })
})
