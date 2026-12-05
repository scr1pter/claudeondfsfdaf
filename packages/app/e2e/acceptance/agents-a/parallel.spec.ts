import { execFileSync } from "node:child_process"
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import {
  expect,
  messagesOf,
  newProject,
  newSession,
  openProject,
  sendPrompt,
  test,
  textOf,
  waitForReply,
} from "../helpers"
import { childTurns, engineJSON, rootSession, token, toolNames, type SessionInfo } from "./support"

// Features 31 and 32 as far as they reach past the desktop shell. Parallel workspaces, coordinated runs (swarm) and
// agent teams run in the desktop's main process: it makes the worktrees, starts one agent per workspace and routes team
// messages. The web app has no desktop, so the launcher must say so and start nothing. The engine side of a team is
// real everywhere: in a workspace the desktop marked as a team member, every agent (and its subagents) gets
// send_teammate_message, which writes the message to the workspace's outbox for the desktop to deliver.

const DESKTOP_ONLY =
  "Isolated agents activate once Vector connects to this workspace. Worktrees, agent sessions, validation, and merges run through that connection."

function sessionsIn(project: string) {
  return engineJSON<SessionInfo[]>(`/session?directory=${encodeURIComponent(project)}`)
}

function worktrees(project: string) {
  return execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: project, encoding: "utf8" })
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
}

test("in the browser, New workspace explains that isolated and coordinated agents need the desktop, and starts nothing", async ({
  page,
  model,
}) => {
  const project = await newProject("parallel-web")
  const ask = token("main")
  await model.queue({ match: ask, text: "The main task is open." })
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `${ask}: open the main task`)
  await waitForReply(page, "The main task is open.")
  const before = (await sessionsIn(project)).map((session) => session.id).sort()
  expect(before).toHaveLength(1)

  // One agent.
  await page.getByRole("button", { name: "New workspace", exact: true }).click()
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  await expect(launcher).toBeVisible()
  await expect(launcher.getByRole("button", { name: "One agent", exact: true })).toHaveAttribute("aria-pressed", "true")
  await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("Rewrite the lexer in its own worktree.")
  await launcher.getByRole("button", { name: "Launch agent", exact: true }).click()
  await expect(launcher.getByRole("alert")).toHaveText(DESKTOP_ONLY)

  // A coordinated run.
  await launcher.getByRole("button", { name: "Coordinated run", exact: true }).click()
  const swarm = page.getByRole("dialog", { name: "Coordinate agents" })
  await expect(swarm).toBeVisible()
  await expect(swarm.getByRole("button", { name: "Coordinated run", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  )
  await swarm.getByRole("textbox", { name: "Agent instructions" }).fill("Split the parser rewrite across agents.")
  await swarm.getByRole("button", { name: "Start coordinated run", exact: true }).click()
  await expect(swarm.getByRole("alert")).toHaveText(DESKTOP_ONLY)
  await swarm.getByRole("button", { name: "Close agent launcher", exact: true }).click()
  await expect(swarm).toBeHidden()

  // Nothing started: no new session, no worktree, and the model was never asked to plan or work.
  expect((await sessionsIn(project)).map((session) => session.id).sort()).toEqual(before)
  expect(worktrees(project)).toHaveLength(1)
  expect(await model.chats()).toHaveLength(1)
})

test("an agent working alone is not offered send_teammate_message", async ({ page, model }) => {
  const project = await newProject("team-alone")
  const ask = token("alone")
  await model.queue({ match: ask, text: "Working alone." })
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `${ask}: tell the team about it`)
  await waitForReply(page, "Working alone.")
  const [turn] = await model.chats()
  expect(toolNames(turn)).toContain("task")
  expect(toolNames(turn)).not.toContain("send_teammate_message")
})

test("in a team workspace an agent and its subagent message teammates through the workspace outbox", async ({
  page,
  model,
}) => {
  const project = await newProject("team-member")
  // The marker the desktop writes when it provisions a workspace as a team member, before any session runs there.
  mkdirSync(path.join(project, ".vector"), { recursive: true })
  writeFileSync(
    path.join(project, ".vector", "team.json"),
    JSON.stringify({ teamId: "team-parsers", name: "Parser team" }),
  )
  const ask = token("team")
  const brief = token("brief")
  const direct = `${token("direct")}: I renamed Token to LexToken in src/shared.ts.`
  const everyone = `${token("all")}: the lexer rewrite is done.`
  const fromHelper = `${token("helper")}: the grammar notes are in docs/grammar.md.`
  await model.queue(
    {
      match: ask,
      tools: [
        { name: "send_teammate_message", input: { to: "Parser agent", message: direct } },
        { name: "send_teammate_message", input: { message: everyone } },
        {
          name: "task",
          input: { description: "Tell the docs agent", prompt: `${brief}: tell the Docs agent where the notes are.` },
        },
      ],
    },
    { match: ask, text: "Messages are on their way to the team." },
    { match: brief, tools: [{ name: "send_teammate_message", input: { to: "Docs agent", message: fromHelper } }] },
    { match: brief, text: "Told the Docs agent." },
    { match: "<task-notification", text: "The helper told the Docs agent." },
  )
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `${ask}: share the lexer news with the team`)
  await waitForReply(page, "The helper told the Docs agent.")
  const root = await rootSession(model)

  // Offered to the main agent and to its subagent.
  const parent = await model.chats()
  expect(toolNames(parent[0])).toContain("send_teammate_message")
  const turns = await childTurns(model, root)
  expect(toolNames(turns[0])).toContain("send_teammate_message")

  // The model was told each message was queued, to one teammate or to all.
  const results = messagesOf(parent[1].body)
    .filter((message) => message.role === "tool")
    .map((message) => textOf(message))
    .join("\n")
  expect(results).toContain("Queued for Parser agent.")
  expect(results).toContain("Queued for every teammate.")

  // Three entries in the outbox the desktop drains. The subagent's is sent as the main agent's session, which is the
  // teammate the desktop knows.
  const outbox = path.join(project, ".vector", "team-outbox")
  const entries = readdirSync(outbox)
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(path.join(outbox, name), "utf8")) as Record<string, unknown>)
  expect(entries).toHaveLength(3)
  const byMessage = Object.fromEntries(entries.map((entry) => [entry.message, entry]))
  expect(byMessage[direct]).toMatchObject({ to: "Parser agent", sessionID: root })
  expect(byMessage[everyone]).toMatchObject({ sessionID: root })
  expect(byMessage[everyone].to).toBeUndefined()
  expect(byMessage[fromHelper]).toMatchObject({ to: "Docs agent", sessionID: root })
  expect(turns[0].session).not.toBe(root)
  expect(readdirSync(outbox).filter((name) => name.endsWith(".tmp"))).toEqual([])
})
