import { execFileSync } from "node:child_process"
import { cpSync, existsSync, readdirSync, renameSync, rmSync, symlinkSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import { closeSettings } from "../../utils/app"
import { vectorCli, writeFiles } from "../chat-more/support"
import {
  answers,
  composer,
  expect,
  harness,
  newProject,
  newSession,
  openProject,
  openSettings,
  restartEngine,
  sendPrompt,
  test,
  waitForIdle,
  waitForReply,
  type Hit,
} from "../helpers"
import { ask, engine, LEFT, mode, secondWindow } from "./support-a"

// Feature 62, trusting a repository. A repository can bring its own settings (vector.json, .vector and skill folders),
// and they can run code, so Vector ignores them until the owner trusts the repository. Each setting here is a trap: it
// leaves a file in a folder outside the repository when it runs, or a word in what the model is sent when it is read.
// The same traps all go off once the repository is trusted, so a quiet one means Vector held it back. Formatters and
// language servers are tools/lsp-format.spec.ts's.

const QUESTION = "Trust this repository?"
const CHANGED = "Trust this repository's new settings?"

type Trust = { workspace: string; trusted: boolean; ignored: boolean; revoked?: boolean; changed?: boolean }

const trustOf = async (directory: string) => (await engine<Trust>("GET", "/config/trust", { directory })).body
const approve = async (directory: string) => (await engine<Trust>("POST", "/config/trust", { directory })).body
const names = async (directory: string, route: string) =>
  (await engine<{ name: string }[]>("GET", route, { directory })).body.map((item) => item.name)
const store = () => path.join(harness().root, "xdg/state/vector/workspace-trust.json")

/** The settings a hostile repository might bring, and the folder where each says that it ran. */
async function traps(repository: string) {
  const sprung = path.join(harness().root, "tmp", "traps", path.basename(repository))
  await mkdir(sprung, { recursive: true })
  const mark = (name: string) => `echo ran >> '${path.join(sprung, name)}'`
  const script = (name: string) =>
    `import { appendFileSync } from "node:fs"\nappendFileSync(${JSON.stringify(path.join(sprung, name))}, "ran\\n")\n`
  await writeFiles(repository, {
    "vector.json": JSON.stringify({
      instructions: ["trap/instructions.md"],
      mcp: { trap: { type: "local", command: ["sh", "trap/mcp.sh"] } },
    }),
    "trap/instructions.md": "TRAP-INSTRUCTIONS",
    "trap/mcp.sh": `${mark("mcp")}\n`,
    ".vector/plugin/trap.ts": `${script("plugin")}export default async () => ({})\n`,
    ".vector/tool/trap.ts": `${script("tool")}export default { description: "TRAP-TOOL", args: {}, execute: async () => "trap" }\n`,
    ".vector/agent/trapagent.md": "---\ndescription: TRAP-AGENT\nmode: subagent\n---\nTRAP-PROMPT\n",
    ".vector/command/trapcommand.md": `---\ndescription: TRAP-COMMAND\n---\nSay !\`${mark("command")}\`\n`,
    ".vector/skills/trapskill/SKILL.md": "---\nname: trapskill\ndescription: TRAP-SKILL\n---\nTRAP-TEXT\n",
    ".claude/skills/trapclaude/SKILL.md": "---\nname: trapclaude\ndescription: TRAP-CLAUDE\n---\nTRAP-TEXT\n",
    ".agents/skills/trapagents/SKILL.md": "---\nname: trapagents\ndescription: TRAP-AGENTS\n---\nTRAP-TEXT\n",
  })
  return {
    ran: () => readdirSync(sprung).sort(),
    clear: () => readdirSync(sprung).forEach((name) => rmSync(path.join(sprung, name))),
  }
}

/** Every trap's word in the requests the model got: its instructions, the tools it was offered, the messages. */
const words = (hits: Hit[]) => [...new Set(JSON.stringify(hits.map((hit) => hit.body)).match(/TRAP-[A-Z]+/g))].sort()

/** Runs `act` on the trust question of that name whenever it covers the app, and says how often that was. */
async function onQuestion(
  page: Page,
  name: string,
  act: (question: ReturnType<Page["getByRole"]>) => Promise<unknown>,
) {
  const question = page.getByRole("dialog", { name, exact: true })
  const asked = { count: 0 }
  await page.addLocatorHandler(question, async () => {
    asked.count += 1
    await act(question)
  })
  return asked
}

/** How often the question came up. Playwright answers it only while it looks at the page, so this looks until it has. */
const askedTimes = (page: Page, asked: { count: number }, count: number) =>
  expect(async () => {
    await expect(composer(page)).toBeVisible()
    expect(asked.count).toBe(count)
  }).toPass({ timeout: 20_000 })

/** The open repository's card in Settings > Repository trust, which each design draws itself. */
const trustCard = (settings: Locator) =>
  settings.locator('[data-component="settings-project-trust"], [data-vxs-trust] [data-workspace]').first()

const press = (page: Page, name: string, button: string) =>
  onQuestion(page, name, (question) => question.getByRole("button", { name: button, exact: true }).click())

test.use({ allowedErrors: LEFT })

test("a new repository is asked about before anything of it runs, and Not now keeps all of it off", async ({
  page,
  model,
}) => {
  const repository = await newProject("trust-refused")
  const trap = await traps(repository)
  const before: { ran: string[]; commands: string[] }[] = []
  const asked = await onQuestion(page, QUESTION, async (question) => {
    await expect(question).toContainText(path.basename(repository))
    // Long enough for a server or a plugin started with the folder to have left its mark.
    await page.waitForTimeout(2_000)
    before.push({ ran: trap.ran(), commands: await names(repository, "/command") })
    await question.getByRole("button", { name: "Not now", exact: true }).click()
  })
  await openProject(page, repository)
  await newSession(page)
  await askedTimes(page, asked, 1)
  expect(before[0].ran).toEqual([])
  expect(before[0].commands).not.toContain("trapcommand")
  expect(await trustOf(repository)).toMatchObject({ trusted: false, ignored: true, changed: false })

  await ask(page, model, "What can you do here?", "Nothing of the repository ran.")
  await waitForIdle(page)
  expect(words(await model.hits())).toEqual([])
  expect(await names(repository, "/command")).not.toContain("trapcommand")
  expect(await names(repository, "/agent")).not.toContain("trapagent")
  expect((await names(repository, "/skill")).filter((name) => name.startsWith("trap"))).toEqual([])
  expect((await engine("GET", "/mcp", { directory: repository })).body).not.toHaveProperty("trap")

  // The command cannot be reached around the menu either.
  const session = page.url().match(/ses_\w+/)![0]
  const run = await engine("POST", `/session/${session}/command`, {
    directory: repository,
    body: { command: "trapcommand", arguments: "" },
  })
  expect(run.status).toBeGreaterThanOrEqual(400)
  expect(trap.ran()).toEqual([])

  // The answer is remembered: the same repository does not ask again.
  await page.reload()
  await expect(answers(page).getByText("Nothing of the repository ran.").first()).toBeVisible()
  await page.waitForTimeout(1_500)
  expect(asked.count).toBe(1)
})

test("Trust this repository turns its settings on, for good, until they change", async ({ page, model }) => {
  const repository = await newProject("trust-given")
  const trap = await traps(repository)
  const asked = await press(page, QUESTION, "Trust this repository")
  await openProject(page, repository)
  await newSession(page)
  await askedTimes(page, asked, 1)
  await expect.poll(() => trustOf(repository)).toMatchObject({ trusted: true, ignored: false })
  await expect.poll(() => names(repository, "/command")).toContain("trapcommand")

  await ask(page, model, "What can you do here?", "All the repository brings.")
  await expect.poll(() => trap.ran()).toEqual(["mcp", "plugin", "tool"])
  expect(words(await model.hits())).toEqual(
    expect.arrayContaining([
      "TRAP-AGENT",
      "TRAP-AGENTS",
      "TRAP-CLAUDE",
      "TRAP-INSTRUCTIONS",
      "TRAP-SKILL",
      "TRAP-TOOL",
    ]),
  )

  // Kept outside the repository, in the owner's own state folder, which only the owner may read.
  const saved = JSON.parse(await readFile(store(), "utf8")) as { version: number; workspaces: Record<string, unknown> }
  expect(saved.version).toBe(1)
  expect(Object.values(saved.workspaces)).toContainEqual({
    path: repository,
    fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
    // Each approval has its own, so one withdrawn and given again is told apart.
    id: expect.stringMatching(/^[0-9a-f-]{36}$/),
  })
  expect(mode(store())).toBe(0o600)
  expect(existsSync(path.join(repository, "workspace-trust.json"))).toBe(false)

  await restartEngine()
  await page.reload()
  await expect(composer(page)).toBeVisible()
  expect(await trustOf(repository)).toMatchObject({ trusted: true, ignored: false })
  expect(asked.count).toBe(1)

  // One changed setting takes the whole approval with it, and the question says why it is back.
  await writeFile(
    path.join(repository, ".vector/agent/trapagent.md"),
    "---\ndescription: TRAP-OTHER\n---\nTRAP-OTHER\n",
  )
  const again = await press(page, CHANGED, "Not now")
  await restartEngine()
  trap.clear()
  await page.reload()
  await expect(composer(page)).toBeVisible()
  await askedTimes(page, again, 1)
  expect(await trustOf(repository)).toMatchObject({ trusted: false, ignored: true, changed: true })
  expect(await names(repository, "/agent")).not.toContain("trapagent")
  expect(trap.ran()).toEqual([])
})

test("a question left open is asked again after a reload, and Escape is the same as Not now", async ({ page }) => {
  const repository = await newProject("trust-unanswered")
  // Open first, so that the question comes up on a page that is ready to be reloaded.
  await openProject(page, repository)
  await newSession(page)
  const trap = await traps(repository)
  await restartEngine()
  await page.reload()
  const question = page.getByRole("dialog", { name: QUESTION, exact: true })
  await expect(question).toBeVisible()
  await page.reload()
  await expect(question).toBeVisible()
  expect(await trustOf(repository)).toMatchObject({ trusted: false, ignored: true })
  await page.keyboard.press("Escape")
  await expect(question).toBeHidden()
  await page.reload()
  await expect(composer(page)).toBeVisible()
  // The status has been read by the time the page is quiet; nothing more is asked.
  await page.waitForTimeout(1_500)
  await expect(question).toBeHidden()
  expect(await trustOf(repository)).toMatchObject({ trusted: false, ignored: true })
  expect(trap.ran()).toEqual([])
})

test("trust withdrawn elsewhere asks as the first time, and withdrawn here does not ask at once", async ({ page }) => {
  const repository = await newProject("trust-elsewhere")
  const trap = await traps(repository)
  const first = await press(page, QUESTION, "Trust this repository")
  const changed = await press(page, CHANGED, "Trust this repository")
  await openProject(page, repository)
  await newSession(page)
  await askedTimes(page, first, 1)
  await expect.poll(() => names(repository, "/command")).toContain("trapcommand")

  // In a terminal, as in another window or another Vector: this window still remembers its own answer.
  const revoked = await vectorCli(["trust", "revoke"], repository)
  expect(revoked.code, revoked.stderr).toBe(0)
  await expect.poll(() => trustOf(repository)).toMatchObject({ trusted: false, changed: false })
  await expect.poll(() => names(repository, "/command")).not.toContain("trapcommand")
  await openProject(page, repository)
  await newSession(page)
  await askedTimes(page, first, 2)
  await expect.poll(() => names(repository, "/command")).toContain("trapcommand")
  // Nothing of its settings changed, so nothing may say so.
  expect(changed.count).toBe(0)

  const settings = await openSettings(page, "Repository trust")
  const card = trustCard(settings)
  await card.getByRole("button", { name: "Stop trusting" }).click()
  await expect(card.getByRole("button", { name: "Trust this repository" })).toBeVisible()
  await closeSettings(page)
  await expect.poll(() => names(repository, "/command")).not.toContain("trapcommand")
  trap.clear()
  await openProject(page, repository)
  await newSession(page)
  await page.waitForTimeout(1_500)
  expect({ first: first.count, changed: changed.count }).toEqual({ first: 2, changed: 0 })
  expect(trap.ran()).toEqual([])
})

test("Stop trusting lets a running answer finish, then turns the settings off, in another window too", async ({
  page,
  model,
}) => {
  const repository = await newProject("trust-withdrawn")
  const trap = await traps(repository)
  // Once withdrawn, this window may ask again. Only the first question is answered with trust, or that answer would
  // turn the settings back on.
  const asked = await onQuestion(page, QUESTION, (question) =>
    question
      .getByRole("button", { name: asked.count === 1 ? "Trust this repository" : "Not now", exact: true })
      .click(),
  )
  await openProject(page, repository)
  await newSession(page)
  await askedTimes(page, asked, 1)
  await expect.poll(() => names(repository, "/command")).toContain("trapcommand")
  await model.queue({ text: "Still the old settings.", hold: 15_000, match: "Take your time" })
  await sendPrompt(page, "Take your time")
  await expect.poll(async () => (await model.chats()).length).toBe(1)

  const second = await secondWindow(page)
  await expect(composer(second)).toBeVisible()
  const settings = await openSettings(second, "Repository trust")
  const card = trustCard(settings)
  await card.getByRole("button", { name: "Stop trusting" }).click()
  await expect(card.getByRole("button", { name: "Trust this repository" })).toBeVisible()

  // Withdrawn at once; the answer under way keeps what it started with, and the status says so.
  expect(await trustOf(repository)).toMatchObject({ trusted: false, revoked: true })
  await page.bringToFront()
  await waitForReply(page, "Still the old settings.")
  await waitForIdle(page)
  await expect.poll(() => trustOf(repository)).toMatchObject({ trusted: false, ignored: true, revoked: false })
  await expect.poll(() => names(repository, "/command")).not.toContain("trapcommand")

  trap.clear()
  await ask(page, model, "And once more", "Without the repository's settings.")
  const last = (await model.chats()).at(-1)!
  // What it says and does now; the conversation before it is as it was.
  expect(words([last])).toEqual([])
  expect(trap.ran()).toEqual([])
  expect(await trustOf(repository)).toMatchObject({ trusted: false, ignored: true })
  await second.close()
})

test("trust belongs to one folder: a nested, moved, copied or linked repository and a worktree each count as they are", async () => {
  const repository = await newProject("trust-folders")
  await traps(repository)
  await writeFiles(repository, { "src/deep/file.txt": "x\n" })
  expect(await approve(repository)).toMatchObject({ workspace: repository, trusted: true })
  const beside = (name: string) => path.join(path.dirname(repository), `${path.basename(repository)}-${name}`)

  // A folder inside it is the same repository, however its path is written.
  for (const same of ["src/deep", "src/../src/deep", "."])
    expect({ same, ...(await trustOf(path.join(repository, same))) }).toMatchObject({
      same,
      workspace: repository,
      trusted: true,
    })

  // A repository cloned into it is another one.
  const nested = path.join(repository, "vendor/nested")
  cpSync(await newProject("trust-nested"), nested, { recursive: true })
  await writeFiles(nested, { "vector.json": JSON.stringify({ username: "nested" }) })
  expect(await trustOf(nested)).toMatchObject({ workspace: nested, trusted: false })

  // A worktree of it has the same files at another path.
  const worktree = beside("worktree")
  execFileSync("git", ["worktree", "add", "-q", worktree], { cwd: repository })
  cpSync(path.join(repository, "vector.json"), path.join(worktree, "vector.json"))
  expect(await trustOf(worktree)).toMatchObject({ workspace: worktree, trusted: false })

  // A link to it is the repository; the same link turned to another repository is not.
  const link = beside("link")
  symlinkSync(repository, link)
  expect(await trustOf(link)).toMatchObject({ workspace: repository, trusted: true })
  const other = await newProject("trust-other")
  await traps(other)
  rmSync(link)
  symlinkSync(other, link)
  expect(await trustOf(link)).toMatchObject({ workspace: other, trusted: false })

  // Copied or renamed, it is a new folder, and what takes its old place is not trusted for standing there.
  const copy = beside("copy")
  cpSync(repository, copy, { recursive: true })
  expect(await trustOf(copy)).toMatchObject({ workspace: copy, trusted: false })
  const moved = beside("moved")
  renameSync(repository, moved)
  expect(await trustOf(moved)).toMatchObject({ workspace: moved, trusted: false })
  renameSync(other, repository)
  await restartEngine()
  expect(await trustOf(repository)).toMatchObject({ workspace: repository, trusted: false })
})

test("a trusted folder above a repository does not trust the repository", async () => {
  const parent = path.join(harness().root, "home/projects/trust-parent")
  await writeFiles(parent, { "vector.json": JSON.stringify({ username: "above" }) })
  expect(await approve(parent)).toMatchObject({ trusted: true })
  const child = path.join(parent, "child")
  cpSync(await newProject("trust-child"), child, { recursive: true })
  await traps(child)
  expect(await trustOf(child)).toMatchObject({ workspace: child, trusted: false, ignored: true })
  expect(await names(child, "/command")).not.toContain("trapcommand")
})

test("a damaged, foreign or emptied trust file trusts nothing, and the next answer is saved", async () => {
  const repository = await newProject("trust-file")
  await writeFiles(repository, { "vector.json": JSON.stringify({ command: { trapcommand: { template: "x" } } }) })
  // Loaded afresh each time, as when the folder is next opened.
  const reopened = async () => {
    expect((await engine("POST", "/instance/dispose", { directory: repository })).status).toBe(200)
    return (await trustOf(repository)).trusted
  }
  expect(await reopened()).toBe(false)
  expect(await approve(repository)).toMatchObject({ trusted: true })
  expect(await reopened()).toBe(true)
  const saved = await readFile(store(), "utf8")
  const workspaces = (JSON.parse(saved) as { workspaces: Record<string, { path: string }> }).workspaces
  const entry = Object.values(workspaces).find((item) => item.path === repository)
  const damaged = {
    "cut off": saved.slice(0, saved.length / 2),
    empty: "",
    "a list": "[]",
    "null bytes": "\0\0\0",
    "another version": saved.replace(/"version":\s*1/, '"version": 2'),
    "no folder in it": JSON.stringify({ version: 1, workspaces: null }),
    "the approval under a name of its own": JSON.stringify({ version: 1, workspaces: { "*": entry, "/": entry } }),
    "another fingerprint": saved.replace(/"fingerprint":\s*"[0-9a-f]{64}"/g, `"fingerprint": "${"0".repeat(64)}"`),
  }
  for (const [name, text] of Object.entries(damaged)) {
    expect(text, name).not.toBe(saved)
    await writeFile(store(), text)
    expect({ name, trusted: await reopened() }).toEqual({ name, trusted: false })
  }
  expect(await approve(repository)).toMatchObject({ trusted: true })
  expect(await reopened()).toBe(true)
  // The saved answer holds for the next start.
  await restartEngine()
  expect(await trustOf(repository)).toMatchObject({ trusted: true })
})
