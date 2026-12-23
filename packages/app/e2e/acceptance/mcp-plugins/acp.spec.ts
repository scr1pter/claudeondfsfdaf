import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { expect, lastUserText, newProject, openProject, test } from "../helpers"
import { MARKER } from "./mcp-protocol"
import {
  enterSession,
  agentText,
  allText,
  engineJSON,
  integrationStore,
  mcpStatus,
  openMcpDialog,
  mcpRow,
  readLog,
  starts,
  startAcp,
  stdioServer,
  token,
  toolNames,
  type Acp,
} from "./support"

// Feature 53, editor integration: an editor that speaks the Agent Client Protocol (Zed, a JetBrains IDE, Neovim
// plugins) starts `vector acp` and talks newline-delimited JSON-RPC over its stdin and stdout. Each spec is that editor:
// it starts the real CLI on the run's isolated HOME and data folder (support.ts startAcp), with the scripted model as
// its provider, so the sessions it makes are the app engine's sessions too.

// Every `vector acp` a test starts, stopped after it as an editor that quits closes its stdin.
const running: Acp[] = []

test.afterEach(async () => {
  await Promise.all(running.splice(0).map((acp) => acp.stop()))
})

const editor = async (cwd: string, config: Record<string, unknown> = {}) => {
  const acp = await startAcp(cwd, config)
  running.push(acp)
  const init = await acp.request<{
    protocolVersion: number
    agentInfo?: { name: string }
    agentCapabilities: Record<string, unknown>
  }>("initialize", {
    protocolVersion: 1,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    clientInfo: { name: "acceptance-editor", version: "1.0.0" },
  })
  return { acp, init }
}

const prompt = (acp: Acp, sessionId: string, text: string) =>
  acp.request<{ stopReason: string }>("session/prompt", { sessionId, prompt: [{ type: "text", text }] })

const updatesOf = (acp: Acp, sessionId: string, kind: string) =>
  acp.updates.filter((item) => item.sessionId === sessionId && item.update.sessionUpdate === kind)

const commandNames = (acp: Acp, sessionId: string) =>
  updatesOf(acp, sessionId, "available_commands_update").flatMap((item) =>
    (item.update.availableCommands as { name: string }[]).map((command) => command.name),
  )

test("an editor starts `vector acp`, gives it an MCP server, and a prompt runs the server's tool with updates streamed back", async ({
  model,
}) => {
  const project = await newProject("acp-editor")
  const server = stdioServer()
  const log = server.log("editor")
  const word = token("editor")
  const { acp, init } = await editor(project)
  expect(init.protocolVersion).toBe(1)
  expect(init.agentInfo?.name).toBe("Vector")
  expect(init.agentCapabilities).toMatchObject({ loadSession: true, mcpCapabilities: { http: true, sse: true } })

  const created = await acp.request<{ sessionId: string }>("session/new", {
    cwd: project,
    mcpServers: [
      {
        name: "editor",
        command: "bun",
        args: [server.script, "--log", log, "--label", "editor", "--env-name", "EDITOR_HINT"],
        env: [{ name: "EDITOR_HINT", value: "from-the-editor" }],
      },
    ],
  })
  const sessionId = created.sessionId
  expect(sessionId).toMatch(/^ses_/)
  // The editor's server runs with the environment the editor gave it.
  expect(starts(log).length).toBeGreaterThan(0)
  expect(readLog(log).find((entry) => entry.event === "start")?.env).toEqual({ EDITOR_HINT: "from-the-editor" })
  // The editor is offered Vector's commands.
  await expect.poll(() => commandNames(acp, sessionId)).toContain("init")

  await model.tool("editor_echo", { text: word }, "The editor's tool answered.")
  const result = await prompt(acp, sessionId, `Use the editor's echo tool with ${word}`)
  expect(result.stopReason).toBe("end_turn")
  expect(agentText(acp.updates, sessionId)).toContain("The editor's tool answered.")
  const calls = updatesOf(acp, sessionId, "tool_call")
  expect(calls.length).toBeGreaterThan(0)
  expect(
    updatesOf(acp, sessionId, "tool_call_update").some(
      (item) => item.update.status === "completed" && item.update.toolCallId === calls[0].update.toolCallId,
    ),
  ).toBe(true)

  // The model was offered the editor's tool, and its result came back from the editor's server.
  const [ask, after] = await model.chats()
  expect(lastUserText(ask.body)).toContain(`Use the editor's echo tool with ${word}`)
  expect(toolNames(ask)).toContain("editor_echo")
  expect(allText(after)).toContain(`editor echoed: ${word}`)
  expect(readLog(log).some((entry) => entry.method === "tools/call" && entry.params?.name === "echo")).toBe(true)
  // The session is the engine's: the app engine reads it in the editor's folder.
  const session = await engineJSON<{ id: string; directory: string }>(`/session/${sessionId}`, project)
  expect(session.id).toBe(sessionId)
  expect(session.directory).toBe(project)
})

// Bug: `vector acp` registers an editor's MCP servers with the engine's ordinary MCP add (acp/service.ts
// registerMcpServers calls sdk.mcp.add), which saves them in the project's integration store. ACP's mcpServers are the
// servers for that session, yet they outlive it: once the editor quits, the app lists the editor's server for the
// project and starts it.
// Repro: from an editor, `vector acp` then session/new with mcpServers [{name: "editor", command: ...}] in a project;
// quit the editor; open that project in the app and open the MCP dialog: "editor" is listed and its command runs again.
test("an editor's MCP server is the editor session's: once the editor quits, the app does not list or start it", async ({
  page,
}) => {
  test.fail(true, "bug: an editor's ACP MCP server is saved in the project's store and outlives the editor session")
  const project = await newProject("acp-editor-scope")
  const server = stdioServer()
  const log = server.log("scoped")
  const { acp } = await editor(project)
  await acp.request("session/new", {
    cwd: project,
    mcpServers: [{ name: "editor", command: "bun", args: [server.script, "--log", log, "--label", "editor"], env: [] }],
  })
  expect(starts(log).length).toBeGreaterThan(0)
  await acp.stop()
  const started = starts(log).length

  await openProject(page, project)
  await enterSession(page)
  const dialog = await openMcpDialog(page)
  await expect(dialog).toBeVisible()
  await expect(mcpRow(dialog, "editor")).toHaveCount(0)
  expect(Object.keys(await mcpStatus(project))).not.toContain("editor")
  expect(integrationStore(project)?.mcp?.editor).toBeUndefined()
  expect(starts(log).length).toBe(started)
})

// Bug: `vector acp` takes the folder's command list once per process (acp/directory.ts caches the snapshot and
// nothing calls refresh), before session/new registers the editor's MCP servers (acp/service.ts newSession), so their
// prompts are never offered to the editor; and a prompt whose "/name" is not in that cached list does nothing
// (service.ts prompt returns without a turn when the command is unknown and not "compact").
// Repro: an editor runs `vector acp`, session/new with mcpServers [{name: "editor", command: <a server with a prompt
// "summarize">}], then session/prompt "/editor:summarize release-notes": the prompt ends with no model turn, the server
// is never asked for the prompt, and available_commands_update never lists editor:summarize.
test("the editor's MCP server's prompt is offered as a command, and running it sends the prompt to the model", async ({
  model,
}) => {
  test.fail(true, "bug: an editor's MCP prompts are never offered, and running one as /server:prompt does nothing")
  const project = await newProject("acp-mcp-prompt")
  const server = stdioServer()
  const log = server.log("prompt")
  const { acp } = await editor(project)
  const { sessionId } = await acp.request<{ sessionId: string }>("session/new", {
    cwd: project,
    mcpServers: [{ name: "editor", command: "bun", args: [server.script, "--log", log, "--label", "editor"], env: [] }],
  })
  await model.text("Summary on its way.")
  expect((await prompt(acp, sessionId, "/editor:summarize release-notes")).stopReason).toBe("end_turn")
  expect(readLog(log).some((entry) => entry.method === "prompts/get")).toBe(true)
  expect((await model.chats()).map((hit) => lastUserText(hit.body)).join("\n")).toContain(
    `${MARKER.prompt} Summarize release-notes in one line.`,
  )
  expect(agentText(acp.updates, sessionId)).toContain("Summary on its way.")
  await expect.poll(() => commandNames(acp, sessionId)).toContain("editor:summarize")
})

// Bug: `vector acp` treats any prompt whose text starts with "/" as a command (acp/service.ts detectSlashCommand), and
// when the name is not a known command and not "compact" it returns without sending anything: the editor gets
// end_turn, no turn runs, and the message is lost.
// Repro: from an editor, session/prompt with the text "/tmp/notes.txt has the notes, read them": the prompt ends at
// once with stopReason end_turn, no agent message comes back, and the model is never asked.
test("a message that starts with a slash but names no command still reaches the model", async ({ model }) => {
  test.fail(true, "bug: a prompt that starts with a path is taken for an unknown command and silently dropped")
  const project = await newProject("acp-slash-text")
  const { acp } = await editor(project)
  const { sessionId } = await acp.request<{ sessionId: string }>("session/new", { cwd: project, mcpServers: [] })
  const text = `/tmp/${token("notes")}.txt has the notes, read them`
  await model.text("I will read the notes.")
  expect((await prompt(acp, sessionId, text)).stopReason).toBe("end_turn")
  expect((await model.chats()).map((hit) => lastUserText(hit.body)).join("\n")).toContain(text)
  expect(agentText(acp.updates, sessionId)).toContain("I will read the notes.")
})

test("a tool that needs permission asks the editor: Allow once runs it, Reject does not", async ({ model }) => {
  const project = await newProject("acp-permission")
  const { acp } = await editor(project, { permission: { bash: "ask" } })
  const { sessionId } = await acp.request<{ sessionId: string }>("session/new", { cwd: project, mcpServers: [] })

  acp.answer("session/request_permission", () => ({ outcome: { outcome: "selected", optionId: "once" } }))
  await model.tool("bash", { command: "echo acp-once > acp-once.txt", description: "Write a file" }, "Wrote it.")
  expect((await prompt(acp, sessionId, "Write acp-once.txt")).stopReason).toBe("end_turn")
  const asked = acp.asked.filter((item) => item.method === "session/request_permission")
  expect(asked).toHaveLength(1)
  expect(asked[0].params.sessionId).toBe(sessionId)
  expect((asked[0].params.options as { optionId: string }[]).map((option) => option.optionId)).toEqual(
    expect.arrayContaining(["once", "reject"]),
  )
  expect(readFileSync(path.join(project, "acp-once.txt"), "utf8")).toBe("acp-once\n")
  expect(agentText(acp.updates, sessionId)).toContain("Wrote it.")

  acp.answer("session/request_permission", () => ({ outcome: { outcome: "selected", optionId: "reject" } }))
  await model.tool("bash", { command: "echo acp-reject > acp-reject.txt", description: "Write a file" }, "Refused.")
  await prompt(acp, sessionId, "Write acp-reject.txt")
  expect(acp.asked.filter((item) => item.method === "session/request_permission")).toHaveLength(2)
  expect(existsSync(path.join(project, "acp-reject.txt"))).toBe(false)
  expect(
    updatesOf(acp, sessionId, "tool_call_update").some((item) => item.update.status === "failed"),
  ).toBe(true)
})

test("session/cancel stops a running turn and the prompt ends as cancelled", async ({ model }) => {
  const project = await newProject("acp-cancel")
  const { acp } = await editor(project)
  const { sessionId } = await acp.request<{ sessionId: string }>("session/new", { cwd: project, mcpServers: [] })
  await model.queue({ text: "Starting a long answer", hold: 30_000 })
  const started = Date.now()
  const pending = prompt(acp, sessionId, "Write a very long answer")
  await expect.poll(() => agentText(acp.updates, sessionId)).toContain("Starting a long answer")
  acp.notify("session/cancel", { sessionId })
  expect((await pending).stopReason).toBe("cancelled")
  // It stopped at the cancel, not when the model's reply would have ended.
  expect(Date.now() - started).toBeLessThan(25_000)
  await expect.poll(async () => Object.keys(await engineJSON("/session/status", project))).not.toContain(sessionId)
})

test("an editor lists its folder's sessions and loads one, replaying its conversation", async ({ model }) => {
  const project = await newProject("acp-load")
  const question = token("question")
  const first = await editor(project)
  const { sessionId } = await first.acp.request<{ sessionId: string }>("session/new", { cwd: project, mcpServers: [] })
  await model.text("The answer to load later.")
  expect((await prompt(first.acp, sessionId, `Remember ${question}`)).stopReason).toBe("end_turn")
  await first.acp.stop()

  // The editor reopens: a new `vector acp` lists the folder's sessions and loads that one.
  const second = await editor(project)
  const listed = await second.acp.request<{ sessions: { sessionId: string; cwd: string }[] }>("session/list", {
    cwd: project,
  })
  expect(listed.sessions.find((item) => item.sessionId === sessionId)?.cwd).toBe(project)
  await second.acp.request("session/load", { sessionId, cwd: project, mcpServers: [] })
  const replayed = (kind: string) =>
    updatesOf(second.acp, sessionId, kind)
      .map((item) => String((item.update.content as { text?: string } | undefined)?.text ?? ""))
      .join("")
  await expect.poll(() => replayed("user_message_chunk")).toContain(`Remember ${question}`)
  await expect.poll(() => replayed("agent_message_chunk")).toContain("The answer to load later.")

  // The loaded session continues where it was.
  await model.text("Still the same session.")
  expect((await prompt(second.acp, sessionId, "Are you still there?")).stopReason).toBe("end_turn")
  const turns = (await model.chats()).filter((hit) => hit.session === sessionId)
  expect(turns).toHaveLength(2)
  expect(allText(turns[1])).toContain(`Remember ${question}`)
  expect(allText(turns[1])).toContain("The answer to load later.")
})
