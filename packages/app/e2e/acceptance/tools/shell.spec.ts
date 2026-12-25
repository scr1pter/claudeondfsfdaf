import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import { signature } from "../../utils/app"
import {
  allowOnce,
  allowWritingCommand,
  answerPermission,
  expect,
  harness,
  lastUserText,
  newProject,
  newSession,
  openProject,
  permissionDock,
  pickMode,
  restartEngine,
  sendPrompt,
  test,
  transcript,
  waitForIdle,
  waitForReply,
} from "../helpers"
import { openSessionID, processesWith, ptys, toolParts, toolResults } from "./support"

// Feature 26: shell commands. The scripted model runs commands with the shell tool ("bash"): in the foreground, where
// the result carries the output, a non-zero exit code, a timeout that ends the command, or a cut with the full output
// saved; in the background, where the command shows in the Background tasks pane with Stop, and its end wakes the
// session with a note; and inside the opt-in sandbox (VECTOR_SHELL_SANDBOX=1, bubblewrap here), which keeps writes to
// the project, hides secrets under HOME, and asks before a terminal starts outside it.

/** Opens the shell card for `command` and returns its output panel. */
async function shellOutput(page: Page, command: string) {
  const card = transcript(page).getByRole("button", { name: /Shell/ }).filter({ hasText: command })
  await expect(card).toHaveCount(1)
  await card.click()
  return transcript(page).locator('[data-component="bash-output"]').filter({ hasText: `$ ${command}` })
}

/** Opens the Background tasks pane from its launcher. */
async function openTasks(page: Page) {
  const panel = page.getByRole("complementary", { name: "Background tasks", exact: true })
  if (!(await panel.isVisible())) await page.locator("[data-vector-bg-tasks-launch]").first().click()
  await expect(panel).toBeVisible()
  return panel
}

test("a foreground command runs in the project and its output reaches the card and the model", async ({
  page,
  model,
}) => {
  const project = await newProject("shell-foreground")
  const command = "echo hello from the shell > shell-out.txt && cat shell-out.txt && pwd"
  await model.queue(
    { tools: [{ name: "bash", input: { command, description: "Write and show a file" } }] },
    { text: "Ran the command." },
  )
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, "Write shell-out.txt")
  await waitForReply(page, "Ran the command.")

  expect(await readFile(path.join(project, "shell-out.txt"), "utf8")).toBe("hello from the shell\n")
  const result = toolResults((await model.chats())[1]).at(-1) ?? ""
  expect(result).toContain(`hello from the shell\n${project}`)
  await expect(await shellOutput(page, command)).toContainText(`hello from the shell\n${project}`)
  const parts = await toolParts(await openSessionID(page))
  expect(parts.map((part) => [part.tool, part.state.status, part.state.metadata?.exit])).toEqual([
    ["bash", "completed", 0],
  ])
})

test("a failing command reports its exit code to the model", async ({ page, model }) => {
  const project = await newProject("shell-exit")
  const command = "echo before failing; exit 3"
  await model.queue({ tools: [{ name: "bash", input: { command } }] }, { text: "It exited with 3." })
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, "Run the failing command")
  await waitForReply(page, "It exited with 3.")

  const result = toolResults((await model.chats())[1]).at(-1) ?? ""
  expect(result).toContain("before failing")
  expect(result).toContain("<shell_metadata>\nCommand exited with code 3\n</shell_metadata>")
  await expect(await shellOutput(page, command)).toContainText("before failing")
  const parts = await toolParts(await openSessionID(page))
  expect(parts[0].state.metadata?.exit).toBe(3)
})

test("a command past its timeout is ended and the model is told", async ({ page, model }) => {
  const project = await newProject("shell-timeout")
  // An unusual duration, so ps finds this sleep and no other.
  const command = "echo started; sleep 37.25; echo never-printed"
  await model.queue({ tools: [{ name: "bash", input: { command, timeout: 1500 } }] }, { text: "It timed out." })
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, "Run the slow command")
  await waitForReply(page, "It timed out.")

  const result = toolResults((await model.chats())[1]).at(-1) ?? ""
  expect(result).toContain("started")
  expect(result).not.toContain("never-printed")
  expect(result).toContain("shell tool terminated command after exceeding timeout 1500 ms")
  // The command and its sleep are gone, not left running.
  await expect.poll(() => processesWith("sleep 37.25")).toEqual([])
})

test("long output is cut for the model and saved whole to a file", async ({ page, model }) => {
  const project = await newProject("shell-truncate")
  const command = "seq 1 60000"
  await model.queue({ tools: [{ name: "bash", input: { command } }] }, { text: "That was long." })
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, "Count to sixty thousand")
  await waitForReply(page, "That was long.")

  const result = toolResults((await model.chats())[1]).at(-1) ?? ""
  const saved = result.match(/^\.\.\.output truncated\.\.\.\n\nFull output saved to: (\S+)\n/)
  expect(saved, result.slice(0, 300)).not.toBeNull()
  expect(result.length).toBeLessThan(60_000)
  // The cut keeps the start and the end.
  expect(result).toContain("\n1\n")
  expect(result).toContain("60000")
  const file = (await readFile(saved![1], "utf8")).split("\n").filter(Boolean)
  expect(file).toHaveLength(60_000)
  expect(file.at(-1)).toBe("60000")
  const parts = await toolParts(await openSessionID(page))
  expect(parts[0].state.metadata?.truncated).toBe(true)
})

test("a background command shows in Background tasks and Stop ends it", async ({ page, model }) => {
  const project = await newProject("shell-background-stop")
  const command = "sleep 41.75"
  await model.queue(
    { tools: [{ name: "bash", input: { command, background: true, description: "Wait in the background" } }] },
    { text: "Started it in the background." },
  )
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, "Start a long wait in the background")
  await waitForReply(page, "Started it in the background.")

  const result = toolResults((await model.chats())[1]).at(-1) ?? ""
  expect(result).toMatch(/<shell id="shl_[^"]+" state="running">/)
  await expect.poll(() => processesWith(command).length).toBeGreaterThan(0)

  const panel = await openTasks(page)
  await expect(panel.getByRole("heading", { name: "Background commands" })).toBeVisible()
  const row = panel.locator("li.vector-bg-tasks-shell, li.vxs-tasks-command").filter({ hasText: command })
  await expect(row).toHaveAttribute("data-status", "running")
  await expect(row).toContainText("Running")
  // The new design's button names the command it stops.
  await row.getByRole("button", { name: (await signature(page)) ? `Stop ${command}` : "Stop", exact: true }).click()
  await expect(row).toHaveAttribute("data-status", "stopped")
  await expect(row).toContainText("Stopped")
  await expect.poll(() => processesWith(command)).toEqual([])
  // A command the user stopped wakes nobody: no further turn reaches the model (the fixture fails a late one).
  expect(await model.chats()).toHaveLength(2)
})

test("a background command that ends wakes the session with its result", async ({ page, model }) => {
  const project = await newProject("shell-background-done")
  const command = "sleep 2; echo background done > bg.txt; echo finished-in-background"
  await model.queue(
    { tools: [{ name: "bash", input: { command, background: true } }] },
    { text: "Started; I will wait for it." },
    { match: "<shell-notification", text: "The background command finished." },
  )
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, "Write bg.txt in the background")
  await waitForReply(page, "The background command finished.")

  expect(await readFile(path.join(project, "bg.txt"), "utf8")).toBe("background done\n")
  const chats = await model.chats()
  expect(chats).toHaveLength(3)
  const note = lastUserText(chats[2].body)
  expect(note).toMatch(/<shell-notification id="shl_[^"]+" state="completed" exit_code="0">/)
  expect(note).toContain("finished-in-background")
  const panel = await openTasks(page)
  const row = panel.locator("li.vector-bg-tasks-shell, li.vxs-tasks-command").filter({ hasText: "sleep 2" })
  await expect(row).toHaveAttribute("data-status", "completed")
  await expect(row).toContainText("Done")
  await expect(row).toContainText("exit 0")
})

test.describe("the opt-in shell sandbox", () => {
  const home = () => path.join(harness().root, "home")
  test.beforeAll(async () => {
    // A secret under HOME that the sandbox must hide.
    await mkdir(path.join(home(), ".ssh"), { recursive: true })
    await writeFile(path.join(home(), ".ssh", "acceptance_key"), "SECRET-KEY-MATERIAL\n")
    await restartEngine({ env: { VECTOR_SHELL_SANDBOX: "1" } })
  })
  test.afterAll(async () => {
    await restartEngine()
    await rm(path.join(home(), ".ssh"), { recursive: true, force: true })
    await rm(path.join(home(), "outside-sandbox.txt"), { force: true })
  })

  test("a sandboxed command writes in the project, not elsewhere in HOME, and cannot read secrets", async ({
    page,
    model,
  }) => {
    const project = await newProject("shell-sandbox")
    const command = [
      "echo inside > inside.txt && echo wrote-inside",
      'echo outside > "$HOME/outside-sandbox.txt" || echo outside-refused',
      'cat "$HOME/.ssh/acceptance_key" || echo secret-hidden',
    ].join("; ")
    await model.queue({ tools: [{ name: "bash", input: { command } }] }, { text: "Checked the sandbox." })
    await openProject(page, project)
    await newSession(page)
    await sendPrompt(page, "Try writing inside and outside the project")
    // The command names paths in HOME, outside the project, so the engine asks first; allowed, the sandbox still
    // keeps the command's writes to the project and hides the secret.
    const dock = permissionDock(page)
    await expect(dock).toContainText("Access files outside the repository")
    await expect(dock).toContainText(`${home()}/*`)
    await allowOnce(page, "Access files outside the repository")
    // Then Manual asks about the files it writes and the command, and a file with a key in it is asked about last.
    await allowOnce(page, "Modify files, including edits, writes, and patches")
    await allowOnce(page, /Run shell commands|Vector wants to run a command in/)
    await allowOnce(page, "Reading a file")
    await waitForReply(page, "Checked the sandbox.")

    expect(await readFile(path.join(project, "inside.txt"), "utf8")).toBe("inside\n")
    expect(existsSync(path.join(home(), "outside-sandbox.txt"))).toBe(false)
    const result = toolResults((await model.chats())[1]).at(-1) ?? ""
    expect(result).toContain("wrote-inside")
    expect(result).toContain("Read-only file system")
    expect(result).toContain("outside-refused")
    expect(result).toContain("secret-hidden")
    expect(result).not.toContain("SECRET-KEY-MATERIAL")
  })

  // The sandbox binds a linked worktree's shared objects and refs read-only, so git commit there fails with "Read-only
  // file system"; the parent repository stays read-only on purpose, and the shell tool's result adds a notice that
  // commits in a linked worktree must run outside the sandbox.
  test("git in a linked worktree inside the sandbox is refused with a notice to commit outside it", async ({
    page,
    model,
  }) => {
    const main = await newProject("shell-sandbox-git")
    const worktree = `${main}-wt`
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, {
        cwd,
        env: { PATH: process.env.PATH ?? "", HOME: home(), GIT_CONFIG_NOSYSTEM: "1" },
        encoding: "utf8",
      })
    git(main, "worktree", "add", "-q", "-b", "sandboxed", worktree)
    const command =
      "echo change > change.txt && git add change.txt && git -c user.name=Acceptance -c user.email=acceptance@example.invalid commit -qm 'Commit from the sandbox' && echo committed"
    await model.queue({ tools: [{ name: "bash", input: { command } }] }, { text: "Committed in the worktree." })
    await openProject(page, worktree)
    await newSession(page)
    await sendPrompt(page, "Commit change.txt")
    await allowWritingCommand(page)
    await waitForReply(page, "Committed in the worktree.")

    // Nothing was committed, and the parent repository is as it was.
    const result = toolResults((await model.chats())[1]).at(-1) ?? ""
    expect(result).not.toContain("committed")
    expect(result).toContain("Read-only file system")
    expect(git(worktree, "log", "-1", "--format=%s").trim()).toBe(git(main, "log", "-1", "--format=%s").trim())
    expect(git(main, "branch", "--list", "sandboxed", "--format=%(objectname)").trim()).toBe(
      git(main, "rev-parse", "HEAD").trim(),
    )
    // The result says why, and where a commit can run.
    expect(result).toMatch(/linked worktree/i)
    expect(result).toMatch(/outside the (shell )?sandbox/i)
  })

  test("a terminal asks before it starts outside the sandbox, and a denial starts none", async ({ page, model }) => {
    const project = await newProject("shell-sandbox-terminal")
    await model.queue(
      { tools: [{ name: "terminal", input: { action: "open", command: "echo from-a-terminal", title: "Outside" } }] },
      { text: "Never opened." },
    )
    await openProject(page, project)
    await newSession(page)
    await sendPrompt(page, "Open a terminal")
    const dock = permissionDock(page)
    await expect(dock).toContainText("echo from-a-terminal")
    await expect(dock).toContainText("Terminals run outside the shell sandbox.")
    // A terminal outside the sandbox may not be allowed always.
    await expect(dock.getByRole("button", { name: "Allow always", exact: true })).toHaveCount(0)
    await answerPermission(page, "deny")
    await waitForIdle(page)
    expect(await ptys(project)).toEqual([])
    expect(await model.chats()).toHaveLength(1)
    expect(await model.pending()).toBe(1)
  })
})
