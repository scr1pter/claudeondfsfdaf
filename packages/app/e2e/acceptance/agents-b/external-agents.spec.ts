import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import type { Page } from "@playwright/test"
import { instructAgent, openLauncher, signature } from "../../utils/app"
import { expect, newProject, newSession, openProject, sendPrompt, waitForReply } from "../helpers"
import { bridgeDesktop, desktopTest as test, hostTile, LAUNCHER, token, type Desktop } from "./support"

// Feature 33, the user's own coding agents (Claude Code and Codex) run by Vector. The desktop app finds their command
// lines, lists their models, runs them headless in an isolated copy of the repository with the repository's rules in the
// request, and shows their stream as a chat that a follow-up continues. This group's desktop stand-in runs the desktop's
// own external-agents and parallel-workspaces modules unchanged; on its PATH are only small fakes of `claude` and
// `codex` (desktop/bin) that speak the stream formats Vector reads (Claude Code's stream-json, Codex's exec --json) and
// log every call. The page is the real app with window.api forwarded to the stand-in.

type Workspace = {
  id: string
  status: string
  runtime: string
  sourcePath: string
  isolatedPath: string
  externalSessionId?: string
}

const RULE = "Never edit files under generated/."

type Agent = { name: "Claude Code" | "Codex"; vendor: string }

const CLAUDE: Agent = { name: "Claude Code", vendor: "Anthropic" }
const CODEX: Agent = { name: "Codex", vendor: "OpenAI" }

/**
 * Opens the launcher, then Host locally from its runtime tile: a dialog of its own in the old design, the launcher's
 * second page in the new one. `ready` is an agent of that list that can start.
 */
async function openHostLocally(page: Page) {
  const launcher = await openLauncher(page)
  await hostTile(launcher).click()
  const agents = page.getByRole("dialog", { name: "Coding agents", exact: true })
  const list = launcher.getByRole("radiogroup", { name: "Coding agents on this computer", exact: true })
  await expect(agents.or(list)).toBeVisible()
  const ready = (agent: Agent) =>
    agents
      .getByRole("button", { name: `${agent.name}, ${agent.vendor}, Ready`, exact: true })
      .or(list.getByRole("radio", { name: `${agent.name}, Ready · your installed command line`, exact: true }))
  return { launcher, agents, ready }
}

type Host = Awaited<ReturnType<typeof openHostLocally>>
type Choice = { agent: Agent; model: string; others?: string[] }

/**
 * Chooses an agent with one of its own models in the open Host locally, and leaves the launcher with both chosen and
 * on show. `others` are models its list must hold too.
 */
async function useAgent(page: Page, host: Host, choice: Choice) {
  await host.ready(choice.agent).click()
  await ((await signature(page)) ? pickInLauncher(page, host, choice) : pickInDialog(host, choice))
  await expect(
    host.launcher.getByRole("button", { name: `${choice.agent.name} model: ${choice.model}`, exact: true }),
  ).toBeVisible()
}

/** The old design: a page of the dialog for the agent, whose Use button goes back to the launcher. */
async function pickInDialog(host: Host, choice: Choice) {
  const name = choice.agent.name
  await host.agents.getByRole("button", { name: new RegExp(`^${name} model: `) }).click()
  const models = host.agents.getByRole("radiogroup", { name: `${name} models` })
  for (const other of choice.others ?? [])
    await expect(models.getByRole("radio", { name: startsWith(other) })).toBeVisible()
  await models.getByRole("radio", { name: startsWith(choice.model) }).click()
  await host.agents.getByRole("button", { name: `Use ${name}`, exact: true }).click()
  await expect(host.agents).toBeHidden()
  await expect(host.launcher.getByRole("button", { name: `Host locally: ${name}, Ready`, exact: true })).toBeVisible()
}

/** The new design: a press on the agent in the launcher's list chooses it, and its row gets the model's button. */
async function pickInLauncher(page: Page, host: Host, choice: Choice) {
  await expect(host.ready(choice.agent)).toBeChecked()
  await host.launcher.getByRole("button", { name: new RegExp(`^${choice.agent.name} model: `) }).click()
  const models = page.getByRole("dialog", { name: "Choose model", exact: true })
  for (const other of choice.others ?? [])
    await expect(models.getByRole("button", { name: startsWith(other) })).toBeVisible()
  await models.getByRole("button", { name: startsWith(choice.model) }).click()
  await expect(models).toBeHidden()
  await expect(host.ready(choice.agent)).toBeChecked()
}

function startsWith(label: string) {
  return new RegExp(`^${label.replace(/[()]/g, "\\$&")}`)
}

/** The last headless run of `cli`: the fake logs --version, status and model probes too. */
function lastRun(desktop: Desktop, cli: string) {
  return desktop
    .cliCalls()
    .filter((call) => call.cli === cli && (call.args.includes("-p") || call.args[0] === "exec"))
    .at(-1)
}

async function settled(desktop: Desktop) {
  await expect
    .poll(async () => (await desktop.call<Workspace[]>("/parallel/list", { args: [] }))[0]?.status, { timeout: 60_000 })
    .toMatch(/^(complete|needs review)$/)
  return (await desktop.call<Workspace[]>("/parallel/list", { args: [] }))[0]
}

test("Claude Code from Host locally gets the repository's rules, answers in Vector's chat, and a follow-up continues its conversation", async ({
  page,
  model,
  desktop,
}) => {
  const project = await newProject("claude-code")
  const hello = token("hello")
  const mission = token("note")
  const more = token("more")
  await model.queue({ match: hello, text: "Ready." })
  const stand = await desktop.start()
  // A repository rule, as Vector saves one (the desktop's repo-rules handler): it is written to .vector/RULES.md.
  await stand.call("/rules/save", { args: [{ repositoryPath: project, description: RULE, filePatterns: [] }] })
  expect(readFileSync(path.join(project, ".vector", "RULES.md"), "utf8")).toContain(RULE)
  await bridgeDesktop(page, stand, LAUNCHER)
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `Get ready ${hello}`)
  await waitForReply(page, "Ready.")

  const host = await openHostLocally(page)
  // Both fakes are found, installed and signed in, through their own --version and status commands.
  await expect(host.ready(CLAUDE)).toBeVisible()
  await expect(host.ready(CODEX)).toBeVisible()
  expect(stand.cliCalls().filter((call) => call.cli === "claude").map((call) => call.args)).toContainEqual([
    "auth",
    "status",
  ])
  await useAgent(page, host, { agent: CLAUDE, model: "Sonnet (latest)" })
  await instructAgent(host.launcher, `Write a note ${mission}`)
  await host.launcher.getByRole("button", { name: "Launch agent", exact: true }).click()

  // Its answer shows as a chat.
  const chat = page.getByRole("log", { name: "Claude Code conversation" })
  await expect(chat).toContainText("Fake Claude Code wrote claude-note.txt.")
  const workspace = await settled(stand)
  expect(workspace).toMatchObject({ runtime: "claude-code", sourcePath: project, externalSessionId: "fake-claude-session-1" })

  // What Vector ran: claude headless, in the isolated copy, on the chosen model, with the request and the rules.
  const run = lastRun(stand, "claude")!
  expect(run.cwd).toBe(workspace.isolatedPath)
  expect(run.cwd).not.toBe(project)
  expect(run.args[0]).toBe("-p")
  expect(run.args[1]).toContain(`Write a note ${mission}`)
  expect(run.args[1]).toContain(RULE)
  expect(run.args.slice(2)).toEqual(
    expect.arrayContaining(["--output-format", "stream-json", "--permission-mode", "acceptEdits", "--model", "sonnet"]),
  )
  expect(readFileSync(path.join(workspace.isolatedPath, "claude-note.txt"), "utf8")).toBe(
    "Fake Claude Code wrote claude-note.txt.\n",
  )
  expect(existsSync(path.join(project, "claude-note.txt"))).toBe(false)

  // A follow-up resumes the same Claude Code conversation in the same folder.
  await page.getByRole("textbox", { name: "Follow up with Claude Code" }).fill(`Add one more line ${more}`)
  await page.getByRole("button", { name: "Send follow-up to Claude Code", exact: true }).click()
  await expect(chat).toContainText("Fake Claude Code continued session fake-claude-session-1.")
  const resumed = lastRun(stand, "claude")!
  expect(resumed.args.slice(0, 3)).toEqual(["--resume", "fake-claude-session-1", "-p"])
  expect(resumed.args[3]).toContain(`Add one more line ${more}`)
  expect(resumed.cwd).toBe(workspace.isolatedPath)
  // Vector's own model was never asked to do the coding agent's work.
  expect((await model.chats()).length).toBe(1)
})

test("Codex lists its own models in Host locally and runs on the one picked", async ({ page, model, desktop }) => {
  const project = await newProject("codex")
  const hello = token("hello")
  const mission = token("codex-note")
  await model.queue({ match: hello, text: "Ready." })
  const stand = await desktop.start()
  await bridgeDesktop(page, stand, LAUNCHER)
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `Get ready ${hello}`)
  await waitForReply(page, "Ready.")

  const host = await openHostLocally(page)
  // The list is what `codex debug models` printed, not Vector's built-in fallback.
  await useAgent(page, host, { agent: CODEX, model: "GPT Fake Mini", others: ["GPT Fake Codex"] })
  expect(stand.cliCalls().filter((call) => call.cli === "codex").map((call) => call.args)).toContainEqual([
    "debug",
    "models",
  ])
  await instructAgent(host.launcher, `Write a codex note ${mission}`)
  await host.launcher.getByRole("button", { name: "Launch agent", exact: true }).click()

  await expect(page.getByRole("log", { name: "Codex conversation" })).toContainText("Fake Codex wrote codex-note.txt.")
  const workspace = await settled(stand)
  expect(workspace).toMatchObject({ runtime: "codex", externalSessionId: "fake-codex-thread-1" })
  const run = lastRun(stand, "codex")!
  expect(run.args.slice(0, 2)).toEqual(["exec", "--json"])
  expect(run.args).toEqual(expect.arrayContaining(["--sandbox", "workspace-write", "--model", "gpt-fake-mini"]))
  expect(run.args[run.args.indexOf("-C") + 1]).toBe(workspace.isolatedPath)
  expect(run.args.at(-1)).toContain(`Write a codex note ${mission}`)
  expect(existsSync(path.join(workspace.isolatedPath, "codex-note.txt"))).toBe(true)
  expect(existsSync(path.join(project, "codex-note.txt"))).toBe(false)
  expect((await model.chats()).length).toBe(1)
})
