import { mkdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises"
import path from "node:path"
import type { BrowserContext, Locator, Page } from "@playwright/test"
import {
  clearLocalMemory,
  localMemoryPath,
  readLocalMemory,
  writeLocalMemory,
} from "../../../../desktop/src/main/local-memory"
import {
  expect,
  harness,
  newProject,
  newSession,
  openProject,
  restartEngine,
  sendPrompt,
  test,
  waitForReply,
} from "../helpers"
import {
  card,
  closeSettings,
  configDir,
  dataDir,
  holding,
  listed,
  memoryPage,
  sectionTab,
  signature,
  whose,
} from "./support-b"
import { LEFT } from "./support-a"

// The memory file (feature 58): MEMORY.md, which Settings > Memory > "Your memory file" opens, edits and erases in the
// desktop app. The page is the app's own and the engine that reads the file is the run's own. The desktop's part is its
// real file code (packages/desktop/src/main/local-memory.ts), run by this spec on the engine's config folder and handed
// to the page as the preload hands it over; the page is told its engine is the desktop's own, as the desktop's is.

const file = () => path.join(configDir(), "MEMORY.md")

test.beforeAll(() => {
  process.env.VECTOR_AGENT_CONFIG_DIR = configDir()
  expect(localMemoryPath()).toBe(file())
})
test.use({ allowedErrors: LEFT })
test.beforeEach(async () => {
  await rm(file(), { force: true, recursive: true })
  await mkdir(configDir(), { recursive: true })
})
test.afterAll(async () => {
  await rm(file(), { force: true, recursive: true })
  delete process.env.VECTOR_AGENT_CONFIG_DIR
})

/** Gives every page of `context` the desktop's memory-file bridge and its kind of engine. */
async function asDesktop(context: BrowserContext) {
  // Electron hands the page an error's message under words of its own.
  const over = <T>(channel: string, run: Promise<T>) =>
    run.then(
      (value) => ({ value }),
      (error) => ({ error: `Error invoking remote method '${channel}': ${error}` }),
    )
  await context.exposeFunction("memoryFileRead", () => over("local-memory-read", readLocalMemory()))
  await context.exposeFunction("memoryFileWrite", (content: string, expected?: string) =>
    over("local-memory-write", writeLocalMemory(content, expected)),
  )
  await context.exposeFunction("memoryFileClear", () => over("local-memory-clear", clearLocalMemory()))
  await context.addInitScript(() => {
    type Answer = { value?: unknown; error?: string }
    const bridge = window as unknown as Record<string, (...args: unknown[]) => Promise<Answer>>
    const call =
      (name: string) =>
      async (...args: unknown[]) => {
        const answer = await bridge[name](...args)
        if (answer.error) throw new Error(answer.error)
        return answer.value
      }
    const api = {
      localMemory: { read: call("memoryFileRead"), write: call("memoryFileWrite"), clear: call("memoryFileClear") },
    }
    // Only the Memory page asks for it: the rest of the app stays the web build it is.
    Object.defineProperty(window, "api", {
      configurable: true,
      get: () => (document.querySelector(".settings-memory, [data-vxs-brain]") ? api : undefined),
    })
  })
  await context.route("**/src/entry.tsx*", async (route) => {
    const response = await route.fetch()
    const source = await response.text()
    const sidecar = source.replace(/type: "http",(\s*)http:/, 'type: "sidecar", variant: "base",$1http:')
    if (sidecar === source) throw new Error("the app's entry no longer names its engine as this spec expects")
    await route.fulfill({ response, body: sidecar })
  })
}

async function openFile(page: Page, project: string) {
  await openProject(page, project)
  return filePanel(page)
}

/** Settings > Memory, the user's own, at the memory file's card. */
async function filePanel(page: Page) {
  const panel = await memoryPage(page)
  await whose(panel, "personal")
  const own = card(panel, "Your memory file")
  await expect(own.getByText(file())).toBeVisible()
  return own
}

// Each design has its own words for the same steps.
const box = (own: Locator) => own.getByRole("textbox", { name: /^(Memory \(Markdown\)|Edit local memory)$/ })
const press = (own: Locator, name: string) => own.getByRole("button", { name, exact: true }).click()
const save = (own: Locator) => own.getByRole("button", { name: /^Save( memory)?$/ }).click()
const showAll = (own: Locator) => own.getByText(/^\s*Show everything( Vector remembers)?\s*$/).click()

/** The page has no file to show: the old design says so, the new one offers to add one and counts no entries. */
async function nothing(own: Locator) {
  await expect(own.getByRole("button", { name: "Add local memory", exact: true })).toBeVisible()
  if (await signature(own.page())) return expect(own.getByText(/\d entr(y|ies)\b/)).toHaveCount(0)
  await expect(own.getByText("Nothing remembered yet.")).toBeVisible()
}

test.beforeEach(({ context }) => asDesktop(context))

test("what is written there is saved as typed, listed, sent with the next prompt, and gone once erased", async ({
  page,
  model,
}) => {
  const project = await newProject("memory-file")
  const own = await openFile(page, project)
  await nothing(own)
  await press(own, "Add local memory")
  const text = [
    "# About me",
    "- I live by the Ornithomimus calendar",
    "- مرحبا بالعالم ✅",
    '- <script>alert("x")</script>',
    "- Paths like ../../etc/passwd are examples",
  ].join("\n")
  await box(own).fill(text)
  await save(own)
  await expect(own.getByText("5 entries")).toBeVisible()
  expect(await readFile(file(), "utf8")).toBe(text)
  expect((await stat(file())).mode & 0o777).toBe(0o600)
  // The list beside it reads the file again at once.
  const calendar = listed(page.locator("body"), "I live by the Ornithomimus calendar")
  await expect(calendar).toBeVisible()
  await showAll(own)
  await expect(own.locator("pre")).toHaveText(text)

  await model.setDefault({ text: "Noted." })
  await closeSettings(page)
  await newSession(page)
  await sendPrompt(page, "Which calendar do I live by?")
  await waitForReply(page, "Noted.")
  expect(JSON.stringify(await model.chats())).toContain("Ornithomimus calendar")

  // What a crash in the middle of a save leaves beside the file goes with it.
  await writeFile(`${file()}.${crypto.randomUUID()}.tmp`, "- I live by the Ornithomimus calendar")
  await filePanel(page)
  await press(own, (await signature(page)) ? "Erase everything" : "Erase local memory")
  await press(own, "Erase everything")
  await nothing(own)
  await expect(calendar).toHaveCount(0)
  expect(await holding(configDir(), "Ornithomimus")).toEqual([])
  expect(await holding(dataDir(), "Ornithomimus")).toEqual([])

  await closeSettings(page)
  await sendPrompt(page, "And which month is it?")
  await waitForReply(page, "Noted.")
  await expect.poll(async () => (await model.chats()).length).toBe(2)
  expect(JSON.stringify((await model.chats()).at(-1)!.body)).not.toContain("Ornithomimus")
})

test("a file changed on disk, or in a second window, is never overwritten unseen", async ({ page, context }) => {
  await writeFile(file(), "- Use Bun\n")
  const project = await newProject("memory-file-two")
  const own = await openFile(page, project)
  await press(own, "Edit local memory")
  await expect(box(own)).toHaveValue("- Use Bun\n")
  await box(own).fill("- Use Bun and mine")

  const second = await context.newPage()
  await second.goto(page.url())
  const theirs = await filePanel(second)
  await press(theirs, "Edit local memory")
  await box(theirs).fill("- Use Bun and theirs")
  await save(theirs)
  await expect(box(theirs)).toHaveCount(0)
  expect(await readFile(file(), "utf8")).toBe("- Use Bun and theirs")

  await save(own)
  await expect(own.getByRole("alert")).toContainText("changed on disk since you opened it, so nothing was saved")
  await expect(box(own)).toHaveValue("- Use Bun and mine")
  // The new design shows it at once.
  if (!(await signature(page))) await showAll(own)
  await expect(own.locator("pre")).toHaveText("- Use Bun and theirs")
  expect(await readFile(file(), "utf8")).toBe("- Use Bun and theirs")

  // Taken knowingly: both texts together.
  await box(own).fill("- Use Bun and mine\n- Use Bun and theirs")
  await save(own)
  await expect(box(own)).toHaveCount(0)
  expect(await readFile(file(), "utf8")).toBe("- Use Bun and mine\n- Use Bun and theirs")

  // An editor outside Vector, and a file erased while its text is being changed.
  await press(own, "Edit local memory")
  await box(own).fill("- Mine again")
  await rm(file())
  await save(own)
  await expect(own.getByRole("alert")).toContainText("changed on disk")
  await press(own, "Cancel")
  await nothing(own)
  expect(await holding(configDir(), "Mine again")).toEqual([])
})

test("text not saved is still there after another tab, Settings closed, or an engine restart", async ({ page }) => {
  await writeFile(file(), "- Use Bun\n")
  const project = await newProject("memory-file-unsaved")
  const own = await openFile(page, project)
  const panel = page.locator(".settings-memory, [data-vxs-brain]")
  await press(own, "Edit local memory")
  await box(own).fill("- Half a thou")

  await sectionTab(panel, "Documents")
  await expect(box(own)).toHaveCount(0)
  await sectionTab(panel, "Memory")
  await whose(panel, "personal")
  await expect(box(own)).toHaveValue("- Half a thou")

  await closeSettings(page)
  await filePanel(page)
  await expect(box(own)).toHaveValue("- Half a thou")
  await box(own).press("End")
  await box(own).pressSequentially("ght")

  // The harness gives a restarted engine its first config folder back, so the file is put there again.
  await restartEngine()
  await writeFile(file(), "- Use Bun\n")
  await box(own).pressSequentially(" more")
  await expect(box(own)).toHaveValue("- Half a thought more")
  expect(await readFile(file(), "utf8")).toBe("- Use Bun\n")
  await save(own)
  await expect(box(own)).toHaveCount(0)
  expect(await readFile(file(), "utf8")).toBe("- Half a thought more")

  // Cancel is the way to let it go.
  await press(own, "Edit local memory")
  await box(own).fill("- sk-not-to-linger")
  await press(own, "Cancel")
  await closeSettings(page)
  await filePanel(page)
  await expect(box(own)).toHaveCount(0)
})

test("a save that cannot be made says why, keeps the text and leaves the disk as it was", async ({ page }) => {
  const project = await newProject("memory-file-fails")
  const own = await openFile(page, project)
  await press(own, "Add local memory")
  await box(own).fill("- Mine")

  // A folder where the file belongs.
  await mkdir(file())
  await save(own)
  await expect(own.getByRole("alert")).toContainText("Vector could not save local memory: EISDIR")
  await expect(own.getByRole("alert")).not.toContainText("remote method")
  await expect(box(own)).toHaveValue("- Mine")
  await rm(file(), { recursive: true })

  // Nor is a device read without end, or replaced.
  await symlink("/dev/zero", file())
  await save(own)
  await expect(own.getByRole("alert")).toContainText("MEMORY.md is not a file")
  expect((await stat(file())).isCharacterDevice()).toBe(true)
  await rm(file())

  // Another encoding is not read as text, nor lost to a save.
  const latin = Buffer.from("- Caf\xe9\n", "latin1")
  await writeFile(file(), latin)
  await save(own)
  await expect(own.getByRole("alert")).toContainText("not UTF-8 text")
  expect((await readFile(file())).equals(latin)).toBe(true)
  await rm(file())

  // Its folder gone altogether is made again.
  await rm(configDir(), { recursive: true })
  await save(own)
  await expect(box(own)).toHaveCount(0)
  expect(await readFile(file(), "utf8")).toBe("- Mine")
})

test("a large file, a linked one and Windows line ends come through a save whole", async ({ page, model }) => {
  // The list above the file draws every line as a row, which holds the page for 20 seconds at 20,000 lines.
  const lines = Array.from({ length: 2_000 }, (_, index) => `- Line ${index} of what I told Vector about my work ✅`)
  const real = path.join(harness().root, "tmp", "dotfiles-memory.md")
  await writeFile(real, lines.join("\r\n") + "\r\n")
  expect((await stat(real)).size).toBeGreaterThan(100 * 1024)
  await symlink(real, file())
  const project = await newProject("memory-file-large")
  const own = await openFile(page, project)
  await expect(own.getByText("2000 entries")).toBeVisible()
  await press(own, "Edit local memory")
  await box(own).press("ControlOrMeta+End")
  await box(own).pressSequentially("- The last line")
  await save(own)
  await expect(box(own)).toHaveCount(0)
  expect((await readFile(real, "utf8")) === [...lines, "- The last line"].join("\r\n")).toBe(true)

  // Only its budget goes with a prompt, not the whole file.
  await model.setDefault({ text: "Noted." })
  await closeSettings(page)
  await newSession(page)
  await sendPrompt(page, "What do you know about my work?")
  await waitForReply(page, "Noted.")
  const system = JSON.stringify((await model.chats()).at(-1)!.body)
  expect(system).toContain("Line 0 of what I told Vector")
  expect(system.split("of what I told Vector").length).toBeLessThan(200)
})
